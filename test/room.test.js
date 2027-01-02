import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { newGame } from "../server/game.js";
import { Room } from "../server/room.js";

const MIN = 60_000;
mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000_000_000 });
const wait = (minutes) => mock.timers.tick(minutes * MIN);

function setup(names = ["Ann", "Ben"], more = {}) {
  const room = new Room({
    ...more,
    game: newGame("123456"), hostKey: "key",
    send: (c, m) => c.got.push(m), changed: () => {}, info: () => ({}),
    seen: (c) => (c.open ? Date.now() : c.seenAt),
  });
  const enter = (first) => {
    const c = { got: [], open: true, role: null, playerId: null, ip: "x" };
    room.add(c);
    room.receive(c, JSON.stringify(first));
    return c;
  };
  const say = (c, t, more = {}) => room.receive(c, JSON.stringify({ t, ...more }));
  const host = enter({ t: "host", key: "key" });
  say(host, "name", { name: "Master" });
  const players = names.map((name) => enter({ t: "join", code: "123456", name }));
  const lock = (c) => { c.open = false; c.seenAt = Date.now(); }; // the phone's screen goes off
  const last = (c, t) => c.got.findLast((m) => m.t === t);
  const has = (name) => Object.values(room.game.players).some((p) => p.name === name);
  return { room, enter, say, host, players, lock, last, has };
}

test("a player can leave at any time and come back only as a new player", () => {
  const { room, enter, say, players: [ann, ben], last, has } = setup();
  const id = ann.playerId;
  say(ann, "leave");
  assert.ok(last(ann, "gone"));
  assert.ok(!has("Ann") && has("Ben"));
  assert.ok(last(enter({ t: "resume", id }), "gone"));
  enter({ t: "join", code: "123456", name: "Ann" });
  assert.ok(has("Ann"));
  assert.equal(last(ben, "gone"), undefined);
  assert.equal(room.clients.size, 5);
});

test("leaving after the end keeps the final results complete", () => {
  const { say, host, players: [ann], last, has } = setup();
  say(host, "begin");
  say(host, "end");
  say(ann, "leave");
  assert.ok(last(ann, "gone"));
  assert.ok(has("Ann"));
});

test("the master can skip a turn until it is revealed, and nothing of it counts", () => {
  const { room, say, host, players: [ann], last } = setup();
  say(host, "begin");
  for (const locked of [false, true]) {
    say(host, "start", { color: "blue" });
    say(ann, "answer", { value: "x" });
    if (locked) say(host, "lock");
    say(ann, "skip");
    assert.notEqual(room.game.phase, "idle");
    say(host, "skip");
    assert.equal(room.game.phase, "idle");
    assert.equal(room.game.turn, 0);
    assert.equal(last(ann, "state").state.skipped, true);
  }
  say(host, "start", { color: "blue" });
  assert.equal(last(ann, "state").state.me.answer, null);
  assert.equal(last(ann, "state").state.skipped, undefined);
  say(host, "lock");
  say(host, "reveal", { song: { title: "T" } });
  say(host, "skip");
  assert.match(last(host, "error").message, /nicht mehr überspringen/);
  assert.equal(room.game.phase, "reveal");
});

test("only the master removes players, and never themselves", () => {
  const { say, host, players: [ann, ben], last, has } = setup();
  say(ann, "kick", { names: ["Ben"] });
  assert.ok(has("Ben"));
  say(host, "kick", { names: ["Master"] });
  assert.match(last(host, "error").message, /nicht entfernt werden/);
  say(host, "begin");
  say(host, "start", { color: "blue" });
  say(ben, "answer", { value: "Queen" });
  say(host, "kick", { names: ["Ben"] });
  assert.match(last(ben, "gone").message, /hat dich/);
  assert.ok(!has("Ben"));
  assert.equal(last(host, "state").state.answered, 0);
  say(ben, "answer", { value: "Abba" });
  say(host, "lock");
  say(host, "reveal", { song: {} });
  assert.deepEqual(last(host, "state").state.waitingFor, []);
});

test("the master removes several players at once, skipping anyone already gone", () => {
  const { say, host, players: [ann, ben, cem], last, has } = setup(["Ann", "Ben", "Cem"]);
  say(host, "kick", { names: ["Ann", "Cem", "Nobody", "Master"] });
  assert.ok(!has("Ann") && !has("Cem") && has("Ben") && has("Master"));
  assert.ok(last(ann, "gone") && last(cem, "gone"));
  assert.equal(last(ben, "gone"), undefined);
});

test("everyone may see the leaderboard, without the secret player ids", () => {
  const { say, host, players: [ann], last } = setup();
  say(host, "begin");
  say(ann, "ranking");
  const { ranking } = last(ann, "ranking");
  assert.deepEqual(ranking.map((p) => p.name), ["Ann", "Ben", "Master"]);
  assert.ok(!JSON.stringify(ranking).includes(ann.playerId));
});

test("the time until inactive players drop out is 5, 10 or 15 minutes and fixed at the start", () => {
  const { room, say, host, players: [ann], last } = setup();
  assert.equal(last(host, "state").state.idleMinutes, 5);
  say(host, "idle", { minutes: 10 });
  say(host, "idle", { minutes: 7 });
  say(ann, "idle", { minutes: 15 });
  assert.equal(room.game.idleMinutes, 10);
  say(host, "begin");
  say(host, "idle", { minutes: 15 });
  assert.equal(room.game.idleMinutes, 10);
  say(host, "reset");
  assert.equal(room.game.idleMinutes, 10);
});

