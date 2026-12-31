import { CATEGORIES, COLORS, FIRST_YEAR, decades } from "/categories.js";
import qrcode from "/qrcode.mjs";

const role = { "/host": "host", "/screen": "screen" }[location.pathname] ?? "player";
const app = document.getElementById("app");
const SHAPES = { blue: "●", green: "▲", yellow: "■", red: "◆" };
const COLOR_NAMES = { blue: "Blue", green: "Green", yellow: "Yellow", red: "Red" };

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// Links carry their details after the "#", so they never reach server logs.
// "?code=" is accepted too, in case someone types it.
const hash = new URLSearchParams(location.hash.slice(1));
const linkCode = hash.get("code") ?? new URLSearchParams(location.search).get("code") ?? "";
if (hash.get("key")) store.set("hostKey", hash.get("key"));
let scannedCard = role === "host" ? hash.get("card") : null;
if (location.hash && role !== "screen") history.replaceState(null, "", location.pathname);

// Opening another link to this page while it is already open only changes the "#" part.
window.addEventListener("hashchange", () => { if (location.hash) location.reload(); });

let state = null;
let deadline = null;
let drafts = { code: linkCode };          // what is typed but not sent yet
let changing = false;                      // player reopened an already sent answer
let color = store.get("color");            // master's choice for the next turn
let seconds = store.get("seconds") ?? "0";

// ---------- connection ----------
let ws, retry = 0, retryTimer;
function connect() {
  clearTimeout(retryTimer);
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0;
    document.getElementById("offline").hidden = true;
    if (role === "host") send("host", { key: store.get("hostKey") });
    else if (role === "screen") linkCode ? send("screen", { code: linkCode }) : entry();
    else if (store.get("playerId")) send("resume", { id: store.get("playerId") });
    else entry();
  };
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.t === "error") return toast(m.message);
    if (m.t === "joined") return store.set("playerId", m.id);
    if (m.t === "gone") {
      state = null;
      if (role === "player") store.set("playerId", null);
      return entry();
    }
    if (m.t === "state") receive(m.state);
  };
  ws.onclose = () => {
    document.getElementById("offline").hidden = false;
    // Spread out reconnects, so 150 phones don't all return in the same instant.
    retryTimer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++) * (0.5 + Math.random() / 2));
  };
}
const send = (t, more = {}) => {
  if (ws.readyState !== WebSocket.OPEN) return toast("Not connected. Try again in a moment.");
  ws.send(JSON.stringify({ t, ...more }));
};
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && ws.readyState === WebSocket.CLOSED) connect();
});

function receive(next) {
  const newStep = !state || state.turn !== next.turn || state.phase !== next.phase;
  if (newStep) { drafts = {}; changing = false; }
  state = next;
  deadline = next.round?.msLeft != null ? Date.now() + next.round.msLeft : null;
  if (role === "host" && newStep && next.phase === "locked") {
    const s = next.round.song ?? {};
    drafts = { title: s.title ?? "", artist: s.artist ?? "", year: s.year ?? "" };
  }
  const card = scannedCard;
  scannedCard = null; // a card counts only for the turn it was scanned in
  if (card && next.phase === "idle") send("start", { color, card, seconds: Number(seconds) });
  render();
  if (newStep) window.scrollTo(0, 0);
}

let toastTimer;
function toast(text) {
  const box = document.getElementById("toast");
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4500);
}

// ---------- building blocks ----------
const field = (id, label, more = "") =>
  `<label>${label}<input id="${id}" name="${id}" value="${esc(drafts[id])}" autocomplete="off" ${more}></label>`;

function tag() {
  const { color: c, category } = state.round;
  return `<div class="tag ${c}"><span>${SHAPES[c]} ${CATEGORIES[category].label}</span>${deadline ? `<span class="clock" id="clock">${clockText()}</span>` : ""}</div>`;
}
const clockText = () => `${Math.max(0, Math.ceil((deadline - Date.now()) / 1000))} s`;
setInterval(() => {
  const clock = document.getElementById("clock");
  if (clock && deadline) clock.textContent = clockText();
}, 250);

function board() {
  const { me, round } = state;
  const inLine = new Set(me.full.flat());
  const pads = me.board.map((c, i) => {
    const on = me.marks.includes(i);
    const free = me.canMark && !on && c === round.color;
    const cls = ["pad", c, on && "on", inLine.has(i) && "line", free && "free"].filter(Boolean).join(" ");
    const where = `row ${Math.floor(i / 5) + 1}, column ${(i % 5) + 1}`;
    return `<button class="${cls}" data-do="mark" data-cell="${i}" ${free ? "" : "disabled"} aria-label="${COLOR_NAMES[c]}, ${where}${on ? ", marked" : ""}">${on ? "✕" : SHAPES[c]}</button>`;
  }).join("");
  return `<div class="board ${me.canMark ? "picking" : ""}">${pads}</div>`;
}

