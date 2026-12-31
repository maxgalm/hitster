// Runs on GitHub Pages, because an iPhone only allows the camera and the Spotify
// sign-in on a secure page. It plays the scanned card, then links back to the
// laptop with nothing but the card number.
import * as spotify from "./spotify.js";
import { cardId, spotifyTrack } from "./card-id.js";

const $ = (id) => document.getElementById(id);
const say = (text) => { $("message").textContent = text; };
const show = (id, yes) => { $(id).hidden = !yes; };
let sets, back = null, mode = "scan", stream = null, scanning = false;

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
  say("Hold the card's QR code in front of the camera.");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
  } catch {
    say("The camera is blocked. Allow camera access for this page in Safari, then try again.");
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
    if (!id) throw new spotify.SpotifyError("That isn't a music card. Scan the QR code on the back of a card.");
    const [set, number] = id.split("/");
    const card = sets[set]?.[number];
    if (!track) {
      if (!card) throw new spotify.SpotifyError(`Card ${number} of set "${set}" isn't in the list. Scan another card, or start the song yourself and use "Start without scanning" in the game.`);
      say("Card found. Starting the song…");
      track = await spotify.findTrack(card);
      if (!track) throw new spotify.SpotifyError("Spotify doesn't have this song. Scan another card.");
    }
    await spotify.play(track, $("device").value);
    say("Playing. Returning to the game…");
    if (back) location.href = `${back}#${new URLSearchParams({ card: id })}`;
  } catch (error) { problem(error); }
}

function problem(error) {
  if (!(error instanceof spotify.SpotifyError)) console.error(error);
  say(error instanceof spotify.SpotifyError ? error.message : "Something went wrong. Check your internet connection and try again.");
  refreshButtons();
}

function refreshButtons() {
  const ready = spotify.signedIn();
  show("connect", !ready && spotify.configured());
  show("controls", ready);
  show("scan", ready && !scanning);
  $("scan").textContent = "Scan a card";
}

async function listDevices() {
  const list = await spotify.devices();
  const wanted = localStorage.getItem("device");
  $("device").replaceChildren(...list.map((d) => new Option(d.name, d.id, false, d.id === wanted || (d.is_active && !list.some((x) => x.id === wanted)))));
  if (!list.length) $("device").append(new Option("No player found", ""));
  return list.length;
}
const NO_PLAYER = "No Spotify player found. Open the Spotify app, play any song for a second, then come back here.";

const guarded = (action) => async () => { try { await action(); } catch (error) { problem(error); } };
$("connect").onclick = guarded(() => spotify.signIn());
$("switch").onclick = guarded(() => { stopCamera(); return spotify.signIn(true); });
$("scan").onclick = guarded(startCamera);
$("refresh").onclick = guarded(async () => say(await listDevices() ? "Player list updated." : NO_PLAYER));
$("device").onchange = () => localStorage.setItem("device", $("device").value);
$("pause").onclick = guarded(() => spotify.pause($("device").value));
$("resume").onclick = guarded(() => spotify.resume($("device").value));
$("restart").onclick = guarded(() => spotify.restart($("device").value));
window.addEventListener("pagehide", stopCamera);

try {
  await spotify.finishSignIn();
} catch (error) { problem(error); }
const params = new URLSearchParams(location.hash.slice(1));
back = returnUrl(params.get("return"));
mode = params.get("mode") ?? "controls";
if (back) { $("back").href = back; show("back", true); }
$("title").textContent = mode === "scan" ? "Scan a card" : "Music controls";

try {
  sets = await (await fetch("cards.json")).json();
  refreshButtons();
  if (!spotify.configured()) say("Spotify isn't set up yet. Add your Client ID to docs/config.js.");
  else if (!spotify.signedIn()) say("Connect your Spotify Premium account once to play songs from here.");
  else if (!(await listDevices())) say(NO_PLAYER);
  else if (mode === "scan") await startCamera();
  else say(back ? "Control the music, then go back to the game." : "Ready. Start scanning from the game on your laptop's address.");
} catch (error) { problem(error); }
