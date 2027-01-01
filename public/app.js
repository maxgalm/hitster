import { CATEGORIES, COLORS, FIRST_YEAR, IDLE_MINUTES, decades } from "/categories.js";
import qrcode from "/qrcode.mjs";

const role = { "/host": "host", "/screen": "screen" }[location.pathname] ?? "player";
// In the cloud anyone can start a game. The laptop's own server removes this mark from the page.
const cloud = "cloud" in document.body.dataset;
const app = document.getElementById("app");
const SHAPES = { blue: "●", green: "▲", yellow: "■", red: "◆" };
const COLOR_NAMES = { blue: "Blue", green: "Green", yellow: "Yellow", red: "Pink" };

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
if (role === "player" && linkCode && store.get("code") && store.get("code") !== linkCode) store.set("playerId", null); // invited to another game
// The game this page belongs to. The laptop has only one and ignores it.
let gameCode = role === "host" ? store.get("hostCode") : role === "screen" ? linkCode : store.get("code");
let joining = null; // name and code sent as soon as the connection is there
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
let ws = null, retry = 0, retryTimer, lastHeard = 0;
function connect() {
  clearTimeout(retryTimer);
  lastHeard = Date.now();
  const mine = ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?code=${encodeURIComponent(gameCode ?? "")}`);
  ws.onopen = () => {
    if (mine !== ws) return mine.close();
    retry = 0;
    document.getElementById("offline").hidden = true;
    if (role === "host") send("host", { key: store.get("hostKey") });
    else if (role === "screen") send("screen", { code: gameCode });
    else if (joining) send("join", joining);
    else if (store.get("playerId")) send("resume", { id: store.get("playerId") });
  };
  ws.onmessage = ({ data }) => {
    if (mine !== ws) return;
    lastHeard = Date.now();
    if (data === "pong") return;
    const m = JSON.parse(data);
    if (m.t === "error" || m.t === "notice") return toast(m.message);
    if (m.t === "ranking") return showLeaderboard(m.ranking);
    if (m.t === "joined") {
      store.set("playerId", m.id);
      store.set("code", joining.code);
      joining = null;
      return;
    }
    if (m.t === "gone") {
      leave();
      if (m.message) toast(m.message);
      return;
    }
    if (m.t === "state") receive(m.state);
  };
  ws.onclose = () => {
    if (mine !== ws) return; // already replaced
    document.getElementById("offline").hidden = false;
    // Spread out reconnects, so 150 phones don't all return in the same instant.
    retryTimer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++) * (0.5 + Math.random() / 2));
  };
}
// Back to the first page: this game doesn't know us, or no longer exists.
function leave() {
  const old = ws;
  ws = state = joining = null;
  clearTimeout(retryTimer);
  old?.close();
  document.getElementById("offline").hidden = true;
  sheet.close();
  question.close("");
  if (role === "player") store.set("playerId", null);
  entry();
}
const send = (t, more = {}) => {
  if (ws?.readyState !== WebSocket.OPEN) return toast("Not connected. Try again in a moment.");
  ws.send(JSON.stringify({ t, ...more }));
};
// A phone that slept or changed Wi-Fi can hold a dead connection that still counts as open.
// The server answers every "ping", so silence means it is gone.
function checkConnection(limit) {
  if (!ws || document.hidden || Date.now() - lastHeard < limit) return;
  const old = ws;
  connect();
  old.close();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !ws) return;
  if (ws.readyState === WebSocket.CLOSED) connect();
  else checkConnection(25_000);
});
setInterval(() => checkConnection(45_000), 5000);
setInterval(() => { if (ws?.readyState === WebSocket.OPEN) ws.send("ping"); }, 20_000);

function receive(next) {
  const newStep = !state || state.turn !== next.turn || state.phase !== next.phase;
  // A new song or solution needs the player's attention; otherwise an open leaderboard is refreshed.
  const closeSheet = sheet.open && newStep && next.phase !== "idle";
  const newRanking = sheet.open && !closeSheet && sheet.dataset.view === "ranking" && (newStep || state.players !== next.players);
  if (closeSheet) sheet.close();
  if (newRanking) send("ranking");
  if (newStep) { drafts = {}; changing = false; }
  state = next;
  if (sheet.open && sheet.dataset.view === "menu") showMenu();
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

// ---------- menu and leaderboard, on a sheet from below ----------
const sheet = document.getElementById("sheet");
sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); }); // beside the sheet
function showSheet(view, title, html) {
  sheet.dataset.view = view;
  sheet.setAttribute("aria-label", title);
  sheet.innerHTML = `<div><div class="row"><h2>${title}</h2><button class="small" data-do="closeSheet">Done</button></div>${html}</div>`;
  if (!sheet.open) sheet.showModal();
}
function showLeaderboard(ranking) {
  if (state) showSheet("ranking", "Leaderboard", rankTable(ranking, role === "host"));
}
// What can be done besides playing the current turn. The red entry comes last.
function showMenu() {
  const { phase, turn } = state;
  const running = phase !== "lobby" && phase !== "ended";
  const host = role === "host";
  const items = [
    running && `<button data-do="leaderboard">${host ? "Leaderboard and players" : "Leaderboard"}</button>`,
    host && running && turn > 0 && `<button data-do="end" ${phase === "idle" ? "" : "disabled"}>${phase === "idle" ? "End game" : "End game (after this turn)"}</button>`,
    host && phase !== "ended" && `<button data-do="reset">Start over with a new game</button>`,
    // The laptop's master has nowhere else to go: that game belongs to the laptop.
    (!host || cloud) && `<button class="leave" data-do="leave">${host ? "Close game and leave" : "Leave game"}</button>`,
  ];
  showSheet("menu", "Menu", items.filter(Boolean).join(""));
}
const MENU_BUTTON = `<header class="top"><button class="menu" data-do="menu" aria-label="Menu" aria-haspopup="dialog"><svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/></svg></button></header>`;
const rankTable = (ranking, remove) => `<table><thead><tr><th></th><th>Player</th><th>Bingos</th><th>Correct</th><th>In a row</th>${remove ? "<th></th>" : ""}</tr></thead><tbody>
  ${ranking.map((p) => {
    const mine = p.name === state.me?.name;
    return `<tr class="${mine ? "mine" : ""}"><td>${p.place}</td><td>${esc(p.name)}</td><td>${p.lines}</td><td>${p.hits}</td><td>${p.best}</td>${remove ? `<td>${mine ? "" : `<button class="small" data-do="kick" data-name="${esc(p.name)}" aria-label="Remove ${esc(p.name)}">✕</button>`}</td>` : ""}</tr>`;
  }).join("")}</tbody></table>`;

// ---------- questions before something is lost ----------
const question = document.getElementById("question");
question.addEventListener("click", (e) => { if (e.target === question) question.close(""); }); // beside the box
function ask(title, text, yes, then) {
  document.getElementById("questionTitle").textContent = title;
  document.getElementById("questionText").textContent = text;
  question.querySelector(".main").textContent = yes;
  question.returnValue = ""; // Escape keeps the last answer otherwise
  question.onclose = () => { if (question.returnValue === "yes") then(); };
  question.showModal();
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
  const [first, ...rest] = [s?.title, s?.artist, s?.year].filter(Boolean);
  if (!first) return "";
  return `<div class="panel"><h2>${esc(first)}</h2>${rest.length ? `<p>${esc(rest.join(", "))}</p>` : ""}</div>`;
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

// Players who haven't judged their answer or marked their field yet. The master may go on anyway.
function waitingPanel() {
  const list = state.waitingFor;
  if (!list.length) return `<div class="panel"><h2>Everyone is done</h2><button class="main" data-do="finish">Finish turn</button></div>`;
  const here = list.filter((p) => !p.away);
  const names = [...here, ...list.filter((p) => p.away)];
  return `<div class="panel ${here.length ? "wait" : ""}"><h2>${here.length ? `Wait: ${plural(here.length, "player")} still choosing` : "Everyone connected is done"}</h2>
    <ul class="names">${names.slice(0, 12).map((p) => `<li>${esc(p.name)}${p.away ? " (not connected)" : ""}</li>`).join("")}${names.length > 12 ? `<li>and ${names.length - 12} more</li>` : ""}</ul>
    ${here.length ? "<p>If you finish now, they can't mark a field for this turn.</p>" : ""}
    <button class="${here.length ? "" : "main"}" data-do="finish">${here.length ? "Finish turn anyway" : "Finish turn"}</button></div>`;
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
    <div class="panel">${rankTable(state.ranking)}</div>`;
}

