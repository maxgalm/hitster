import test from "node:test";
import assert from "node:assert/strict";
import * as g from "../server/game.js";
import { CATEGORIES, cleanAnswer } from "../public/categories.js";

function setup() {
  const game = g.newGame();
  const host = g.join(game, "Host", true);
  const ann = g.join(game, "Ann");
  g.begin(game);
  return { game, host, ann };
}
const song = { title: "T", artist: "A", year: 1985 };
function play(game, color, answers, s = song) {
  g.startRound(game, { color, card: s });
  for (const [p, a] of answers) g.answer(game, p.id, a);
  g.lock(game);
  g.reveal(game, s);
}

test("boards have 25 fields with six or seven per color", () => {
  for (let i = 0; i < 50; i++) {
    const b = g.newBoard();
    assert.equal(b.length, 25);
    for (const c of ["blue", "green", "yellow", "red"]) assert.ok([6, 7].includes(b.filter((x) => x === c).length));
  }
});

test("bingo works horizontally, vertically and diagonally", () => {
  assert.equal(g.LINES.length, 12);
  for (const l of [[5, 6, 7, 8, 9], [2, 7, 12, 17, 22], [0, 6, 12, 18, 24], [4, 8, 12, 16, 20]]) assert.equal(g.fullLines(l).length, 1);
  assert.equal(g.fullLines([3, 4, 5, 6, 7]).length, 0);
});

test("year tolerances, decades and before 2000", () => {
  const ok = (c, a) => CATEGORIES[c].test(a, 1985);
  assert.ok(ok("year", "1985") && !ok("year", "1986"));
  assert.ok(ok("year2", "1983") && !ok("year2", "1988"));
  assert.ok(ok("year3", "1988") && !ok("year3", "1989"));
  assert.ok(ok("year4", "1989") && !ok("year4", "1980"));
  assert.ok(ok("decade", "1980") && !ok("decade", "1990"));
  assert.ok(ok("before2000", "Vor 2000") && !ok("before2000", "2000 oder später"));
  assert.ok(CATEGORIES.before2000.test("2000 oder später", 2000));
});

test("invalid years and decades are refused", () => {
  for (const bad of ["", "85", "1899", "2027", "19x5", "1985.5"]) assert.equal(cleanAnswer("year", bad, 2026), null);
  assert.equal(cleanAnswer("year", " 1985 ", 2026), "1985");
  assert.equal(cleanAnswer("decade", "1985", 2026), null);
});

test("checked answers: only a correct player can mark, once, in the right color", () => {
  const { game, host, ann } = setup();
  play(game, "yellow", [[host, "1970"], [ann, "1980"]]);
  assert.equal(host.correct, false);
  assert.throws(() => g.mark(game, host.id, host.board.indexOf("yellow")), g.GameError);
  assert.throws(() => g.judge(game, host.id, true), g.GameError);
  assert.throws(() => g.mark(game, ann.id, ann.board.indexOf("red")), g.GameError);
  g.mark(game, ann.id, ann.board.indexOf("yellow"));
  assert.throws(() => g.mark(game, ann.id, ann.board.lastIndexOf("yellow")), g.GameError);
});

test("text answers are judged by the player", () => {
  const { game, host, ann } = setup();
  play(game, "blue", [[ann, "whoever"]]);
  assert.equal(ann.correct, null);
  assert.equal(g.canMark(game, ann), false);
  g.judge(game, ann.id, true);
  assert.equal(g.canMark(game, ann), true);
  assert.throws(() => g.judge(game, host.id, true), g.GameError, "no answer, nothing to judge");
});

test("the solution stays hidden until it may be shown", () => {
  const { game, host, ann } = setup();
  g.startRound(game, { color: "red", card: song });
  assert.equal(g.view(game, "host", host.id).round.song, undefined);
  g.lock(game);
  assert.equal(g.view(game, "player", ann.id).round.song, undefined);
  assert.equal(g.view(game, "screen").round.song, undefined);
  assert.equal(g.view(game, "host", host.id).round.song.year, 1985);
  assert.throws(() => g.answer(game, ann.id, "1985"), g.GameError);
});

