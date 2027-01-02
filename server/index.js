import { createServer } from "node:http";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { extname, join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import qrcode from "qrcode-generator";
import { newGame } from "./game.js";
import { Room, newHostKey } from "./room.js";
import { findCard } from "./cards.js";
import { mayConnect, serverUrl } from "./network.js";

const PORT = Number(process.env.PORT) || 8080;
const DECK_URL = process.env.DECK_URL || "https://maxgalm.github.io/hitster/";
const root = fileURLToPath(new URL("..", import.meta.url));
const dataDir = process.env.DATA_DIR || joinPath(root, "data");
const dataFile = joinPath(dataDir, "game.json");

// ---------- saved state: a restart of the laptop does not lose the game ----------
// "npm run new" skips it: fresh game, and old master links stop working.
let hostKey, game;
try {
  if (process.argv.includes("--new")) throw Object.assign(new Error(), { code: "ENOENT" });
  ({ hostKey, game } = JSON.parse(readFileSync(dataFile, "utf8")));
} catch (error) {
  if (error.code !== "ENOENT") console.error("Could not read the saved game, starting a new one:", error.message);
  hostKey = newHostKey();
  game = newGame();
}
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(dataFile + ".tmp", JSON.stringify({ hostKey, game: room.game }), { mode: 0o600 });
  renameSync(dataFile + ".tmp", dataFile);
}
const save = () => { saveTimer ??= setTimeout(saveNow, 300); };

// ---------- web pages ----------
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const pages = { "/": "index.html", "/host": "index.html", "/screen": "index.html" };
const files = new Map(["index.html", "app.js", "animations.js", "style.css", "categories.js", "qrcode.mjs",
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable.png"].map((f) => [f, readFileSync(joinPath(root, "public", f))]));
// The page is made for the cloud, where anyone can start a game. Here the laptop already did.
files.set("index.html", String(files.get("index.html")).replace(" data-cloud", ""));

const http = createServer((req, res) => {
  if (!mayConnect(req.socket.remoteAddress)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Dieses Spiel ist nur im WLAN des Gastgebers erreichbar.");
  }
  const path = req.url.split("?")[0];
  const name = pages[path] ?? path.slice(1);
  const body = files.get(name);
  if (!body) return res.writeHead(404).end("Not found");
  res.writeHead(200, {
    "content-type": extname(name) === ".png" ? types[".png"] : `${types[extname(name)]}; charset=utf-8`,
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'self'; connect-src 'self' ws:; img-src 'self' data:; frame-ancestors 'none'",
  });
  res.end(body);
});

// ---------- live connections ----------
const room = new Room({
  game, hostKey, findCard,
  send: (ws, message) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message)); },
  changed: () => { save(); armTimer(); },
  seen: (ws) => ws.seenAt,
  info: (ws) => (ws.role === "player" ? {} : { url: serverUrl(PORT), ...(ws.role === "host" && { deck: DECK_URL }) }),
});
const wss = new WebSocketServer({
  server: http,
  path: "/ws",
  maxPayload: 4096,
  verifyClient: ({ req }) => {
    let origin = null;
    try { origin = new URL(req.headers.origin).host; } catch { /* not a browser page */ }
    return mayConnect(req.socket.remoteAddress) && origin === req.headers.host;
  },
});

let timer = null;
function armTimer() {
  clearTimeout(timer);
  const at = room.nextTick();
  if (at) timer = setTimeout(() => { room.tick(); armTimer(); }, Math.max(0, at - Date.now()) + 5);
}

wss.on("connection", (ws, req) => {
  Object.assign(ws, { role: null, playerId: null, alive: true, seenAt: Date.now(), ip: req.socket.remoteAddress });
  room.add(ws);
  ws.on("pong", () => { ws.alive = true; ws.seenAt = Date.now(); });
  ws.on("error", () => ws.terminate());
  ws.on("close", () => room.leave(ws));
  // Pages ask regularly whether the connection still works.
  ws.on("message", (raw) => (String(raw) === "ping" ? ws.send("pong") : room.receive(ws, raw)));
});

setInterval(() => {
  for (const ws of room.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 20_000).unref();

http.on("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Is the game running in another window?` : error);
  process.exit(1);
});
http.listen(PORT, () => {
  saveNow();
  armTimer();
  const url = serverUrl(PORT);
  const link = `${url}/host#key=${hostKey}`;
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  console.log(`\nMASTER: scan this with your phone. Don't show it to the players.\n\n${qr.createASCII(1, 2)}\n\n${link}\n`);
  console.log(`PLAYERS:    ${url}   code ${room.game.code}`);
  console.log(`BIG SCREEN: ${url}/screen#code=${room.game.code}\n`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { saveNow(); process.exit(0); });