const joinUrl = () => `${state.url}/#code=${state.code}`;
function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return `<div class="qr">${q.createSvgTag({ scalable: true, margin: 12, cellSize: 4 })}</div>`;
}

// ---------- updating the page ----------
// Updates arrive while people type or have a dropdown open. Replacing such a field closes the
// keyboard or the dropdown, so within one step only the parts that differ are changed.
let shown = null;
function show(html, step) {
  if (step !== shown) app.innerHTML = html;
  else {
    const next = document.createElement("template");
    next.innerHTML = html;
    patch(app, next.content);
  }
  shown = step;
}
const chosen = (el) => (el.matches("select") ? (el.querySelector("option[selected]") ?? el.options[0])?.value : el.getAttribute("value"));
function patch(old, next) {
  const before = [...old.childNodes];
  const after = [...next.childNodes];
  before.slice(after.length).forEach((n) => n.remove());
  after.forEach((b, i) => {
    const a = before[i];
    if (!a) return old.append(b);
    if (a.isEqualNode(b)) return;
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || a.id !== b.id || a.dataset?.do !== b.dataset?.do) return a.replaceWith(b);
    if (a.nodeType !== Node.ELEMENT_NODE) { a.nodeValue = b.nodeValue; return; }
    const value = a.matches("input, select") && chosen(a) !== chosen(b) ? chosen(b) ?? "" : null;
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
    for (const { name, value: v } of [...b.attributes]) if (a.getAttribute(name) !== v) a.setAttribute(name, v);
    patch(a, b);
    if (value !== null && a.value !== value) a.value = value;
  });
}

