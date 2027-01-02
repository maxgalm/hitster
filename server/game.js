// The rules of one game. No networking here, so everything can be tested directly.
//
// Phases:  lobby -> idle -> open -> locked -> reveal -> idle ... -> ended
//   open    players listen and answer
//   locked  answers are closed, the master checks the card
//   reveal  players see the solution, judge text answers and mark a field
//   idle    turn is over, bingos are announced
import { randomBytes, randomInt } from "node:crypto";
import { CATEGORIES, COLORS, FIRST_YEAR, IDLE_MINUTES, askable, cleanAnswer } from "../public/categories.js";

export const MAX_PLAYERS = 150;
// classic: bingos before right answers before the longest run. points: one sum decides.
export const MODES = ["classic", "points"];
// Where the songs come from. cards: printed cards, the master enters the solution.
// app: drawn from the database, and nobody sees the solution early, not even the master.
export const SOURCES = ["cards", "app"];
const POINTS = { line: 3, hit: 1, longest: 3 };

export class GameError extends Error {}
const need = (ok, message) => { if (!ok) throw new GameError(message); };
const newId = () => randomBytes(16).toString("hex");

export const LINES = (() => {
  const n = [0, 1, 2, 3, 4];
  return [
    ...n.map((r) => n.map((c) => r * 5 + c)),
    ...n.map((c) => n.map((r) => r * 5 + c)),
    n.map((i) => i * 6),
    n.map((i) => 4 + i * 4),
  ];
})();

