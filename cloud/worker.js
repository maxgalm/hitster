// The cloud version on Cloudflare: anyone can start a game, and every game is its own
// Durable Object, found by its code. The game itself is the same as on the laptop.
import { DurableObject } from "cloudflare:workers";
import { newCode, newGame } from "../server/game.js";
import { Room, newHostKey } from "../server/room.js";
import { drawSong, findClip } from "./songs.js";

const KEEP = 24 * 3600 * 1000;    // games are deleted this long after the last action
const AWAY = 75_000;              // pages report every 30 seconds while they are open
const TRIES = 20, STARTS = 10;    // wrong codes and new games per address and minute

// Counted per running copy of this program, so the limits are a brake, not an exact quota.
const counts = new Map();
function count(kind, request) {
  const now = Date.now();
  if (counts.size > 5000) counts.clear();
  const key = `${kind} ${request.headers.get("cf-connecting-ip")}`;
  let c = counts.get(key);
  if (!c || now - c.since > 60_000) counts.set(key, c = { since: now, n: 0 });
  return c;
}

// Browsers don't tell a page why a connection was refused, so accept it and say why.
function refuse(message) {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(JSON.stringify({ t: "gone", message }));
  server.close(1000);
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const ownPage = request.headers.get("origin") === url.origin;

    if (url.pathname === "/api/games" && request.method === "POST") {
      if (!ownPage) return new Response("Forbidden", { status: 403 });
      const starts = count("start", request);
      if (++starts.n > STARTS) return Response.json({ message: "Zu viele neue Spiele. Warte eine Minute und versuch es dann noch einmal." }, { status: 429 });
      for (let i = 0; i < 10; i++) {
        const code = newCode();
        const hostKey = await env.GAMES.getByName(code).create(code, url.origin);
        if (hostKey) return Response.json({ code, hostKey });
      }
      return Response.json({ message: "Kein freier Spielcode gefunden. Versuch es noch einmal." }, { status: 503 });
    }

    if (url.pathname === "/ws" && request.headers.get("upgrade") === "websocket") {
      if (!ownPage) return new Response("Forbidden", { status: 403 });
      const code = url.searchParams.get("code") ?? "";
      const tries = count("code", request);
      if (tries.n >= TRIES) return refuse("Zu viele falsche Codes. Warte eine Minute und versuch es dann noch einmal.");
      const answer = /^\d{6}$/.test(code) ? await env.GAMES.getByName(code).fetch(request) : null;
      if (answer?.status === 101) return answer;
      tries.n++;
      return refuse("Es gibt kein Spiel mit diesem Code. Schau auf den Bildschirm der Spielleitung.");
    }
    return new Response("Not found", { status: 404 });
  },
};

export class Game extends DurableObject {
  room = null;
  saveTimer = null;

  constructor(ctx, env) {
    super(ctx, env);
    // Answered without waking the game, so open phones cost almost nothing between turns.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("saved");
      if (saved) this.open(saved);
    });
  }

  open({ game, hostKey, origin, usedAt }) {
    this.origin = origin;
    this.usedAt = usedAt;
    const seen = ({ ws, since }) => Math.max(since, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
    this.room = new Room({
      game, hostKey,
      restart: () => newGame(game.code), // the code is this game's address, so it stays
      send: ({ ws }, message) => { try { ws.send(JSON.stringify(message)); } catch { /* just closed */ } },
      remember: ({ ws, role, playerId, since }) => ws.serializeAttachment({ role, playerId, since }),
      seen, online: (client) => Date.now() - seen(client) < AWAY,
      close: (message) => this.delete(message),
      minute: Number(this.env.MINUTE) || undefined, // only set by the tests
      info: ({ role }) => (role === "player" ? {} : { url: this.origin, songs: Boolean(this.env.SONGS) }),
      songs: this.env.SONGS && { // DEEZER is only set by the tests
        draw: (played) => drawSong(this.env.SONGS, played, this.env.DEEZER),
        clip: (source) => findClip(source, this.env.DEEZER),
      },
      changed: () => this.changed(),
    });
    // After a pause the object starts anew, while the connections stayed open.
    for (const ws of this.ctx.getWebSockets()) this.attach(ws, ws.deserializeAttachment());
  }

  attach(ws, known) {
    ws.client = { ws, ip: "", ...known };
    this.room.add(ws.client);
  }

  // Returns the master's key, or null if this code is already in use.
  async create(code, origin) {
    if (this.room) return null;
    const hostKey = newHostKey();
    const game = { ...newGame(code), source: this.env.SONGS ? "app" : "cards" };
    const saved = { game, hostKey, origin, usedAt: Date.now() };
    this.open(saved);
    this.ctx.storage.put("saved", saved);
    this.schedule();
    return hostKey;
  }

  fetch() {
    if (!this.room) return new Response(null, { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const known = { role: null, playerId: null, since: Date.now() };
    server.serializeAttachment(known);
    this.attach(server, known);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    if (this.room && typeof message === "string" && message.length <= 4096) return this.room.receive(ws.client, message);
  }
  webSocketClose(ws) { this.room?.leave(ws.client); }
  webSocketError(ws) { this.room?.leave(ws.client); }

  // An alarm that comes too early only looks again, so it is moved only when needed sooner.
  schedule() {
    const at = Math.min(this.room.nextTick() ?? Infinity, this.usedAt + KEEP);
    if (this.alarmAt && this.alarmAt <= at) return;
    this.alarmAt = at;
    this.ctx.storage.setAlarm(at);
  }

  changed() {
    if (!this.room) return;
    this.usedAt = Date.now();
    this.schedule();
    // Many answers arrive at once; one write covers them.
    this.saveTimer ??= setTimeout(() => this.save(), 300);
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.room) return;
    const { game, hostKey } = this.room;
    this.ctx.storage.put("saved", { game, hostKey, origin: this.origin, usedAt: this.usedAt });
  }

  delete(message) {
    for (const { ws } of this.room.clients) {
      try {
        ws.send(JSON.stringify({ t: "gone", message }));
        ws.close(1000);
      } catch { /* just closed */ }
    }
    this.room.clients.clear();
    this.room = this.alarmAt = null;
    return this.ctx.storage.deleteAll();
  }

  // Ends the time to answer, drops absent players, and deletes the game when nobody has used it for a day.
  async alarm() {
    if (!this.room) return;
    if (Date.now() - this.usedAt >= KEEP) return this.delete("Dieses Spiel ist abgelaufen.");
    this.alarmAt = null;
    this.room.tick();
    this.schedule();
  }
}