// ---------- screens ----------
function entry() {
  show(entryScreen(), "entry");
}
function entryScreen() {
  if (role === "host" && cloud) {
    return `<h1>Beatgrid</h1><div class="panel"><h2>Host a game</h2><p>You need Hitster cards and the Hitster app to play the songs. Your guests only need their phones.</p>
      <button class="main" data-do="create">Start a game</button></div><a class="button" href="/">Join a game instead</a>`;
  }
  if (role === "host") {
    return `<h1>Beatgrid</h1><div class="panel"><h2>Open the master link</h2><p>Scan the code shown in the laptop's terminal window to run the game from this phone.</p></div>`;
  }
  if (role === "screen") {
    return `<h1>Beatgrid</h1><div class="panel"><h2>Open the big screen link</h2><p>Use the full link from the master's screen. It includes the game code.</p></div>`;
  }
  return `<h1>Beatgrid</h1><form class="panel" data-do="join">
      ${field("code", "Game code", `class="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required title="The six-digit code"`)}
      ${field("name", "Your name", `maxlength="20" required`)}
      <button class="main">Join game</button></form>${cloud ? `<a class="button" href="/host">Host a game</a>` : ""}`;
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
  const music = state.deck ? `<a class="button" href="${esc(deckUrl("controls"))}">Music controls</a>` : "";
  if (phase === "lobby") {
    if (!me) return `<h1>Host a game</h1><form class="panel" data-do="name">${field("name", "Your name", `maxlength="20" required`)}<button class="main">Continue</button></form>`;
    return `<h1>Invite players</h1>
      <div class="panel"><p>Game code</p><p class="joincode">${state.code}</p>${qr(joinUrl())}<p class="url">${esc(state.url)}</p></div>
      <div class="panel"><h2>Categories</h2>${COLORS.map((c) => `<div class="catrow ${c}"><span>${SHAPES[c]}</span><select data-do="category" data-color="${c}" aria-label="${COLOR_NAMES[c]}">
        ${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${state.categories[c] === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></div>`).join("")}</div>
      <div class="panel"><h2>${plural(state.players, "player")}</h2><ul class="names">${state.names.map((n) => (n === me.name ? `<li>${esc(n)}</li>` : `<li><button data-do="kick" data-name="${esc(n)}" aria-label="Remove ${esc(n)}">${esc(n)} ✕</button></li>`)).join("")}</ul>
        <label>Inactive players drop out after<select data-do="idle">${IDLE_MINUTES.map((n) => `<option value="${n}" ${n === state.idleMinutes ? "selected" : ""}>${n} minutes</option>`).join("")}</select></label>
        <p class="quiet">Inactive means Beatgrid is closed or the phone is locked. Long breaks don't count.</p></div>
      <button class="main" data-do="begin">Start game</button>
      <p class="quiet url">Big screen: ${esc(state.url)}/screen#code=${state.code}</p>`;
  }
  if (phase === "idle") return `<h1>${state.turn ? `Turn ${state.turn} is over` : "First song"}</h1>${bingoPanel()}
      <div class="panel"><h2>Next category</h2><div class="picker">${COLORS.map((c) => `<button class="${c}" data-do="color" data-color="${c}" aria-pressed="${c === color}">${SHAPES[c]} ${CATEGORIES[state.categories[c]].label}</button>`).join("")}</div>
        <button data-do="random">Pick at random</button>
        <label>Time to answer<select data-do="seconds">${[0, 20, 30, 45, 60, 90].map((s) => `<option value="${s}" ${String(s) === seconds ? "selected" : ""}>${s ? `${s} seconds` : "No limit"}</option>`).join("")}</select></label>
        ${state.deck ? `<button class="main" data-do="scan" ${color ? "" : "disabled"}>Scan a card</button>
        <button data-do="noscan" ${color ? "" : "disabled"}>Start without scanning</button>`
    : `<p>Start the turn here, then scan a card with the Hitster app to play the song.</p>
        <button class="main" data-do="noscan" ${color ? "" : "disabled"}>Start turn</button>`}</div>
      <p class="quiet">Code ${state.code}, ${state.online} of ${state.players} connected</p>
      ${board()}${music}`;
  if (phase === "open") return `<h1>Song is playing</h1>${tag()}
      <div class="panel"><h2>${state.answered} of ${state.players} answered</h2><button class="main" data-do="lock">Close answers</button>${music}</div>${answerForm()}${board()}`;
  if (phase === "locked") return `<h1>Check the card</h1>${tag()}<form class="panel" data-do="reveal">
      <p>${state.round.song ? "Correct anything that differs from the printed card." : state.deck ? "This card isn't in the list. Enter what the card says." : "Enter what the card says. Everyone sees it after the reveal."}</p>
      ${field("title", "Song title", needed("title"))}${field("artist", "Artist", needed("artist"))}
      ${field("year", "Year", `inputmode="numeric" pattern="[0-9]{4}" maxlength="4" ${CATEGORIES[state.round.category].check === "year" ? "required" : ""}`)}
      <button class="main">Reveal to everyone</button></form>`;
  if (phase === "reveal") return `${tag()}${songPanel()}
      ${waitingPanel()}${resultPanel()}${board()}`;
  return `<h1>Final results</h1>${finalPanel()}<button class="main" data-do="reset">New game</button>`;
}