const legend = () => `<ul class="names">${COLORS.map((c) => `<li>${SHAPES[c]} ${COLOR_NAMES[c]}: ${CATEGORIES[state.categories[c]].label}</li>`).join("")}</ul>`;

function songPanel() {
  const s = state.round?.song;
  if (!s || !(s.title || s.artist || s.year)) return "";
  return `<div class="panel"><h2>${esc(s.title || "Unknown title")}</h2><p>${esc([s.artist, s.year].filter(Boolean).join(", "))}</p></div>`;
}

function bingoPanel() {
  if (!state.bingos.length) return "";
  return `<div class="panel bingo" role="status"><h2>Bingo!</h2><ul>${state.bingos.map((b) => `<li><strong>${esc(b.name)}</strong>${b.total > 1 ? `, now ${b.total} bingos` : ""}</li>`).join("")}</ul></div>`;
}

function answerForm() {
  const { me, round } = state;
  const cat = CATEGORIES[round.category];
  if (me.answer !== null && !changing) {
    return `<div class="panel"><p>Your answer</p><h2>${esc(me.answer)}${cat.input === "decade" ? "s" : ""}</h2><button data-do="change">Change answer</button></div>`;
  }
  let input;
  if (cat.input === "choice") {
    return `<div class="panel"><h2>${cat.ask}</h2><div class="pair">${cat.options.map((o) => `<button class="main" data-do="choose" data-value="${o}">${o}</button>`).join("")}</div></div>`;
  }
  if (cat.input === "decade") {
    input = `<label>Decade<select id="answer" name="answer" required><option value="">Choose a decade</option>${decades().map((d) => `<option value="${d}" ${String(drafts.answer) === String(d) ? "selected" : ""}>${d}s</option>`).join("")}</select></label>`;
  } else if (cat.input === "year") {
    input = field("answer", `Year, ${FIRST_YEAR} to ${new Date().getFullYear()}`, `inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required title="Four digits, for example 1985"`);
  } else input = field("answer", "Your answer", `maxlength="120" required`);
  return `<form class="panel" data-do="answer"><h2>${cat.ask}</h2>${input}<button class="main">Send answer</button></form>`;
}

function resultPanel() {
  const { me, round } = state;
  if (me.answer === null) return `<div class="panel"><h2>No answer this time</h2></div>`;
  const said = `<p>You answered: <strong>${esc(me.answer)}${CATEGORIES[round.category].input === "decade" ? "s" : ""}</strong></p>`;
  if (me.correct === null) {
    return `<div class="panel"><h2>Were you right?</h2>${said}<div class="pair"><button class="main" data-do="judge" data-value="yes">Yes, correct</button><button data-do="judge" data-value="no">No</button></div></div>`;
  }
  if (!me.correct) return `<div class="panel bad"><h2>Not this time</h2>${said}</div>`;
  const next = me.canMark ? `Now mark a ${COLOR_NAMES[round.color].toLowerCase()} field on your board.`
    : me.marked ? "Your field is marked." : "All your fields in this color are already marked.";
  return `<div class="panel good" role="status"><h2>Correct!</h2>${said}<p>${next}</p></div>`;
}

function finalPanel() {
  const mine = state.me && state.ranking.find((p) => p.name === state.me.name);
  const top = (key) => {
    const best = Math.max(0, ...state.ranking.map((p) => p[key]));
    const who = state.ranking.filter((p) => p[key] === best).map((p) => esc(p.name));
    return best ? `${who.slice(0, 3).join(", ")}${who.length > 3 ? ` and ${who.length - 3} more` : ""}: ${best}` : "nobody";
  };
  return `
    ${mine ? `<div class="panel"><h2>You finished in place ${mine.place} of ${state.ranking.length}</h2>
      <p>${plural(mine.lines, "bingo")}, ${plural(mine.hits, "correct guess", "correct guesses")}${mine.best > 1 ? ` (${mine.best} in a row)` : ""}, ${plural(mine.marks, "field")} marked</p></div>` : ""}
    <div class="panel"><p>Most correct guesses: <strong>${top("hits")}</strong></p><p>Longest streak: <strong>${top("best")}</strong></p></div>
    <div class="panel"><table><thead><tr><th></th><th>Player</th><th>Bingos</th><th>Correct</th><th>In a row</th></tr></thead><tbody>
      ${state.ranking.map((p) => `<tr class="${p === mine ? "mine" : ""}"><td>${p.place}</td><td>${esc(p.name)}</td><td>${p.lines}</td><td>${p.hits}</td><td>${p.best}</td></tr>`).join("")}
    </tbody></table></div>`;
}

const joinUrl = () => `${state.url}/#code=${state.code}`;
function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return `<div class="qr">${q.createSvgTag({ scalable: true, margin: 12, cellSize: 4 })}</div>`;
}

