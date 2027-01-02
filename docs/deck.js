// Runs on GitHub Pages, because an iPhone only allows the camera and the Spotify
// sign-in on a secure page. It plays the scanned card, then links back to the
// laptop with nothing but the card number.
import * as spotify from "./spotify.js";
import { cardId, spotifyTrack } from "./card-id.js";

const $ = (id) => document.getElementById(id);
const say = (text) => { $("message").textContent = text; };
const show = (id, yes) => { $(id).hidden = !yes; };
let sets, back = null, mode = "scan", stream = null, scanning = false, device = "";

function returnUrl(raw) {
  try {
    const url = new URL(raw);
    return ["http:", "https:"].includes(url.protocol) ? url.origin + url.pathname : null;
  } catch { return null; }
}

function stopCamera() {
  scanning = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  show("view", false);
}

async function startCamera() {
  show("scan", false);
  say("Halte den QR-Code der Karte vor die Kamera.");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
  } catch {
    say("Die Kamera ist blockiert. Erlaube dieser Seite in Safari den Kamerazugriff und versuch es noch einmal.");
    return show("scan", true);
  }
  show("view", true);
  $("video").srcObject = stream;
  await $("video").play();
  scanning = true;
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  const look = async () => {
    if (!scanning) return;
    const video = $("video");
    if (video.videoWidth) {
      const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      pen.drawImage(video, 0, 0, canvas.width, canvas.height);
      const { data, width, height } = pen.getImageData(0, 0, canvas.width, canvas.height);
      const code = window.jsQR(data, width, height)?.data;
      if (code) { stopCamera(); return found(code); }
    }
    setTimeout(look, 120);
  };
  look();
}

// Never show title or artist here: the master is guessing too.
async function found(text) {
  try {
    let track = spotifyTrack(text), id = track ? "unlisted" : cardId(text, sets);
    if (!id) throw new spotify.SpotifyError("Das ist keine Musikkarte. Scanne den QR-Code auf der Rückseite einer Karte.");
    const [set, number] = id.split("/");
    const card = sets[set]?.[number];
    if (!track) {
      if (!card) throw new spotify.SpotifyError(`Karte ${number} aus dem Set "${set}" ist nicht in der Liste. Scanne eine andere Karte oder starte den Song selbst und nutze im Spiel "Ohne Scannen starten".`);
      say("Karte erkannt. Der Song startet…");
      track = await spotify.findTrack(card);
      if (!track) throw new spotify.SpotifyError("Spotify hat diesen Song nicht. Scanne eine andere Karte.");
    }
    await spotify.play(track, device);
    say("Läuft. Zurück zum Spiel…");
    if (back) location.href = `${back}#${new URLSearchParams({ card: id })}`;
  } catch (error) { problem(error); }
}

function problem(error) {
  if (!(error instanceof spotify.SpotifyError)) console.error(error);
  say(error instanceof spotify.SpotifyError ? error.message : "Etwas ist schiefgegangen. Prüf deine Internetverbindung und versuch es noch einmal.");
  refreshButtons();
}

function refreshButtons() {
  const ready = spotify.signedIn();
  show("connect", !ready && spotify.configured());
  show("controls", ready);
  show("scan", ready && !scanning);
  $("scan").textContent = "Karte scannen";
}

async function listDevices() {
  const list = await spotify.devices();
  const wanted = localStorage.getItem("device");
  const chosen = list.find((d) => d.id === wanted) ?? list.find((d) => d.is_active) ?? list[0];
  device = chosen?.id ?? "";
  $("device").replaceChildren(...list.map((d) => {
    const button = document.createElement("button");
    button.textContent = d.name;
    button.setAttribute("aria-pressed", d.id === device);
    button.onclick = () => {
      device = d.id;
      localStorage.setItem("device", d.id);
      for (const other of $("device").children) other.setAttribute("aria-pressed", other === button);
    };
    return button;
  }));
  if (!list.length) $("device").textContent = "Kein Player gefunden";
  return list.length;
}
const NO_PLAYER = "Kein Spotify-Player gefunden. Öffne die Spotify-App, spiel kurz irgendeinen Song an und komm dann zurück.";

const guarded = (action) => async () => { try { await action(); } catch (error) { problem(error); } };
$("connect").onclick = guarded(() => spotify.signIn());
$("switch").onclick = guarded(() => { stopCamera(); return spotify.signIn(true); });
$("scan").onclick = guarded(startCamera);
$("refresh").onclick = guarded(async () => say(await listDevices() ? "Liste aktualisiert." : NO_PLAYER));
$("pause").onclick = guarded(() => spotify.pause(device));
$("resume").onclick = guarded(() => spotify.resume(device));
$("restart").onclick = guarded(() => spotify.restart(device));
window.addEventListener("pagehide", stopCamera);

try {
  await spotify.finishSignIn();
} catch (error) { problem(error); }
const params = new URLSearchParams(location.hash.slice(1));
back = returnUrl(params.get("return"));
mode = params.get("mode") ?? "controls";
if (back) { $("back").href = back; show("back", true); }
$("title").textContent = mode === "scan" ? "Karte scannen" : "Musiksteuerung";

try {
  sets = await (await fetch("cards.json")).json();
  refreshButtons();
  if (!spotify.configured()) say("Spotify ist noch nicht eingerichtet. Trag deine Client ID in docs/config.js ein.");
  else if (!spotify.signedIn()) say("Verbinde einmal dein Spotify-Premium-Konto, um von hier Songs abzuspielen.");
  else if (!(await listDevices())) say(NO_PLAYER);
  else if (mode === "scan") await startCamera();
  else if (mode === "stop" && back) {
    try {
      await spotify.pause(device);
      location.href = back;
    } catch {
      say("Der Song ließ sich nicht anhalten. Halte ihn in der Spotify-App an und geh dann zurück zum Spiel.");
    }
  }
  else say(back ? "Steuere die Musik und geh dann zurück zum Spiel." : "Bereit. Starte das Scannen aus dem Spiel unter der Adresse deines Laptops.");
} catch (error) { problem(error); }
