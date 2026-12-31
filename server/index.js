import { createServer } from "node:http";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { extname, join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import qrcode from "qrcode-generator";
import * as rules from "./game.js";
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
  hostKey = randomBytes(9).toString("base64url");
  game = rules.newGame();
}
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(dataFile + ".tmp", JSON.stringify({ hostKey, game }), { mode: 0o600 });
  renameSync(dataFile + ".tmp", dataFile);
}
const save = () => { saveTimer ??= setTimeout(saveNow, 300); };

// ---------- web pages ----------
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const pages = { "/": "index.html", "/host": "index.html", "/screen": "index.html" };
const files = new Map(["index.html", "app.js", "style.css", "categories.js"].map((f) => [f, readFileSync(joinPath(root, "public", f))]));
files.set("qrcode.mjs", readFileSync(joinPath(root, "node_modules/qrcode-generator/dist/qrcode.mjs")));

const http = createServer((req, res) => {
  if (!mayConnect(req.socket.remoteAddress)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    return res.end("This game is only available on the host's Wi-Fi.");
  }
  const path = req.url.split("?")[0];
  const name = pages[path] ?? path.slice(1);
  const body = files.get(name);
  if (!body) return res.writeHead(404).end("Not found");
  res.writeHead(200, {
    "content-type": `${types[extname(name)]}; charset=utf-8`,
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'self'; connect-src 'self' ws:; img-src 'self' data:; frame-ancestors 'none'",
  });
  res.end(body);
});

// ---------- live connections ----------
const clients = new Set();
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

const send = (ws, message) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message)); };
function sendView(ws) {
  if (!ws.role) return;
  const online = ws.role === "player" ? null : new Set([...clients].map((c) => c.playerId).filter(Boolean));
  const state = rules.view(game, ws.role, ws.playerId, Date.now(), online);
  if (online) {
    state.online = online.size;
    state.url = serverUrl(PORT);
  }
  if (ws.role === "host") state.deck = DECK_URL;
  send(ws, { t: "state", state });
}
const sendAll = () => clients.forEach(sendView);

// 150 single answers must not cause 150 redraws a second on the master's phone.
let countTimer = null;
const sendCounts = () => {
  countTimer ??= setTimeout(() => {
    countTimer = null;
    clients.forEach((c) => { if (c.role && c.role !== "player") sendView(c); });
  }, 250);
};

let roundTimer = null;
function armTimer() {
  clearTimeout(roundTimer);
  if (game.phase !== "open" || !game.round.endsAt) return;
  roundTimer = setTimeout(() => { rules.lock(game); save(); sendAll(); }, Math.max(0, game.round.endsAt - Date.now()));
}

// ---------- joining ----------
const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
// Wrong codes per device, so nobody can simply try all 10,000.
const misses = new Map();
setInterval(() => misses.clear(), 60_000).unref();
function checkCode(ws, code) {
  const count = misses.get(ws.ip) ?? 0;
  if (count >= 10) throw new rules.GameError("Too many wrong codes. Wait a minute and try again.");
  if (sameText(code ?? "", game.code)) return;
  misses.set(ws.ip, count + 1);
  throw new rules.GameError("That code doesn't match. Check the master's screen.");
}

const enter = {
  join(ws, m) {
    checkCode(ws, m.code);
    const player = rules.join(game, m.name);
    ws.role = "player";
    ws.playerId = player.id;
    send(ws, { t: "joined", id: player.id });
    sendCounts();
  },
  // The player id doubles as the secret for coming back after a lost connection.
  resume(ws, m) {
    if (!Object.hasOwn(game.players, m.id ?? "") || m.id === game.hostId) return send(ws, { t: "gone" });
    ws.role = "player";
    ws.playerId = m.id;
    sendCounts();
  },
  host(ws, m) {
    if (!sameText(m.key ?? "", hostKey)) return send(ws, { t: "gone" });
    ws.role = "host";
    ws.playerId = game.hostId;
  },
  screen(ws, m) {
    checkCode(ws, m.code);
    ws.role = "screen";
  },
};

// ---------- actions during the game ----------
const playerActions = {
  answer: (ws, m) => rules.answer(game, ws.playerId, m.value),
  judge: (ws, m) => rules.judge(game, ws.playerId, m.correct),
  mark: (ws, m) => rules.mark(game, ws.playerId, m.cell),
};
const hostActions = {
  name: (ws, m) => {
    if (game.hostId) throw new rules.GameError("You already joined.");
    const id = rules.join(game, m.name, true).id;
    clients.forEach((c) => { if (c.role === "host") c.playerId = id; });
  },
  categories: (ws, m) => rules.setCategories(game, m.categories),
  begin: () => rules.begin(game),
  start: (ws, m) => rules.startRound(game, { color: m.color, card: findCard(m.card), seconds: m.seconds }),
  lock: () => rules.lock(game),
  reveal: (ws, m) => rules.reveal(game, m.song),
  finish: () => rules.finishTurn(game),
  end: () => rules.end(game),
  reset: () => {
    const categories = game.categories;
    game = { ...rules.newGame(), categories };
    clients.forEach((c) => {
      c.playerId = null;
      if (c.role !== "host") { c.role = null; send(c, { t: "gone" }); }
    });
  },
};

wss.on("connection", (ws, req) => {
  Object.assign(ws, { role: null, playerId: null, alive: true, ip: req.socket.remoteAddress });
  clients.add(ws);
  ws.on("pong", () => { ws.alive = true; });
  ws.on("error", () => ws.terminate());
  ws.on("close", () => { clients.delete(ws); sendCounts(); });
  ws.on("message", (raw) => {
    try {
      const m = JSON.parse(raw);
      if (!ws.role) {
        if (!Object.hasOwn(enter, m.t)) return;
        enter[m.t](ws, m);
        save();
        return sendView(ws);
      }
      if (ws.playerId && Object.hasOwn(playerActions, m.t)) {
        playerActions[m.t](ws, m);
        save();
        // The same player may be open in two tabs.
        clients.forEach((c) => { if (c.playerId === ws.playerId) sendView(c); });
        return sendCounts();
      }
      if (ws.role === "host" && Object.hasOwn(hostActions, m.t)) {
        hostActions[m.t](ws, m);
        armTimer();
        save();
        sendAll();
      }
    } catch (error) {
      if (error instanceof rules.GameError) return send(ws, { t: "error", message: error.message });
      if (!(error instanceof SyntaxError)) console.error(error);
      send(ws, { t: "error", message: "That didn't work. Try again." });
    }
  });
});

setInterval(() => {
  for (const ws of clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
    send(ws, { t: "ping" }); // the page itself can't see the line above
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
  console.log(`PLAYERS:    ${url}   code ${game.code}`);
  console.log(`BIG SCREEN: ${url}/screen#code=${game.code}\n`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { saveNow(); process.exit(0); });
