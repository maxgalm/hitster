// One game with its connected devices: who may do what, and who sees which update.
// Shared by the laptop (server/index.js) and the cloud (cloud/worker.js). It knows nothing
// about sockets, files or timers; those come in as functions.
import { randomBytes, timingSafeEqual } from "node:crypto";
import * as rules from "./game.js";

const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
export const newHostKey = () => randomBytes(18).toString("base64url");

export class Room {
  clients = new Set(); // { role, playerId, ip, ... }
  misses = new Map();
  countTimer = null;

  // send(client, message), changed() after every change to the game,
  // remember(client) when its role or player changed, info(client) for extra fields in its view,
  // restart() returns the game that follows a reset.
  constructor({ game, hostKey, send, changed, remember = () => {}, info, online = () => true, findCard = () => null, restart = rules.newGame }) {
    Object.assign(this, { game, hostKey, send, changed, remember, info, online, findCard, restart });
  }

  add(client) { this.clients.add(client); }
  leave(client) { if (this.clients.delete(client)) this.sendCounts(); }

  receive(client, raw) {
    try {
      const m = JSON.parse(raw);
      if (!client.role) {
        if (!Object.hasOwn(enter, m.t)) return;
        enter[m.t](this, client, m);
        if (!client.role) return;
        this.remember(client);
        this.changed();
        return this.sendView(client);
      }
      if (client.playerId && Object.hasOwn(playerActions, m.t)) {
        playerActions[m.t](this.game, client.playerId, m);
        this.changed();
        // The same player may be open in two tabs.
        this.clients.forEach((c) => { if (c.playerId === client.playerId) this.sendView(c); });
        return this.sendCounts();
      }
      if (client.role === "host" && Object.hasOwn(hostActions, m.t)) {
        hostActions[m.t](this, m);
        this.changed();
        this.sendAll();
      }
    } catch (error) {
      if (error instanceof rules.GameError) return this.send(client, { t: "error", message: error.message });
      if (!(error instanceof SyntaxError)) console.error(error);
      this.send(client, { t: "error", message: "That didn't work. Try again." });
    }
  }

  // Closes the answers once the time limit has passed.
  timeUp() {
    if (this.game.phase !== "open" || !this.game.round.endsAt || this.game.round.endsAt > Date.now()) return;
    rules.lock(this.game);
    this.changed();
    this.sendAll();
  }

  sendView(client) {
    if (!client.role) return;
    const online = client.role === "player" ? null
      : new Set([...this.clients].filter((c) => c.playerId && this.online(c)).map((c) => c.playerId));
    const state = rules.view(this.game, client.role, client.playerId, Date.now(), online);
    if (online) state.online = online.size;
    this.send(client, { t: "state", state: { ...state, ...this.info(client) } });
  }
  sendAll() { this.clients.forEach((c) => this.sendView(c)); }

  // 150 single answers must not cause 150 redraws a second on the master's phone.
  sendCounts() {
    this.countTimer ??= setTimeout(() => {
      this.countTimer = null;
      this.clients.forEach((c) => { if (c.role !== "player") this.sendView(c); });
    }, 250);
  }

  // Wrong codes per device, so nobody can simply try them all.
  checkCode(client, code) {
    const now = Date.now();
    const miss = this.misses.get(client.ip);
    const count = miss && now - miss.since < 60_000 ? miss.count : 0;
    if (count >= 10) throw new rules.GameError("Too many wrong codes. Wait a minute and try again.");
    if (sameText(code ?? "", this.game.code)) return;
    this.misses.set(client.ip, { count: count + 1, since: count ? miss.since : now });
    throw new rules.GameError("That code doesn't match. Check the master's screen.");
  }
}

const enter = {
  join(room, client, m) {
    room.checkCode(client, m.code);
    const player = rules.join(room.game, m.name);
    Object.assign(client, { role: "player", playerId: player.id });
    room.send(client, { t: "joined", id: player.id });
    room.sendCounts();
  },
  // The player id doubles as the secret for coming back after a lost connection.
  resume(room, client, m) {
    if (!Object.hasOwn(room.game.players, m.id ?? "") || m.id === room.game.hostId) return room.send(client, { t: "gone" });
    Object.assign(client, { role: "player", playerId: m.id });
    room.sendCounts();
  },
  host(room, client, m) {
    if (!sameText(m.key ?? "", room.hostKey)) return room.send(client, { t: "gone" });
    Object.assign(client, { role: "host", playerId: room.game.hostId });
  },
  screen(room, client, m) {
    room.checkCode(client, m.code);
    client.role = "screen";
  },
};

const playerActions = {
  answer: (game, id, m) => rules.answer(game, id, m.value),
  judge: (game, id, m) => rules.judge(game, id, m.correct),
  mark: (game, id, m) => rules.mark(game, id, m.cell),
};

const hostActions = {
  name: (room, m) => {
    if (room.game.hostId) throw new rules.GameError("You already joined.");
    const id = rules.join(room.game, m.name, true).id;
    room.clients.forEach((c) => { if (c.role === "host") { c.playerId = id; room.remember(c); } });
  },
  categories: (room, m) => rules.setCategories(room.game, m.categories),
  begin: (room) => rules.begin(room.game),
  start: (room, m) => rules.startRound(room.game, { color: m.color, card: room.findCard(m.card), seconds: m.seconds }),
  lock: (room) => rules.lock(room.game),
  reveal: (room, m) => rules.reveal(room.game, m.song),
  finish: (room) => rules.finishTurn(room.game),
  end: (room) => rules.end(room.game),
  reset: (room) => {
    room.game = { ...room.restart(), categories: room.game.categories };
    room.clients.forEach((c) => {
      c.playerId = null;
      if (c.role !== "host") { c.role = null; room.send(c, { t: "gone" }); }
      room.remember(c);
    });
  },
};