test("bingo is announced after the turn, streaks and ranking add up", () => {
  const { game, ann } = setup();
  ann.board = Array(25).fill("yellow");
  for (let i = 0; i < 5; i++) {
    play(game, "yellow", [[ann, "1980"]]);
    g.mark(game, ann.id, i);
    assert.deepEqual(g.view(game, "player", ann.id).bingos, []);
    g.finishTurn(game);
  }
  assert.deepEqual(game.bingos, [{ name: "Ann", total: 1 }]);
  play(game, "yellow", []);
  g.finishTurn(game);
  assert.equal(ann.streak, 0);
  g.end(game);
  const [first] = g.ranking(game);
  assert.deepEqual(first, { name: "Ann", lines: 1, hits: 5, best: 5, marks: 5, place: 1 });
});

test("an unknown card needs a year only when the year decides", () => {
  const { game } = setup();
  g.startRound(game, { color: "red" });
  g.lock(game);
  assert.throws(() => g.reveal(game, {}), g.GameError);
  g.reveal(game, { year: "1999" });
  g.finishTurn(game);
  g.startRound(game, { color: "blue" });
  g.lock(game);
  g.reveal(game, {});
});

test("names are unique, seats limited to 150, categories distinct", () => {
  const game = g.newGame();
  for (let i = 0; i < 149; i++) g.join(game, "p" + i);
  assert.throws(() => g.join(game, "extra"), /voll/);
  g.join(game, "Host", true);
  assert.equal(Object.keys(game.players).length, 150);
  assert.throws(() => g.setCategories(game, { blue: "artist", green: "artist", yellow: "year", red: "decade" }), g.GameError);
  assert.throws(() => g.setCategories(game, { blue: "toString", green: "artist", yellow: "year", red: "decade" }), g.GameError);
  const other = g.newGame();
  g.join(other, "Ann");
  assert.throws(() => g.join(other, " ann "), /vergeben/);
});

test("the master sees who is still choosing and may finish anyway", () => {
  const { game, ann } = setup();
  g.startRound(game, { color: "blue" });
  g.answer(game, ann.id, "Queen");
  g.lock(game);
  g.reveal(game, {});
  const waiting = (online) => g.view(game, "host", game.hostId, Date.now(), online).waitingFor;
  assert.deepEqual(waiting(new Set([ann.id])), [{ name: "Ann", away: false }]);
  assert.deepEqual(waiting(new Set()), [{ name: "Ann", away: true }]);
  g.judge(game, ann.id, true);
  assert.equal(waiting().length, 1, "still has to mark a field");
  assert.equal(g.view(game, "player", ann.id).waitingFor, undefined);
  g.finishTurn(game);
  assert.equal(game.phase, "idle");
});

test("points mode: a bingo counts 3, a right answer 1, the longest run 3 more", () => {
  const { game, host, ann } = setup();
  assert.equal(game.mode, "classic");
  assert.throws(() => g.setMode(game, "points"), g.GameError); // only before the start
  Object.assign(host, { lines: 2, hits: 2, best: 1 });
  Object.assign(ann, { lines: 0, hits: 7, best: 4 });
  assert.deepEqual(g.ranking(game).map((p) => p.name), ["Host", "Ann"]);
  game.mode = "points";
  assert.deepEqual(g.ranking(game).map((p) => [p.name, p.points, p.place]), [["Ann", 10, 1], ["Host", 8, 2]]);
  Object.assign(host, { hits: 4, best: 4 }); // 6 + 4 + 3: both runs are the longest
  Object.assign(ann, { lines: 1 });          // 3 + 7 + 3
  assert.deepEqual(g.ranking(game).map((p) => [p.points, p.place]), [[13, 1], [13, 1]]);
  Object.assign(host, { lines: 0, hits: 1, best: 1 });
  Object.assign(ann, { lines: 0, hits: 1, best: 1 }); // one right answer is no run
  assert.deepEqual(g.ranking(game).map((p) => p.points), [1, 1]);
});