// ---------- screens ----------
function entry() {
  if (role === "host") {
    app.innerHTML = `<h1>Beatgrid</h1><div class="panel"><h2>Open the master link</h2><p>Scan the code shown in the laptop's terminal window to run the game from this phone.</p></div>`;
  } else if (role === "screen") {
    app.innerHTML = `<h1>Beatgrid</h1><div class="panel"><h2>Open the big screen link</h2><p>Use the full link from the master's screen. It includes the game code.</p></div>`;
  } else {
    app.innerHTML = `<h1>Beatgrid</h1><form class="panel" data-do="join">
      ${field("code", "Game code", `class="code" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required title="The four-digit code"`)}
      ${field("name", "Your name", `maxlength="20" required`)}
      <button class="main">Join game</button></form>`;
  }
}

function playerScreen() {
  const { phase, me } = state;
  if (phase === "lobby") return `<h1>You're in, ${esc(me.name)}</h1><p>The game starts soon. This is your board.</p>${board()}${legend()}`;
  if (phase === "open") return `<h1>Next song is playing. Listen and take a guess.</h1>${tag()}${answerForm()}${board()}`;
  if (phase === "locked") return `<h1>Answers are closed</h1>${tag()}<p>The solution is coming up.</p>${me.answer !== null ? `<p>You answered: <strong>${esc(me.answer)}</strong></p>` : ""}${board()}`;
  if (phase === "reveal") return `${tag()}${songPanel()}${resultPanel()}${board()}`;
  if (phase === "ended") return `<h1>Final results</h1>${finalPanel()}${board()}`;
  return `<h1>${state.turn ? `Turn ${state.turn} is over` : "Get ready"}</h1>${bingoPanel()}<p>Waiting for the next song.</p>${board()}
    <p class="quiet">${plural(me.hits, "correct guess", "correct guesses")}${me.streak > 1 ? `, ${me.streak} in a row` : ""}</p>${legend()}`;
}

