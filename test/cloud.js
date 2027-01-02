// Plays two games at once against the cloud version, running locally in Cloudflare's own runtime.
// Run: node test/cloud.js
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { toSql } from "../scripts/songs.js";

const PORT = 8789, ORIGIN = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "beatgrid-cloud-"));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let log = "";
async function boot(...more) {
  const p = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev", "--ip", "127.0.0.1", "--port", PORT, "--inspector-port", "0", "--persist-to", dir, ...more],
    { env: { ...process.env, CI: "1" }, detached: true });
  for (const out of [p.stdout, p.stderr]) out.on("data", (d) => { log += d; });
  for (let i = 0; i < 150; i++) {
    if (await fetch(ORIGIN).then((r) => r.ok, () => false)) return p;
    await pause(200);
  }
  throw new Error("The local cloud did not start:\n" + log);
}
async function stop(p) { process.kill(-p.pid, "SIGTERM"); await once(p, "exit"); await pause(300); }

function open(code, first, origin = ORIGIN) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?code=${code}`, { origin });
  const c = { ws, state: null, id: null, errors: [], gone: null, pong: 0 };
  ws.on("message", (d) => {
    if (String(d) === "pong") return c.pong++;
    const m = JSON.parse(d);
    if (m.t === "state") c.state = m.state;
    if (m.t === "joined") c.id = m.id;
    if (m.t === "error") c.errors.push(m.message);
    if (m.t === "gone") c.gone = m.message ?? "gone";
  });
  ws.on("open", () => first && ws.send(JSON.stringify(first)));
  return new Promise((ok, no) => { ws.on("open", () => ok(c)); ws.on("error", no); });
}
const send = (c, t, more = {}) => c.ws.send(JSON.stringify({ t, ...more }));
async function until(check, what) {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > 10_000) throw new Error("Timed out: " + what);
    await pause(5);
  }
  return Math.round(performance.now() - start);
}
const create = (origin = ORIGIN) => fetch(ORIGIN + "/api/games", { method: "POST", headers: { origin } });

// A song list of four, and a stand-in for Deezer: song 2 is only found by its ISRC, song 3 has no clip.
const country = { 1: "USA", 2: "Schweden", 3: "Italien", 4: "USA" };
const ids = Object.keys(country), isrc = (id) => `DEAX1050000${id}`;
function fillSongs() {
  writeFileSync(join(dir, "songs.sql"), toSql({
    tracks: ids.map((id) => ({ track_id: id, songname: `Song ${id}`, jahr_erstveroeffentlichung: `200${id}`, isrc: isrc(id), deezer_id: `10${id}`, spotify_url: "" })),
    artists: ids.map((id) => ({ artist_id: `A${id}`, name: `Artist ${id}`, artist_type: "Solo", herkunftsland: country[id] })),
    track_artists: [...ids.map((id) => ({ track_id: id, artist_id: `A${id}`, rolle: "primary" })), { track_id: "1", artist_id: "A3", rolle: "featured" }],
  }));
  for (const args of [["migrations", "apply", "songs"], ["execute", "songs", "--yes", "--file", join(dir, "songs.sql")]]) {
    const run = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", ...args, "--local", "--persist-to", dir], { encoding: "utf8", env: { ...process.env, CI: "1" } });
    assert.equal(run.status, 0, run.stdout + run.stderr);
  }
}
const deezer = createServer((req, res) => {
  const id = { "/track/101": 1, [`/track/isrc:${isrc(2)}`]: 2, "/track/104": 4 }[req.url];
  res.end(JSON.stringify(id ? { preview: `https://cdnt-preview.dzcdn.net/${id}.mp3` } : { error: { code: 800 } }));
}).listen(0, "127.0.0.1");
await once(deezer, "listening");