for (const minutes of [5, 10, 15]) test(`absent players drop out after ${minutes} minutes, present ones and the master stay`, () => {
  const { room, say, host, players: [, ben], lock, last, has } = setup();
  say(host, "idle", { minutes });
  say(host, "begin");
  lock(ben);
  lock(host); // the master is busy in the Hitster app
  for (let i = 1; i < minutes; i++) { wait(1); say(host, "categories"); room.tick(); }
  assert.ok(has("Ben"));
  assert.equal(room.nextTick(), Date.now() + MIN);
  wait(1);
  room.tick();
  assert.ok(!has("Ben") && has("Ann") && has("Master"));
  assert.match(last(ben, "gone").message, new RegExp(`${minutes} Minuten weg`));
  assert.match(last(host, "notice").message, /Ben/);
});

test("coming back in time starts the clock again", () => {
  const { room, enter, say, host, players: [, ben], lock, has } = setup();
  say(host, "idle", { minutes: 5 });
  say(host, "begin");
  const id = ben.playerId;
  lock(ben);
  room.leave(ben);
  wait(4);
  say(host, "start", { color: "blue" });
  const back = enter({ t: "resume", id });
  lock(back);
  wait(2);
  say(host, "lock");
  wait(2);
  say(host, "reveal", { song: {} });
  room.tick();
  assert.ok(has("Ben"));
  wait(1);
  room.tick();
  assert.ok(!has("Ben"));
});

test("waiting in the lobby and long breaks don't cost anyone their board", () => {
  const { room, say, host, players: [ann, ben], lock, has } = setup();
  say(host, "idle", { minutes: 5 });
  lock(ann);
  wait(60);
  assert.equal(room.nextTick(), null);
  say(host, "begin");
  room.tick();
  assert.ok(has("Ann"));
  lock(ben);
  wait(45); // dinner
  assert.equal(room.nextTick(), null);
  room.tick();
  say(host, "start", { color: "blue" });
  room.tick();
  assert.ok(has("Ann") && has("Ben"));
  wait(2); // three minutes counted before the break, two now
  room.tick();
  assert.ok(!has("Ann") && !has("Ben"));
});

test("games saved before this setting existed drop nobody", () => {
  const { room, say, host, players: [ann], lock, has } = setup();
  delete room.game.idleMinutes;
  say(host, "begin");
  lock(ann);
  for (let i = 0; i < 30; i++) { wait(1); say(host, "categories"); room.tick(); }
  assert.ok(has("Ann"));
});

test("the game mode is the master's choice and survives starting over", () => {
  const { room, say, host, players: [ann] } = setup();
  say(ann, "mode", { mode: "points" });
  assert.equal(room.game.mode, "classic");
  say(host, "mode", { mode: "points" });
  assert.equal(room.game.mode, "points");
  say(host, "reset");
  assert.equal(room.game.mode, "points");
});

test("only devices whose view changed get a new one, but whoever asked is always answered", () => {
  const { room, say, host, players: [ann, ben] } = setup();
  const states = (c) => c.got.filter((m) => m.t === "state").length;
  say(host, "idle", { minutes: 10 });
  const before = [states(ann), states(ben), states(host)];
  say(host, "idle", { minutes: 15 }); // players don't see this setting
  assert.deepEqual([states(ann), states(ben), states(host)], [before[0], before[1], before[2] + 1]);
  say(host, "begin");
  say(host, "start", { color: "blue" });
  say(ann, "answer", { value: "Abba" });
  const own = states(ann), other = states(ben);
  say(ann, "answer", { value: "Abba" }); // the page waits for this to close the input
  assert.equal(states(ann), own + 1);
  assert.equal(states(ben), other);
});

test("drawing a song takes a moment: double taps and a restart in between do no harm", async () => {
  const waiting = [];
  const songs = {
    draw: (played) => new Promise((ok, no) => waiting.push({ played, ok: (id) => ok({ song: { title: "T", artist: "A", year: 1990 }, source: { id }, clip: "c" + id, countries: [], played: [...played, id] }), no })),
    clip: async ({ id }) => "new" + id,
  };
  const { room, say, host, players: [ann], last } = setup(undefined, { songs });
  say(host, "source", { source: "app" });
  say(host, "begin");
  const first = say(host, "start", { color: "blue" });
  await say(host, "start", { color: "blue" });
  assert.equal(waiting.length, 1);
  assert.equal(room.game.phase, "idle");
  waiting[0].ok(1);
  await first;
  assert.equal(last(host, "state").state.round.clip, "c1");
  assert.equal(last(ann, "state").state.phase, "open");
  await say(host, "clip");
  assert.match(last(host, "state").state.round.clip, /^new1#\d+$/);
  say(host, "skip");

  const failed = say(host, "start", { color: "red" });
  assert.deepEqual(waiting[1].played, [1]);
  waiting[1].no(new Error("network"));
  const log = mock.method(console, "error", () => {});
  await failed;
  log.mock.restore();
  assert.match(last(host, "error").message, /nicht geklappt/);
  assert.equal(room.game.phase, "idle");

  const late = say(host, "start", { color: "red" }); // still possible after a failure
  say(host, "reset");
  waiting[2].ok(3);
  await late;
  assert.equal(room.game.phase, "lobby");
  assert.equal(room.game.source, "app");
  assert.deepEqual(room.game.played, [1]);
});

test("without a song list only printed cards can be chosen", () => {
  const { room, say, host, last } = setup();
  say(host, "source", { source: "app" });
  assert.match(last(host, "error").message, /keine Songliste/);
  assert.equal(room.game.source, "cards");
});