function hostScreen() {
  const { phase, me } = state;
  const music = `<a class="button" href="${esc(deckUrl("controls"))}">Music controls</a>`;
  if (phase === "lobby") {
    if (!me) return `<h1>Host a game</h1><form class="panel" data-do="name">${field("name", "Your name", `maxlength="20" required`)}<button class="main">Continue</button></form>`;
    return `<h1>Invite players</h1>
      <div class="panel"><p>Game code</p><p class="joincode">${state.code}</p>${qr(joinUrl())}<p class="url">${esc(state.url)}</p></div>
      <div class="panel"><h2>Categories</h2>${COLORS.map((c) => `<div class="catrow ${c}"><span>${SHAPES[c]}</span><select data-do="category" data-color="${c}" aria-label="${COLOR_NAMES[c]}">
        ${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${state.categories[c] === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></div>`).join("")}</div>
      <div class="panel"><h2>${plural(state.players, "player")}</h2><ul class="names">${state.names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>
      <button class="main" data-do="begin">Start game</button>
      <p class="quiet url">Big screen: ${esc(state.url)}/screen#code=${state.code}</p>`;
  }
  if (phase === "idle") return `<h1>${state.turn ? `Turn ${state.turn} is over` : "First song"}</h1>${bingoPanel()}
      <div class="panel"><h2>Next category</h2><div class="picker">${COLORS.map((c) => `<button class="${c}" data-do="color" data-color="${c}" aria-pressed="${c === color}">${SHAPES[c]} ${CATEGORIES[state.categories[c]].label}</button>`).join("")}</div>
        <button data-do="random">Pick at random</button>
        <label>Time to answer<select data-do="seconds">${[0, 20, 30, 45, 60, 90].map((s) => `<option value="${s}" ${String(s) === seconds ? "selected" : ""}>${s ? `${s} seconds` : "No limit"}</option>`).join("")}</select></label>
        <button class="main" data-do="scan" ${color ? "" : "disabled"}>Scan a card</button>
        <button data-do="noscan" ${color ? "" : "disabled"}>Start without scanning</button></div>
      <p class="quiet">Code ${state.code}, ${state.online} of ${state.players} connected</p>
      ${board()}${music}${state.turn ? `<button data-do="end">End game</button>` : ""}`;
  if (phase === "open") return `<h1>Song is playing</h1>${tag()}
      <div class="panel"><h2>${state.answered} of ${state.players} answered</h2><button class="main" data-do="lock">Close answers</button>${music}</div>${answerForm()}${board()}`;
  if (phase === "locked") return `<h1>Check the card</h1>${tag()}<form class="panel" data-do="reveal">
      <p>${state.round.song ? "Correct anything that differs from the printed card." : "This card isn't in the list. Enter what the card says."}</p>
      ${field("title", "Song title")}${field("artist", "Artist")}
      ${field("year", "Year", `inputmode="numeric" pattern="[0-9]{4}" maxlength="4" ${CATEGORIES[state.round.category].check === "year" ? "required" : ""}`)}
      <button class="main">Reveal to everyone</button></form>`;
  if (phase === "reveal") return `${tag()}${songPanel()}
      <div class="panel"><h2>${state.waiting ? `${plural(state.waiting, "player")} still choosing` : "Everyone is done"}</h2><button class="main" data-do="finish">Finish turn</button></div>${resultPanel()}${board()}`;
  return `<h1>Final results</h1>${finalPanel()}<button class="main" data-do="reset">New game</button>`;
}

function tvScreen() {
  const { phase } = state;
  if (phase === "ended") return `<h1>Final results</h1>${finalPanel()}`;
  const invite = `<div>${qr(joinUrl())}<p>Game code</p><p class="joincode">${state.code}</p><p class="url">${esc(state.url)}</p></div>`;
  let left;
  if (phase === "lobby") left = `<h1>Join the game</h1><p>Connect to this Wi-Fi, then scan the code.</p><h2>${plural(state.players, "player")}</h2><ul class="names">${state.names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
  else if (phase === "open") left = `<h1>Listen and take a guess</h1>${tag()}<h2>${state.answered} of ${state.players} answered</h2>`;
  else if (phase === "locked") left = `<h1>Answers are closed</h1>${tag()}`;
  else if (phase === "reveal") left = `${tag()}${songPanel()}<h2>${state.correct} correct</h2>`;
  else left = `<h1>${state.bingos.length ? "We have a bingo" : "Next song coming up"}</h1>${bingoPanel()}${songPanel()}`;
  return `<div class="split"><div>${left}</div>${invite}</div>`;
}

function render() {
  const active = document.activeElement?.id;
  const caret = document.activeElement?.selectionStart;
  app.innerHTML = { host: hostScreen, screen: tvScreen, player: playerScreen }[role]();
  // Always available, so a game that got stuck or was opened by someone else can be replaced.
  if (role === "host" && state.me && state.phase !== "ended") {
    app.insertAdjacentHTML("beforeend", `<button data-do="reset">Start over with a new game</button>`);
  }
  const again = active && document.getElementById(active);
  if (again && again.matches("input, select")) {
    again.focus({ preventScroll: true });
    if (caret != null) again.setSelectionRange(caret, caret);
  }
}

// ---------- input ----------
const deckUrl = (mode) => `${state.deck}#${new URLSearchParams({ mode, return: `${location.origin}/host` })}`;
const pickColor = (c) => { color = c; store.set("color", c); render(); };

const clicks = {
  mark: (d) => send("mark", { cell: Number(d.cell) }),
  change: () => { changing = true; drafts.answer = state.me.answer; render(); },
  choose: (d) => { changing = false; send("answer", { value: d.value }); },
  judge: (d) => send("judge", { correct: d.value === "yes" }),
  color: (d) => pickColor(d.color),
  random: () => pickColor(COLORS[Math.floor(Math.random() * 4)]),
  scan: () => { location.href = deckUrl("scan"); },
  noscan: () => send("start", { color, seconds: Number(seconds) }),
  begin: () => send("begin"),
  lock: () => send("lock"),
  finish: () => { if (!state.waiting || confirm(`${plural(state.waiting, "player")} still choosing. Finish the turn anyway?`)) send("finish"); },
  end: () => { if (confirm("End the game and show the final results?")) send("end"); },
  reset: () => { if (confirm("Start a new game? The current game is deleted and everyone needs to join again.")) send("reset"); },
};
const submits = {
  join: (v) => send("join", { code: v.code, name: v.name }),
  name: (v) => send("name", { name: v.name }),
  answer: (v) => { changing = false; send("answer", { value: v.answer }); },
  reveal: (v) => send("reveal", { song: v }),
};
app.addEventListener("click", (e) => {
  const el = e.target.closest("button[data-do]");
  if (el) clicks[el.dataset.do]?.(el.dataset);
});
app.addEventListener("submit", (e) => {
  e.preventDefault();
  submits[e.target.dataset.do]?.(Object.fromEntries(new FormData(e.target)));
});
app.addEventListener("input", (e) => { if (e.target.id) drafts[e.target.id] = e.target.value; });
app.addEventListener("change", (e) => {
  const { do: action, color: c } = e.target.dataset;
  if (action === "seconds") { seconds = e.target.value; store.set("seconds", seconds); }
  if (action === "category") {
    // Choosing a category that another color already has swaps the two.
    const next = { ...state.categories };
    const other = COLORS.find((x) => next[x] === e.target.value);
    if (other) next[other] = next[c];
    next[c] = e.target.value;
    send("categories", { categories: next });
  }
});

document.body.classList.toggle("tv", role === "screen");
connect();
