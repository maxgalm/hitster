// The scanner page's logic, with Spotify's answers simulated.
import test from "node:test";
import assert from "node:assert/strict";
import jsQR from "jsqr";
import qrcode from "qrcode-generator";

const saved = new Map([["spotify", JSON.stringify({ access: "a", refresh: "r", until: Date.now() + 1e6 })]]);
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) };
globalThis.location = { origin: "https://example.test", pathname: "/", hash: "" };
const calls = [];
let reply;
globalThis.fetch = async (url, options) => { calls.push({ url: String(url), ...options }); return reply(new URL(url)); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const tracks = (...items) => json({ tracks: { items } });
const spotify = await import("../docs/spotify.js");

test("a card's QR code can be read from an image", () => {
  const text = "www.hitstergame.com/de/aaaa0019/00012";
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), s = 6, size = (n + 8) * s, px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n * s; y++) for (let x = 0; x < n * s; x++) {
    if (q.isDark(Math.floor(y / s), Math.floor(x / s))) px.fill(0, ((y + 4 * s) * size + x + 4 * s) * 4, ((y + 4 * s) * size + x + 4 * s) * 4 + 3);
  }
  assert.equal(jsQR(px, size, size).data, text);
});

test("songs are found by recording code, then by title with a matching artist", async () => {
  reply = (u) => (u.searchParams.get("q").startsWith("isrc:") ? tracks({ id: "exact", artists: [] }) : tracks());
  assert.equal(await spotify.findTrack(["T", "A", 2000, "X1"]), "exact");
  reply = (u) => (u.searchParams.get("q").startsWith("isrc:") ? tracks()
    : tracks({ id: "cover", artists: [{ name: "Karaoke Crew" }] }, { id: "right", artists: [{ name: "Beyoncé" }] }));
  assert.equal(await spotify.findTrack(["T", "Beyonce & Friend", 2000, "X1"]), "right");
  reply = () => tracks({ id: "cover", artists: [{ name: "Karaoke Crew" }] });
  assert.equal(await spotify.findTrack(["T", "Beyonce", 2000, ""]), null);
});

test("play targets the chosen device, and a missing player is explained", async () => {
  reply = () => new Response(null, { status: 204 });
  await spotify.play("abc", "dev 1");
  assert.match(calls.at(-1).url, /device_id=dev%201$/);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { uris: ["spotify:track:abc"], position_ms: 0 });
  reply = () => json({ error: { message: "x" } }, 404);
  await assert.rejects(spotify.play("abc", ""), /Öffne die Spotify-App/);
});

test("an expired session renews itself", async () => {
  saved.set("spotify", JSON.stringify({ access: "old", refresh: "r", until: 0 }));
  reply = (u) => (u.hostname === "accounts.spotify.com" ? json({ access_token: "new", expires_in: 3600 }) : new Response(null, { status: 204 }));
  await spotify.pause("");
  assert.equal(calls.at(-1).headers.authorization, "Bearer new");
  assert.equal(JSON.parse(saved.get("spotify")).refresh, "r");
});
