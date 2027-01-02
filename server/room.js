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

// A break must not cost anyone their board: time without any action by the master counts
// towards a player's absence only for this many minutes.
const BREAK = 3;

export class Room {
  clients = new Set(); // { role, playerId, ip, ... }
  misses = new Map();
  countTimer = null;

  // send(client, message), changed() after every change to the game,
  // remember(client) when its role or player changed, info(client) for extra fields in its view,
  // seen(client) is when its page last reported, restart() returns the game that follows a reset,
  // songs: { draw(played), clip(source) } if there is a song database; both take a moment.
  // close(message) deletes the game if that is possible here. A minute is shorter in tests.
  constructor({ game, hostKey, send, changed, remember = () => {}, info, seen, online = () => true, findCard = () => null, songs = null, restart = rules.newGame, close = null, minute = 60_000 }) {
    Object.assign(this, { game, hostKey, send, changed, remember, info, seen, online, findCard, songs, restart, close, minute });
  }

  add(client) { this.clients.add(client); }
  leave(client) {
    if (!this.clients.delete(client)) return;
    const player = this.game.players[client.playerId];
    if (player) {
      player.seenAt = Math.max(player.seenAt ?? 0, this.seen(client));
      this.changed();
    }
    this.sendCounts();
  }

  // Returns a promise if the answer takes a moment.
  receive(client, raw) {
    const failed = (error) => {
      if (error instanceof rules.GameError) return this.send(client, { t: "error", message: error.message });
      if (!(error instanceof SyntaxError)) console.error(error);
      this.send(client, { t: "error", message: "Das hat nicht geklappt. Versuch es noch einmal." });
    };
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
      if (m.t === "ranking") return this.send(client, { t: "ranking", ranking: rules.ranking(this.game) });
      if (m.t === "leave" && client.role === "player") {
        this.drop(client.playerId);
        this.changed();
        return this.sendCounts();
      }
      if (client.playerId && Object.hasOwn(playerActions, m.t)) {
        this.game.players[client.playerId].seenAt = Date.now();
        playerActions[m.t](this.game, client.playerId, m);
        this.changed();
        // The same player may be open in two tabs.
        this.clients.forEach((c) => { if (c.playerId === client.playerId) this.sendView(c); });
        return this.sendCounts();
      }
      if (client.role === "host" && Object.hasOwn(hostActions, m.t)) {
        this.masterActed();
        const done = () => { this.changed(); this.sendAll(client); };
        const later = hostActions[m.t](this, m);
        return later ? later.then(done).catch(failed) : done();
      }
    } catch (error) { failed(error); }
  }

  // Draws a song and starts the turn with it, unless something else happened in the meantime.
  async drawAndStart({ color, seconds }) {
    const { game } = this;
    rules.checkStart(game, color);
    if (this.drawing === game) return; // tapped twice
    this.drawing = game;
    try {
      const drawn = await this.songs.draw(game.played ?? []);
      if (this.game === game && game.phase === "idle") rules.startRound(game, { color, seconds, drawn });
    } finally { if (this.drawing === game) this.drawing = null; }
  }

  // The address of a clip runs out, for example when the master's page is opened again later.
  async renewClip() {
    const { round } = this.game;
    if (!round?.drawn) return;
    const clip = await this.songs.clip(round.source);
    if (!clip) throw new rules.GameError("Der Song lässt sich gerade nicht abspielen. Überspring die Runde.");
    round.clip = `${clip}#${Date.now()}`; // Deezer may repeat an address; the page must load it again anyway
  }

  // ---------- players who leave, are removed or stay away ----------
  drop(id, message) {
    // The final results keep everyone who played to the end.
    if (this.game.phase !== "ended") rules.remove(this.game, id);
    this.clients.forEach((c) => {
      if (c.playerId !== id) return;
      this.send(c, { t: "gone", message });
      Object.assign(c, { role: null, playerId: null });
      this.remember(c);
    });
  }

  lastSeen() {
    const seen = new Map(Object.values(this.game.players).map((p) => [p.id, p.seenAt ?? 0]));
    this.clients.forEach((c) => { if (seen.has(c.playerId)) seen.set(c.playerId, Math.max(seen.get(c.playerId), this.seen(c))); });
    return seen;
  }

  // Waiting for the start and long breaks are not the players' fault, so their clock skips that time.
  masterActed() {
    const { game } = this, now = Date.now();
    const skip = game.phase === "lobby" ? Infinity : now - (game.masterAt ?? now) - BREAK * this.minute;
    if (skip > 0) for (const [id, at] of this.lastSeen()) game.players[id].seenAt = Math.min(now, at + skip);
    game.masterAt = now;
    this.changed(); // also when the action itself is refused
  }

  // Who drops out when, if they don't come back: [[id, time], ...]
  absences() {
    const { phase, hostId, idleMinutes, masterAt } = this.game;
    if (phase === "lobby" || phase === "ended" || !idleMinutes || !masterAt) return [];
    return [...this.lastSeen()].map(([id, at]) => [id, at + idleMinutes * this.minute])
      .filter(([id, due]) => id !== hostId && due <= masterAt + BREAK * this.minute);
  }

  dropAbsent() {
    const names = [];
    for (const [id, due] of this.absences()) {
      if (due > Date.now()) continue;
      names.push(this.game.players[id].name);
      this.drop(id, `Du warst ${this.game.idleMinutes} Minuten weg und bist deshalb ausgeschieden.`);
    }
    if (!names.length) return;
    this.changed();
    const who = names.length > 3 ? `${names.length} Spieler` : names.join(", ");
    this.clients.forEach((c) => { if (c.role === "host") this.send(c, { t: "notice", message: `Nach ${this.game.idleMinutes} Minuten Abwesenheit ausgeschieden: ${who}` }); });
    this.sendCounts();
  }

  // When tick() is needed next, or null.
  nextTick() {
    const { phase, round } = this.game;
    const times = this.absences().map(([, due]) => due);
    if (phase === "open" && round.endsAt) times.push(round.endsAt);
    return times.length ? Math.min(...times) : null;
  }
  tick() {
    this.timeUp();
    this.dropAbsent();
  }

  // Closes the answers once the time limit has passed.
  timeUp() {
    if (this.game.phase !== "open" || !this.game.round.endsAt || this.game.round.endsAt > Date.now()) return;
    rules.lock(this.game);
    this.changed();
    this.sendAll();
  }

  // always: the device asked for something and waits for the answer. Otherwise the view is
  // only sent if it differs from the last one; the time left alone doesn't count, pages count down themselves.
  sendView(client, always = true) {
    if (!client.role) return;
    const online = client.role === "player" ? null
      : new Set([...this.clients].filter((c) => c.playerId && this.online(c)).map((c) => c.playerId));
    const state = rules.view(this.game, client.role, client.playerId, Date.now(), online);
    if (online) state.online = online.size;
    const full = { ...state, ...this.info(client) };
    const view = JSON.stringify(full, (key, value) => (key === "msLeft" ? undefined : value));
    if (!always && view === client.last) return;
    client.last = view;
    this.send(client, { t: "state", state: full });
  }
  sendAll(actor) { this.clients.forEach((c) => this.sendView(c, c === actor)); }

  // 150 single answers must not cause 150 redraws a second on the master's phone.
  sendCounts() {
    this.countTimer ??= setTimeout(() => {
      this.countTimer = null;
      this.clients.forEach((c) => { if (c.role !== "player") this.sendView(c, false); });
    }, 500);
  }

  // Wrong codes per device, so nobody can simply try them all.
  checkCode(client, code) {
    const now = Date.now();
    const miss = this.misses.get(client.ip);
    const count = miss && now - miss.since < 60_000 ? miss.count : 0;
    if (count >= 10) throw new rules.GameError("Zu viele falsche Codes. Warte eine Minute und versuch es dann noch einmal.");
    if (sameText(code ?? "", this.game.code)) return;
    this.misses.set(client.ip, { count: count + 1, since: count ? miss.since : now });
    throw new rules.GameError("Der Code stimmt nicht. Schau auf den Bildschirm der Spielleitung.");
  }
}