export function newBoard() {
  // 25 fields over 4 colors: six of each, plus one extra of a random color.
  const cells = [...COLORS.flatMap((c) => Array(6).fill(c)), COLORS[randomInt(4)]];
  for (let i = cells.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells;
}

export const fullLines = (marks) => LINES.filter((line) => line.every((i) => marks.includes(i)));

export const newCode = () => String(randomInt(1_000_000)).padStart(6, "0");

export function newGame(code = newCode()) {
  return {
    code,
    phase: "lobby",
    categories: { blue: "artist", green: "title", yellow: "decade", red: "year2" },
    idleMinutes: 5,
    mode: "classic",
    source: "cards",
    played: [], // numbers of the songs drawn so far
    turn: 0,
    round: null,
    players: {},
    hostId: null,
    bingos: [],
  };
}

export function join(game, name, isHost = false) {
  need(game.phase !== "ended", "Dieses Spiel ist schon vorbei.");
  const clean = String(name ?? "").replace(/\s+/g, " ").trim();
  need(clean.length >= 1 && clean.length <= 20, "Wähle einen Namen mit 1 bis 20 Zeichen.");
  const all = Object.values(game.players);
  need(!all.some((p) => p.name.toLowerCase() === clean.toLowerCase()), "Der Name ist schon vergeben. Nimm einen anderen.");
  // One seat is always kept for the master.
  need(isHost || all.length < MAX_PLAYERS - (game.hostId ? 0 : 1), "Dieses Spiel ist voll.");
  const player = {
    id: newId(), name: clean, board: newBoard(), marks: [],
    answer: null, correct: null, marked: false,
    lines: 0, hits: 0, streak: 0, best: 0,
  };
  game.players[player.id] = player;
  if (isHost) game.hostId = player.id;
  return player;
}

export function setCategories(game, wanted) {
  need(game.phase === "lobby", "Nach dem Start lassen sich die Kategorien nicht mehr ändern.");
  const picked = COLORS.map((c) => wanted?.[c]);
  need(picked.every((k) => Object.hasOwn(CATEGORIES, k)), "Wähle für jede Farbe eine Kategorie.");
  need(picked.every((k) => askable(k, game.source ?? "cards")), "Diese Kategorie gibt es nur mit Songs aus der App.");
  need(new Set(picked).size === COLORS.length, "Jede Kategorie darf nur einmal vorkommen.");
  game.categories = Object.fromEntries(COLORS.map((c, i) => [c, picked[i]]));
}

export function setIdleMinutes(game, minutes) {
  need(game.phase === "lobby", "Das lässt sich nach dem Start nicht mehr ändern.");
  need(IDLE_MINUTES.includes(minutes), "Wähle eine Zeit aus der Liste.");
  game.idleMinutes = minutes;
}

export function setMode(game, mode) {
  need(game.phase === "lobby", "Der Spielmodus lässt sich nach dem Start nicht mehr ändern.");
  need(MODES.includes(mode), "Diesen Spielmodus gibt es nicht.");
  game.mode = mode;
}

export function setSource(game, source) {
  need(game.phase === "lobby", "Die Musik lässt sich nach dem Start nicht mehr umstellen.");
  need(SOURCES.includes(source), "Diese Musikquelle gibt es nicht.");
  game.source = source;
  // A category that can't be asked any more makes room for one that isn't in use.
  for (const c of COLORS) {
    if (askable(game.categories[c], source)) continue;
    game.categories[c] = Object.keys(CATEGORIES).find((k) => askable(k, source) && !Object.values(game.categories).includes(k));
  }
}

export function remove(game, id) {
  need(Object.hasOwn(game.players, id), "Dieser Spieler ist schon weg.");
  need(id !== game.hostId, "Die Spielleitung kann nicht entfernt werden.");
  delete game.players[id];
}

export function begin(game) {
  need(game.phase === "lobby", "Das Spiel läuft schon.");
  need(game.hostId, "Gib zuerst deinen Namen ein.");
  game.phase = "idle";
}

export function checkStart(game, color) {
  need(game.phase === "idle", "Schließ zuerst die laufende Runde ab.");
  need(COLORS.includes(color), "Wähle zuerst eine Farbe.");
}

// card: what a printed card says, if known. drawn: a song from the database, see cloud/songs.js.
export function startRound(game, { color, card = null, drawn = null, seconds = 0 }, now = Date.now()) {
  checkStart(game, color);
  const limit = Math.min(Math.max(Number(seconds) || 0, 0), 600);
  for (const p of Object.values(game.players)) Object.assign(p, { answer: null, correct: null, marked: false });
  game.turn++;
  game.skipped = false;
  game.bingos = [];
  game.round = { color, category: game.categories[color], song: card, endsAt: limit ? now + limit * 1000 : null };
  if (drawn) {
    const { song, source, clip, countries, played } = drawn;
    Object.assign(game.round, { song, source, clip, countries, drawn: true });
    game.played = played;
  }
  game.phase = "open";
}

export function answer(game, id, raw) {
  need(game.phase === "open", "Es werden keine Antworten mehr angenommen.");
  const value = cleanAnswer(game.round.category, raw, undefined, game.round.countries);
  need(value !== null, CATEGORIES[game.round.category].input === "year"
    ? `Gib ein Jahr von ${FIRST_YEAR} bis ${new Date().getFullYear()} ein.` : "Gib zuerst eine Antwort ein.");
  game.players[id].answer = value;
}

export function lock(game) {
  need(game.phase === "open", "Gerade läuft keine Runde.");
  game.phase = "locked";
}

// Drops the running turn, for example if the wrong song plays. Nothing of it counts,
// and its number is used again.
export function skip(game) {
  need(game.phase === "open" || game.phase === "locked", "Diese Runde lässt sich nicht mehr überspringen.");
  game.turn--;
  game.round = null;
  game.skipped = true;
  game.phase = "idle";
}

export function reveal(game, song) {
  need(game.phase === "locked", "Schließ zuerst die Antworten.");
  const category = CATEGORIES[game.round.category], { drawn } = game.round;
  if (!drawn) {
    const year = Number(song?.year) || null;
    const validYear = Number.isInteger(year) && year >= FIRST_YEAR && year <= new Date().getFullYear();
    need(validYear || (year === null && category.check === "self"), "Gib das Jahr ein, das auf der Karte steht.");
    game.round.song = {
      title: String(song.title ?? "").trim().slice(0, 200),
      artist: String(song.artist ?? "").trim().slice(0, 200),
      year,
    };
  }
  for (const p of Object.values(game.players)) {
    if (p.answer === null) p.correct = false;
    else if (category.check === "year") p.correct = category.test(p.answer, game.round.song.year);
    else if (drawn && category.known) p.correct = category.known(p.answer, game.round.song);
  }
  game.phase = "reveal";
}

export function judge(game, id, correct) {
  const p = game.players[id];
  need(game.phase === "reveal" && p.correct === null, "Gerade gibt es nichts zu bestätigen.");
  p.correct = correct === true;
}

export const freeCells = (game, p) =>
  p.board.flatMap((color, i) => (color === game.round?.color && !p.marks.includes(i) ? [i] : []));

export const canMark = (game, p) =>
  game.phase === "reveal" && p.correct === true && !p.marked && freeCells(game, p).length > 0;

export function mark(game, id, cell) {
  const p = game.players[id];
  need(canMark(game, p), "Du kannst gerade kein Feld markieren.");
  need(freeCells(game, p).includes(cell), "Wähle ein freies Feld in der Farbe dieser Runde.");
  p.marks.push(cell);
  p.marked = true;
  p.cell = cell;
}

// The field of this turn, as long as it can still be taken back after a mistap.
const undoable = (game, p) => (game.phase === "reveal" && p.marked ? p.cell : null);

export function unmark(game, id, cell) {
  const p = game.players[id];
  need(undoable(game, p) === cell && p.marks.includes(cell), "Dieses Feld kannst du nicht mehr zurücknehmen.");
  p.marks = p.marks.filter((i) => i !== cell);
  p.marked = false;
}

export function finishTurn(game) {
  need(game.phase === "reveal", "Löse zuerst den Song auf.");
  for (const p of Object.values(game.players)) {
    if (p.correct) {
      p.hits++;
      p.streak++;
      p.best = Math.max(p.best, p.streak);
    } else p.streak = 0;
    const lines = fullLines(p.marks).length;
    if (lines > p.lines) game.bingos.push({ name: p.name, total: lines });
    p.lines = lines;
  }
  game.bingos.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  game.phase = "idle";
}

export function end(game) {
  need(game.phase === "idle", "Schließ zuerst die laufende Runde ab.");
  game.phase = "ended";
}

export function ranking(game) {
  const players = Object.values(game.players);
  const list = players.map(({ name, lines, hits, best, marks }) => ({ name, lines, hits, best, marks: marks.length }));
  let order = ["lines", "hits", "best"];
  if (game.mode === "points") {
    order = ["points"];
    // Everyone who shares the longest run gets the bonus. A single right answer is no run.
    const longest = Math.max(2, ...players.map((p) => p.best));
    for (const p of list) p.points = p.lines * POINTS.line + p.hits * POINTS.hit + (p.best === longest ? POINTS.longest : 0);
  }
  const compare = (a, b) => order.reduce((d, key) => d || b[key] - a[key], 0);
  list.sort((a, b) => compare(a, b) || a.name.localeCompare(b.name));
  list.forEach((p, i) => { p.place = i && !compare(list[i - 1], p) ? list[i - 1].place : i + 1; });
  return list;
}

// What one device may see. The solution never leaves the server before it should.
// "online" holds the ids of connected players, if known.
export function view(game, role, id, now = Date.now(), online = null) {
  const all = Object.values(game.players);
  const { round, phase } = game;
  const isHost = role === "host";
  const out = {
    role, phase, turn: game.turn, categories: game.categories, mode: game.mode ?? "classic", source: game.source ?? "cards",
    players: all.length, bingos: phase === "idle" || phase === "ended" ? game.bingos : [],
  };
  if (phase === "idle" && game.skipped) out.skipped = true;
  if (round) {
    out.round = { color: round.color, category: round.category };
    if (phase === "open" && round.endsAt) out.round.msLeft = Math.max(0, round.endsAt - now);
    if (phase === "reveal" || phase === "idle" || (isHost && phase === "locked" && !round.drawn)) out.round.song = round.song;
    if (phase === "open" && CATEGORIES[round.category].input === "country") out.round.countries = round.countries;
    // The master's device plays the song. The clip's address says nothing about it.
    if (isHost && round.drawn) Object.assign(out.round, { drawn: true, clip: phase === "idle" || phase === "ended" ? undefined : round.clip });
  }
  if (role !== "player") {
    out.code = game.code;
    out.answered = all.filter((p) => p.answer !== null).length;
    out.correct = all.filter((p) => p.correct).length;
    const waiting = all.filter((p) => phase === "reveal" && (p.correct === null || canMark(game, p)));
    out.waiting = waiting.length;
    if (isHost) out.waitingFor = waiting.map((p) => ({ name: p.name, away: online !== null && !online.has(p.id) }));
    if (phase === "lobby") out.names = all.map((p) => p.name);
    if (phase === "lobby" && isHost) out.idleMinutes = game.idleMinutes;
  }
  const p = game.players[id];
  if (p) {
    out.me = {
      name: p.name, board: p.board, marks: p.marks, answer: p.answer, correct: p.correct, marked: p.marked,
      canMark: canMark(game, p), undo: undoable(game, p), full: fullLines(p.marks), hits: p.hits, streak: p.streak, best: p.best,
    };
  }
  if (phase === "ended") out.ranking = ranking(game);
  return out;
}