fillSongs();
const DEEZER = ["--var", `DEEZER:http://127.0.0.1:${deezer.address().port}`];
let server = await boot(...DEEZER);
async function run() {
  for (const path of ["/", "/host", "/screen", "/qrcode.mjs"]) {
    const res = await fetch(ORIGIN + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'self'/, path);
  }
  assert.equal((await create("http://evil.example")).status, 403);
  const one = await (await create()).json(), two = await (await create()).json();
  assert.match(one.code, /^\d{6}$/);
  assert.notEqual(one.code, two.code);
  await assert.rejects(open(one.code, null, "http://evil.example"));

  const host = await open(one.code, { t: "host", key: one.hostKey });
  const other = await open(two.code, { t: "host", key: two.hostKey });
  const thief = await open(two.code, { t: "host", key: one.hostKey });
  await until(() => host.state && other.state && thief.gone, "hosts");
  assert.equal(thief.state, null, "a master's key opens only that master's game");
  send(host, "name", { name: "Master" });
  send(other, "name", { name: "Other master" });
  let t = performance.now();
  const crowd = await Promise.all(Array.from({ length: 149 }, (_, i) => open(one.code, { t: "join", code: one.code, name: `Player ${i}` })));
  await until(() => crowd.every((c) => c.state?.me), "all joined");
  console.log("149 joined in", Math.round(performance.now() - t), "ms");
  const extra = await open(one.code, { t: "join", code: one.code, name: "Too many" });
  await until(() => extra.errors.some((e) => /voll/.test(e)), "151st refused");
  assert.equal(host.state.source, "app");
  send(host, "source", { source: "cards" });
  send(crowd[0], "begin");
  send(host, "begin");
  const all = [host, ...crowd];
  await until(() => all.every((c) => c.state.phase === "idle"), "begin");

  const turn = async (color, answer, song) => {
    send(host, "start", { color });
    await until(() => all.every((c) => c.state.phase === "open"), "open");
    all.forEach((c) => send(c, "answer", { value: answer }));
    await until(() => host.state.answered === 150, "answers");
    send(host, "lock");
    await until(() => host.state.phase === "locked", "locked");
    send(host, "reveal", { song });
    await until(() => all.every((c) => c.state.phase === "reveal"), "reveal");
    all.forEach((c) => { if (c.state.me.correct === null) send(c, "judge", { correct: true }); });
    await until(() => all.every((c) => c.state.me.correct !== null), "judged");
    all.forEach((c) => { if (c.state.me.canMark) send(c, "mark", { cell: c.state.me.board.findIndex((x, i) => x === color && !c.state.me.marks.includes(i)) }); });
    await until(() => host.state.waiting === 0, "marked");
    send(host, "finish");
    await until(() => all.every((c) => c.state.phase === "idle"), "finish");
  };
  t = performance.now();
  for (let i = 0; i < 5; i++) for (const [c, a] of [["yellow", "2010"], ["red", "2013"], ["blue", "x"], ["green", "y"]]) await turn(c, a, { title: "T", artist: "A", year: 2012 });
  console.log("20 turns in", Math.round(performance.now() - t), "ms");
  assert.equal(other.state.players, 1, "games don't mix");

  // Idle long enough for the runtime to put the game to sleep; connections must survive that.
  await pause(13_000);
  crowd[3].ws.send("ping");
  await until(() => crowd[3].pong === 1, "pong while asleep");
  await turn("yellow", "2010", { year: 2012 });
  assert.equal(crowd[3].state.turn, 21);
  assert.equal(host.state.online, 150);
  console.log("woke up with all 150 connections");

  send(host, "start", { color: "red", seconds: 2 });
  await until(() => all.every((c) => c.state.phase === "open"), "timed round");
  const took = await until(() => all.every((c) => c.state.phase === "locked"), "time limit");
  assert.ok(took > 1500 && took < 4000, `time limit took ${took} ms`);

  await pause(500);
  const marks = crowd[5].state.me.marks.length;
  await stop(server);
  server = await boot(...DEEZER);
  const back = await open(one.code, { t: "resume", id: crowd[5].id });
  await until(() => back.state?.me, "resume");
  assert.equal(back.state.me.marks.length, marks);
  assert.equal(back.state.phase, "locked");
  console.log("server restart: player came back with the same board");

  const host2 = await open(one.code, { t: "host", key: one.hostKey });
  await until(() => host2.state, "host back");
  send(host2, "reset");
  await until(() => host2.state.phase === "lobby" && back.gone, "reset");
  assert.equal(host2.state.code, one.code);
  assert.equal(host2.state.players, 0);

  const other2 = await open(two.code, { t: "host", key: two.hostKey }); // before the limits below are used up
  await until(() => other2.state, "other master back");
  const wrong = one.code === "000000" || two.code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 20; i++) assert.match((await open(wrong, null).then(async (c) => { await until(() => c.gone, "gone"); return c; })).gone, /kein Spiel/);
  const blocked = await open(one.code, null);
  await until(() => blocked.gone, "blocked");
  assert.match(blocked.gone, /Zu viele falsche Codes/);
  const made = [];
  for (let i = 0; i < 12; i++) made.push((await create()).status);
  assert.equal(made.at(-1), 429);
  console.log("wrong codes and mass starts are stopped");

  // Songs from the database: five turns with three playable songs, so one comes again.
  send(other2, "categories", { categories: { blue: "country", green: "title", yellow: "decade", red: "group" } });
  send(other2, "begin");
  await until(() => other2.state.phase === "idle", "begin with the song list");
  const played = [];
  for (let i = 0; i < 5; i++) {
    send(other2, "start", { color: "blue" });
    await until(() => other2.state.phase === "open", "song drawn");
    const id = other2.state.round.clip.match(/(\d)\.mp3$/)[1];
    assert.ok(!JSON.stringify(other2.state).includes("Artist"), "the master doesn't see the solution");
    assert.deepEqual(other2.state.round.countries, ["Italien", "Schweden", "USA"]);
    send(other2, "answer", { value: "USA" });
    send(other2, "lock");
    send(other2, "reveal");
    await until(() => other2.state.phase === "reveal", "solution");
    assert.equal(other2.state.round.song.title, `Song ${id}`);
    assert.equal(other2.state.round.song.artist, id === "1" ? "Artist 1 feat. Artist 3" : `Artist ${id}`);
    assert.equal(other2.state.me.correct, country[id] === "USA");
    send(other2, "finish");
    await until(() => other2.state.phase === "idle", "finish");
    played.push(id);
  }
  assert.deepEqual([...new Set(played.slice(0, 3))].sort(), ["1", "2", "4"], "no song twice before all were played");
  assert.notEqual(played[2], played[3]);
  console.log("songs from the database are drawn, played and solved:", played.join(" "));

  // Leaving, removing and dropping out, with a "minute" of 0.4 seconds.
  await stop(server);
  server = await boot("--var", "MINUTE:400");
  const game = await (await create()).json();
  const master = await open(game.code, { t: "host", key: game.hostKey });
  const [ann, ben, cem, dan] = await Promise.all(["Ann", "Ben", "Cem", "Dan"].map((name) => open(game.code, { t: "join", code: game.code, name })));
  await until(() => master.state?.players === 4, "four players");
  send(master, "name", { name: "Master" });
  send(master, "idle", { minutes: 5 });
  send(master, "begin");
  await until(() => ann.state.phase === "idle", "begin");
  send(ben, "leave");
  send(master, "kick", { names: ["Cem"] });
  await until(() => ben.gone && /hat dich/.test(cem.gone) && master.state.players === 3, "left and removed");
  const active = setInterval(() => send(ann, "mark", { cell: 0 }), 200); // refused, but a sign of life
  t = performance.now();
  while (performance.now() - t < 1500) { send(master, "begin"); await pause(200); }
  assert.equal(dan.gone, null);
  await until(() => /5 Minuten weg/.test(dan.gone), "Dan drops out by the alarm alone");
  clearInterval(active);
  assert.equal(ann.gone, null);
  await until(() => master.state.players === 2, "two left");
  send(master, "close");
  await until(() => ann.gone && master.gone, "closed");
  const late = await open(game.code, { t: "resume", id: ann.id });
  await until(() => /kein Spiel/.test(late.gone), "closed game is deleted");
  console.log("leaving, removing, dropping out and closing work");
}
let code = 0;
try { await run(); console.log("OK"); } catch (e) { console.error("FAILED", e, "\n", log.slice(-2500)); code = 1; }
await stop(server).catch(() => {});
deezer.close();
rmSync(dir, { recursive: true, force: true });
process.exit(code);