const enter = {
  join(room, client, m) {
    room.checkCode(client, m.code);
    const player = rules.join(room.game, m.name);
    player.seenAt = Date.now();
    Object.assign(client, { role: "player", playerId: player.id });
    room.send(client, { t: "joined", id: player.id });
    room.sendCounts();
  },
  // The player id doubles as the secret for coming back after a lost connection.
  resume(room, client, m) {
    if (!Object.hasOwn(room.game.players, m.id ?? "") || m.id === room.game.hostId) return room.send(client, { t: "gone", message: "Du bist nicht mehr in diesem Spiel." });
    room.game.players[m.id].seenAt = Date.now();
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
  unmark: (game, id, m) => rules.unmark(game, id, m.cell),
};

const hostActions = {
  name: (room, m) => {
    if (room.game.hostId) throw new rules.GameError("Du bist schon dabei.");
    const id = rules.join(room.game, m.name, true).id;
    room.clients.forEach((c) => { if (c.role === "host") { c.playerId = id; room.remember(c); } });
  },
  categories: (room, m) => rules.setCategories(room.game, m.categories),
  idle: (room, m) => rules.setIdleMinutes(room.game, m.minutes),
  mode: (room, m) => rules.setMode(room.game, m.mode),
  source: (room, m) => {
    if (m.source === "app" && !room.songs) throw new rules.GameError("Hier gibt es keine Songliste.");
    rules.setSource(room.game, m.source);
  },
  // By name, because a player's id is the secret for coming back. Someone who just left is skipped.
  kick: (room, m) => {
    const names = new Set(Array.isArray(m.names) ? m.names : []);
    const found = Object.values(room.game.players).filter((p) => names.has(p.name) && p.id !== room.game.hostId);
    if (!found.length || room.game.phase === "ended") throw new rules.GameError("Dieser Spieler kann nicht entfernt werden.");
    found.forEach((p) => room.drop(p.id, "Die Spielleitung hat dich aus dem Spiel entfernt."));
  },
  close: (room) => room.close?.("Die Spielleitung hat das Spiel geschlossen."),
  begin: (room) => rules.begin(room.game),
  clip: (room) => room.renewClip(),
  start: (room, m) => (room.game.source === "app" && room.songs) ? room.drawAndStart(m) : rules.startRound(room.game, { color: m.color, card: room.findCard(m.card), seconds: m.seconds }),
  lock: (room) => rules.lock(room.game),
  reveal: (room, m) => rules.reveal(room.game, m.song),
  finish: (room) => rules.finishTurn(room.game),
  skip: (room) => rules.skip(room.game),
  end: (room) => rules.end(room.game),
  reset: (room) => {
    // Songs already played stay out of the next game too.
    const { categories, idleMinutes, mode, source, played } = room.game;
    room.game = { ...room.restart(), categories, idleMinutes: idleMinutes ?? 5, mode: mode ?? "classic", source: source ?? "cards", played: played ?? [] };
    room.clients.forEach((c) => {
      c.playerId = null;
      if (c.role !== "host") { c.role = null; room.send(c, { t: "gone" }); }
      room.remember(c);
    });
  },
};