test("only known game modes can be chosen", () => {
  const game = g.newGame();
  assert.throws(() => g.setMode(game, "turbo"), g.GameError);
  g.setMode(game, "points");
  assert.equal(g.view(game, "host", null).mode, "points");
});

test("a mistapped field can be taken back until the round ends", () => {
  const { game, ann } = setup();
  ann.board = Array(25).fill("yellow");
  play(game, "yellow", [[ann, "1980"]]);
  g.mark(game, ann.id, 3);
  assert.equal(g.view(game, "player", ann.id).me.undo, 3);
  assert.throws(() => g.unmark(game, ann.id, 4), g.GameError);
  g.unmark(game, ann.id, 3);
  assert.deepEqual(ann.marks, []);
  assert.ok(g.canMark(game, ann));
  g.mark(game, ann.id, 4);
  g.finishTurn(game);
  assert.equal(g.view(game, "player", ann.id).me.undo, null);
  assert.throws(() => g.unmark(game, ann.id, 4), g.GameError);
  assert.deepEqual(ann.marks, [4]);
});

const drawn = (more = {}) => ({
  song: { title: "Lied", artist: "Duo", year: 1985, type: "Gruppe", countries: ["Schweden", "USA"], spotify: "https://x", ...more },
  source: { id: 7, deezer: 1, isrc: "I" }, clip: "https://clip", countries: ["Italien", "Schweden", "USA"], played: [7],
});

test("songs from the database: nobody sees the solution early, and the server checks the answers", () => {
  const { game, host, ann } = setup();
  game.phase = "lobby";
  g.setSource(game, "app");
  g.setCategories(game, { blue: "country", green: "group", yellow: "year", red: "title" });
  g.begin(game);
  const secret = (role, id) => assert.doesNotMatch(JSON.stringify(g.view(game, role, id).round), /Lied|Duo|1985|"deezer"|https:\/\/x/);
  const turn = (color, a, b) => {
    g.startRound(game, { color, drawn: drawn() });
    secret("host", host.id); secret("player", ann.id); secret("screen");
    g.answer(game, host.id, a);
    g.answer(game, ann.id, b);
    g.lock(game);
    secret("host", host.id); secret("player", ann.id); secret("screen");
    g.reveal(game, { title: "cheated", year: 2000 });
    const right = [host.correct, ann.correct];
    g.finishTurn(game);
    return right;
  };
  assert.deepEqual(turn("blue", "USA", "Italien"), [true, false]);
  assert.deepEqual(turn("green", "Solo", "Gruppe"), [false, true]);
  assert.deepEqual(turn("yellow", "1985", "1986"), [true, false]);
  assert.deepEqual(turn("red", "Lied", "Lied"), [null, null], "titles are still judged by the player");
  assert.equal(game.round.song.title, "Lied");
  assert.deepEqual(game.played, [7]);

  g.startRound(game, { color: "blue", drawn: drawn() });
  assert.throws(() => g.answer(game, ann.id, "Atlantis"), g.GameError);
  assert.equal(g.view(game, "host", host.id).round.clip, "https://clip");
  assert.equal(g.view(game, "player", ann.id).round.clip, undefined);
  assert.deepEqual(g.view(game, "player", ann.id).round.countries, ["Italien", "Schweden", "USA"]);
});

test("the country can only be asked about songs from the database", () => {
  const game = g.newGame();
  const wanted = { blue: "country", green: "artist", yellow: "decade", red: "title" };
  assert.throws(() => g.setCategories(game, wanted), /nur mit Songs aus der App/);
  g.setSource(game, "app");
  g.setCategories(game, wanted);
  g.setSource(game, "cards");
  assert.equal(new Set(Object.values(game.categories)).size, 4);
  assert.ok(!Object.values(game.categories).includes("country"));
  assert.throws(() => g.setSource(game, "radio"), g.GameError);
});
