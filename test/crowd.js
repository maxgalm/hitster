// Plays a full game with 149 simulated phones and one master against a real server.
// Run: node test/crowd.js
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";
import WebSocket from "ws";

const PORT = 8099, ORIGIN = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "beatgrid-"));
const boot = async () => {
  const p = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, PORT, DATA_DIR: dir } });
  p.stderr.pipe(process.stderr);
  await once(p.stdout, "data");
  return p;
};
let server = await boot();
async function open(first, origin = ORIGIN) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { origin });
  const c = { ws, state: null, id: null, errors: [], bytes: 0 };
  ws.on("message", (d) => {
    c.bytes += d.length;
    const m = JSON.parse(d);
    if (m.t === "state") c.state = m.state;
    if (m.t === "joined") c.id = m.id;
    if (m.t === "error") c.errors.push(m.message);
  });
  await once(ws, "open");
  if (first) ws.send(JSON.stringify(first));
  return c;
}
const send = (c, t, more = {}) => c.ws.send(JSON.stringify({ t, ...more }));
async function until(check, what) {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > 8000) throw new Error("Timed out: " + what);
    await new Promise((r) => setTimeout(r, 5));
  }
  return Math.round(performance.now() - start);
}

await assert.rejects(open(null, "http://evil.example"));

const run = async () => {
  server.kill("SIGTERM"); await once(server, "exit");
  const { hostKey, game } = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
  assert.match(game.code, /^\d{6}$/);
  server = await boot();
  const host = await open({ t: "host", key: hostKey });
  await until(() => host.state, "host");
  send(host, "name", { name: "Master" });
  const wrong = await open({ t: "join", code: game.code === "000000" ? "111111" : "000000", name: "x" });
  await until(() => wrong.errors.length, "wrong code refused");
  let t = performance.now();
  const crowd = await Promise.all(Array.from({ length: 149 }, (_, i) => open({ t: "join", code: game.code, name: `Player ${i}` })));
  await until(() => crowd.every((c) => c.state?.me), "all joined");
  console.log("149 joined in", Math.round(performance.now() - t), "ms");
  const extra = await open({ t: "join", code: game.code, name: "Too many" });
  await until(() => extra.errors.some((e) => /voll/.test(e)), "151st refused");
  send(crowd[0], "begin");
  send(host, "begin");
  await until(() => crowd.every((c) => c.state.phase === "idle"), "begin");
  const all = [host, ...crowd];
  for (let turn = 1; turn <= 20; turn++) {
    const color = ["yellow", "red", "blue", "green"][turn % 4];
    send(host, "start", { color, card: "de-aaaa0019/2" }); // card 2: year 2012
    const opened = await until(() => all.every((c) => c.state.phase === "open"), "open");
    assert.ok(all.every((c) => !JSON.stringify(c.state).includes("2012")), "solution must not leak");
    const value = { yellow: "2010", red: "2013", blue: "x", green: "y" }[color];
    all.forEach((c, i) => send(c, "answer", { value: i % 10 === 9 && color === "yellow" ? "1990" : value }));
    await until(() => host.state.answered === 150, "answers");
    send(host, "lock");
    await until(() => all.every((c) => c.state.phase === "locked"), "locked");
    send(host, "reveal", { song: host.state.round.song });
    const revealed = await until(() => all.every((c) => c.state.phase === "reveal"), "reveal");
    if (color === "blue" || color === "green") all.forEach((c) => send(c, "judge", { correct: true }));
    await until(() => all.every((c) => c.state.me.correct !== null), "judged");
    all.forEach((c) => { if (c.state.me.canMark) send(c, "mark", { cell: c.state.me.board.findIndex((x, i) => x === color && !c.state.me.marks.includes(i)) }); });
    await until(() => host.state.waiting === 0, "marked");
    send(host, "finish");
    await until(() => all.every((c) => c.state.phase === "idle"), "finish");
    if (turn === 1) console.log("round start reached everyone in", opened, "ms, solution in", revealed, "ms");
    if (turn === 10) {
      const id = crowd[5].id, marks = crowd[5].state.me.marks.length;
      server.kill("SIGTERM"); await once(server, "exit"); server = await boot();
      const again = await open2(id);
      assert.equal(again.state.me.marks.length, marks);
      console.log("server restart: player came back with the same board");
      for (let i = 0; i < all.length; i++) {
        const c = await open(i ? { t: "resume", id: all[i].id } : { t: "host", key: hostKey });
        Object.assign(all[i], { ws: c.ws }); c.ws.removeAllListeners("message");
        c.ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "state") all[i].state = m.state; });
      }
    }
  }
  send(host, "end");
  await until(() => all.every((c) => c.state.ranking), "ranking");
  const [top] = host.state.ranking;
  console.log("after 20 turns:", host.state.ranking.filter((p) => p.lines).length, "players with a bingo, winner:", JSON.stringify(top));
  assert.equal(host.state.ranking.length, 150);

  // The master can start over at any point, also in the middle of a round.
  send(host, "reset");
  await until(() => host.state.phase === "lobby" && !host.state.me, "reset after the end");
  send(host, "name", { name: "First master" });
  await until(() => host.state.me, "first master");
  const oldCode = host.state.code;
  const guest = await open({ t: "join", code: oldCode, name: "Guest" });
  await until(() => guest.state?.me, "guest");
  send(host, "begin");
  send(host, "start", { color: "red", card: "de-aaaa0019/2", seconds: 1 });
  await until(() => guest.state.phase === "open", "round");
  send(guest, "reset");
  send(host, "reset");
  await until(() => host.state.phase === "lobby" && !host.state.me, "reset during a round");
  assert.equal(host.state.players, 0);
  const back = await open({ t: "resume", id: guest.id });
  send(host, "name", { name: "Second master" });
  await until(() => host.state.me?.name === "Second master", "new master");
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(host.state.phase, "lobby", "the old countdown must not touch the new game");
  assert.equal(back.state, null, "old players must join again");
  console.log("restart works after the end and during a round");
};
const open2 = async (id) => { const c = await open({ t: "resume", id }); await until(() => c.state?.me, "resume"); return c; };
let code = 0;
try { await run(); console.log("OK"); } catch (e) { console.error("FAILED", e); code = 1; }
server.kill("SIGKILL");
rmSync(dir, { recursive: true, force: true });
process.exit(code);