function tvScreen() {
  const { phase } = state;
  if (phase === "ended") return `<h1>Final results</h1>${finalPanel()}`;
  const invite = `<div>${qr(joinUrl())}<p>Game code</p><p class="joincode">${state.code}</p><p class="url">${esc(state.url)}</p></div>`;
  let left;
  if (phase === "lobby") left = `<h1>Join the game</h1><p>${cloud ? "Scan the code to join." : "Connect to this Wi-Fi, then scan the code."}</p><h2>${plural(state.players, "player")}</h2><ul class="names">${state.names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
  else if (phase === "open") left = `<h1>Listen and take a guess</h1>${tag()}<h2>${state.answered} of ${state.players} answered</h2>`;
  else if (phase === "locked") left = `<h1>Answers are closed</h1>${tag()}`;
  else if (phase === "reveal") left = `${tag()}${songPanel()}<h2>${state.correct} correct</h2>`;
  else left = `<h1>${state.bingos.length ? "We have a bingo" : "Next song coming up"}</h1>${bingoPanel()}${songPanel()}`;
  return `<div class="split"><div>${left}</div>${invite}</div>`;
}

function render() {
  let html = { host: hostScreen, screen: tvScreen, player: playerScreen }[role]();
  // The laptop's master has no menu before entering a name: there is nothing in it yet.
  if (role === "player" || (role === "host" && (state.me || cloud))) html = MENU_BUTTON + html;
  show(html, `${state.turn} ${state.phase}`);
}

// ---------- input ----------
const deckUrl = (mode) => `${state.deck}#${new URLSearchParams({ mode, return: `${location.origin}/host` })}`;
// Players compare their own answer with these, so the one being asked for must be filled in.
const needed = (name) => (state.round.category === name || (name === "artist" && state.round.category === "group") ? "required" : "");
const pickColor = (c) => { color = c; store.set("color", c); render(); };

const clicks = {
  mark: (d) => send("mark", { cell: Number(d.cell) }),
  change: () => { changing = true; drafts.answer = state.me.answer; render(); },
  choose: (d) => { changing = false; send("answer", { value: d.value }); },
  judge: (d) => send("judge", { correct: d.value === "yes" }),
  color: (d) => pickColor(d.color),
  random: () => pickColor(COLORS[Math.floor(Math.random() * 4)]),
  scan: () => { location.href = deckUrl("scan"); },
  create: async () => {
    const res = await fetch("/api/games", { method: "POST" }).catch(() => null);
    const made = await res?.json().catch(() => null);
    if (!res?.ok) return toast(made?.message ?? "That didn't work. Check your connection and try again.");
    gameCode = made.code;
    store.set("hostCode", made.code);
    store.set("hostKey", made.hostKey);
    connect();
  },
  noscan: () => send("start", { color, seconds: Number(seconds) }),
  begin: () => send("begin"),
  menu: () => showMenu(),
  leaderboard: () => send("ranking"),
  closeSheet: () => sheet.close(),
  kick: ({ name }) => ask(`Remove ${name}?`, "Their board is deleted.", "Remove", () => send("kick", { name })),
  leave: () => {
    sheet.close();
    if (role === "host") ask("Close this game?", "It ends for everyone and can't be reopened.", "Close game", () => send("close"));
    else if (state.phase === "ended") send("leave");
    else ask("Leave the game?", "Your board is deleted.", "Leave", () => send("leave"));
  },
  lock: () => send("lock"),
  finish: () => send("finish"),
  end: () => { sheet.close(); ask("End the game?", "Everyone sees the final results.", "End game", () => send("end")); },
  reset: () => { sheet.close(); ask("Start a new game?", "The current game is deleted and everyone needs to join again.", "Start over", () => send("reset")); },
};
const submits = {
  join: (v) => {
    joining = { code: v.code, name: v.name };
    // Already connected to this game: an earlier try failed, for example because the name was taken.
    if (ws?.readyState === WebSocket.OPEN && gameCode === v.code) return send("join", joining);
    gameCode = v.code;
    const old = ws;
    connect();
    old?.close();
  },
  name: (v) => send("name", { name: v.name }),
  answer: (v) => { changing = false; send("answer", { value: v.answer }); },
  reveal: (v) => send("reveal", { song: v }),
};
document.addEventListener("click", (e) => {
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
  if (action === "idle") send("idle", { minutes: Number(e.target.value) });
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
const known = { host: !cloud || (store.get("hostKey") && gameCode), screen: linkCode, player: store.get("playerId") && (!cloud || gameCode) }[role];
if (known) connect();
else entry();
