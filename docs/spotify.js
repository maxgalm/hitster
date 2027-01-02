// Signs in to Spotify (PKCE, no server needed) and remote-controls the Spotify app.
import { SPOTIFY_CLIENT_ID } from "./config.js";

const redirect = location.origin + location.pathname;
const scope = "user-modify-playback-state user-read-playback-state";
export class SpotifyError extends Error {}

const tokens = () => JSON.parse(localStorage.getItem("spotify") ?? "null");
export const signedIn = () => Boolean(tokens());
export const configured = () => Boolean(SPOTIFY_CLIENT_ID);

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

// chooseAccount makes Spotify show its confirmation page, which offers another account.
export async function signIn(chooseAccount = false) {
  if (chooseAccount) localStorage.removeItem("spotify");
  const verifier = random(), state = random();
  // Remember where we came from: the address after "#" is lost during sign-in.
  localStorage.setItem("spotifyLogin", JSON.stringify({ verifier, state, hash: location.hash }));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  location.href = "https://accounts.spotify.com/authorize?" + new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID, response_type: "code", redirect_uri: redirect, scope, state,
    code_challenge_method: "S256", code_challenge: challenge, show_dialog: chooseAccount,
  });
}

async function requestToken(body) {
  const res = await fetch("https://accounts.spotify.com/api/token", { method: "POST", body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...body }) });
  if (!res.ok) {
    if (res.status === 400 || res.status === 401) localStorage.removeItem("spotify");
    throw new SpotifyError("Die Anmeldung bei Spotify ist fehlgeschlagen. Verbinde dich noch einmal.");
  }
  const t = await res.json();
  localStorage.setItem("spotify", JSON.stringify({
    access: t.access_token, refresh: t.refresh_token ?? body.refresh_token, until: Date.now() + (t.expires_in - 60) * 1000,
  }));
}

// Call once on page load. Completes a sign-in if we are returning from Spotify.
export async function finishSignIn() {
  const back = new URLSearchParams(location.search);
  if (!back.has("code") && !back.has("error")) return;
  const login = JSON.parse(localStorage.getItem("spotifyLogin") ?? "null");
  localStorage.removeItem("spotifyLogin");
  history.replaceState(null, "", location.pathname + (login?.hash ?? ""));
  if (!login || back.get("state") !== login.state || back.has("error")) throw new SpotifyError("Die Anmeldung bei Spotify wurde nicht abgeschlossen. Verbinde dich noch einmal.");
  await requestToken({ grant_type: "authorization_code", code: back.get("code"), redirect_uri: redirect, code_verifier: login.verifier });
}

async function api(method, path, body) {
  if (!tokens()) throw new SpotifyError("Verbinde zuerst Spotify.");
  if (Date.now() > tokens().until) await requestToken({ grant_type: "refresh_token", refresh_token: tokens().refresh });
  const res = await fetch("https://api.spotify.com/v1" + path, {
    method, headers: { authorization: `Bearer ${tokens().access}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
  });
  if (res.ok) return res.status === 204 ? null : res.json().catch(() => null);
  const reason = (await res.json().catch(() => null))?.error?.message ?? "";
  if (res.status === 401) { localStorage.removeItem("spotify"); throw new SpotifyError("Deine Spotify-Anmeldung ist abgelaufen. Verbinde dich noch einmal."); }
  if (res.status === 403) throw new SpotifyError(`Spotify lässt dieses Konto hier nicht zu. Es braucht Premium und muss in der Spotify-App unter "User Management" eingetragen sein. Über "Anderes Spotify-Konto verwenden" wechselst du. ${reason}`);
  if (res.status === 404) throw new SpotifyError("Spotify findet deinen Player nicht. Öffne die Spotify-App, spiel kurz irgendeinen Song an und komm dann zurück.");
  if (res.status === 429) throw new SpotifyError("Spotify bremst gerade die Anfragen. Warte kurz und versuch es noch einmal.");
  throw new SpotifyError(`Spotify hat die Anfrage abgelehnt (${res.status}). ${reason}`);
}

export const devices = async () => (await api("GET", "/me/player/devices")).devices.filter((d) => d.id && !d.is_restricted);
const on = (device) => (device ? `?device_id=${encodeURIComponent(device)}` : "");
export const play = (track, device) => api("PUT", "/me/player/play" + on(device), { uris: [`spotify:track:${track}`], position_ms: 0 });
export const resume = (device) => api("PUT", "/me/player/play" + on(device));
export const pause = (device) => api("PUT", "/me/player/pause" + on(device));
export const restart = (device) => api("PUT", "/me/player/seek?position_ms=0" + (device ? `&device_id=${encodeURIComponent(device)}` : ""));

const letters = (s) => s.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

// Finds the song of a card: by its recording code if known, else by title and artist.
export async function findTrack([title, artist, , isrc]) {
  const search = async (q) => (await api("GET", "/search?" + new URLSearchParams({ q, type: "track", limit: 10 }))).tracks.items.filter(Boolean);
  if (isrc) {
    const [hit] = await search(`isrc:${isrc}`);
    if (hit) return hit.id;
  }
  const wanted = letters(artist);
  const matches = (t) => t.artists.some((a) => { const n = letters(a.name); return n && (wanted.includes(n) || n.includes(wanted)); });
  for (const q of [`track:${title} artist:${artist}`, `${title} ${artist}`]) {
    const hit = (await search(q)).find(matches);
    if (hit) return hit.id;
  }
  return null;
}
