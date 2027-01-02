import { CATEGORIES, COLORS, FIRST_YEAR, IDLE_MINUTES, askable, decades } from "/categories.js";
import qrcode from "/qrcode.mjs";
import { animate, replay, restart } from "/animations.js";

const role = { "/host": "host", "/screen": "screen" }[location.pathname] ?? "player";
// In the cloud anyone can start a game. The laptop's own server removes this mark from the page.
const cloud = "cloud" in document.body.dataset;
const app = document.getElementById("app");
const SHAPES = { blue: "●", green: "▲", yellow: "■", red: "◆" };
const COLOR_NAMES = { blue: "Blau", green: "Grün", yellow: "Gelb", red: "Pink" };

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, one, many = one) => `${n} ${n === 1 ? one : many}`;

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
let finalTab = "ranking";                   // after the game: "ranking" or the own "board"
let stopMusic = false;                     // master skipped a turn while Spotify plays it
const MODE_NAMES = { classic: "Klassisch", points: "Punkte" };
const MODE_RULES = {
  classic: "Bingos zählen vor richtigen Antworten, danach die längste Serie.",
  points: "Bingo 3 Punkte, richtige Antwort 1 Punkt, längste Serie (ab 2 in Folge) 3 Punkte.",
};
const SOURCE_NAMES = { app: "Aus der App", cards: "Hitster-Karten" };
const SOURCE_RULES = {
  app: "Beatgrid wählt die Songs aus und spielt von jedem 30 Sekunden auf diesem Gerät. Die Auflösung kommt von selbst, du kannst also mitraten.",
  cards: "Du scannst Karten mit der Hitster-App und gibst nach jeder Runde ein, was auf der Karte steht.",
};
let color = store.get("color");            // master's choice for the next turn
let seconds = store.get("seconds") ?? "60";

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
    if (m.t === "error") wantsMusic = false;
    if (m.t === "error" || m.t === "notice") return toast(m.message);
    if (m.t === "ranking") { ranking = m.ranking; if (sheet.open) showMenu(); return; }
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
  choice.close();
  document.getElementById("skipped").close();
  document.getElementById("finale").close();
  question.close("");
  playClip(null);
  if (role === "player") store.set("playerId", null);
  entry();
}
const send = (t, more = {}) => {
  if (ws?.readyState !== WebSocket.OPEN) return toast("Keine Verbindung. Versuch es gleich noch einmal.");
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
  else checkConnection(35_000);
});
setInterval(() => checkConnection(45_000), 5000);
setInterval(() => { if (ws?.readyState === WebSocket.OPEN) ws.send("ping"); }, 30_000);

function receive(next) {
  const newStep = !state || state.turn !== next.turn || state.phase !== next.phase;
  // A new song or solution needs the player's attention; otherwise an open leaderboard is refreshed.
  const closeSheet = sheet.open && newStep && next.phase !== "idle";
  const newRanking = sheet.open && !closeSheet && (newStep || state.players !== next.players);
  if (closeSheet) sheet.close();
  if (newStep) choice.close();
  // Fills the screen, so nobody keeps guessing at a dropped song. The next one closes it.
  const skipped = document.getElementById("skipped");
  if (role !== "player" || !next.skipped) skipped.close();
  else if (newStep && !skipped.open) {
    sheet.close();
    question.close("");
    const playing = app.querySelector('canvas[data-anim="play"]')?.getBoundingClientRect(); // still the old screen
    open(skipped);
    replay(skipped.querySelector("canvas"), playing);
  }
  if (newRanking) send("ranking");
  // The end of the game fills the screen once. The first three places get a cup and fireworks.
  const finale = document.getElementById("finale");
  if (next.phase !== "ended" || role === "screen") finale.close();
  else if (newStep && !finale.open) {
    sheet.close();
    question.close("");
    showFinale(finale, next);
  }
  if (newStep) { drafts = {}; changing = false; finalTab = "ranking"; }
  state = next;
  if (sheet.open) showMenu();
  deadline = next.round?.msLeft != null ? Date.now() + next.round.msLeft : null;
  if (role === "host" && newStep && next.phase === "locked") {
    const s = next.round.song ?? {};
    drafts = { title: s.title ?? "", artist: s.artist ?? "", year: s.year ?? "" };
  }
  if (stopMusic && next.phase === "idle") {
    stopMusic = false;
    location.href = deckUrl("stop"); // the scanner page pauses Spotify and comes back
    return;
  }
  if (newStep && next.phase === "open") renewed = false;
  playClip(next.round?.clip ?? null);
  const card = scannedCard;
  scannedCard = null; // a card counts only for the turn it was scanned in
  if (card && next.phase === "idle") send("start", { color, card, seconds: Number(seconds) });
  render();
  if (newStep) window.scrollTo(0, 0);
}

// ---------- songs from the database: the master's device plays them ----------
const player = new Audio();
let clip = null;          // the address being played
let wantsMusic = false;   // started on this device, so it may play; another tab of the master stays quiet
let renewed = false;      // a new address was already asked for in this turn
// Phones only let a page play what a tap has started, but the song comes a moment after it.
// A tap that plays a tenth of a second of silence unlocks the player for the songs that follow.
const SILENCE = "data:audio/wav;base64," + btoa("RIFF\x44\x03\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\x20\x03\0\0" + "\x80".repeat(800));
function unlockMusic() {
  wantsMusic = true;
  if (clip) return;
  player.src = SILENCE;
  player.play().catch(() => {});
}
function playClip(next) {
  if (next === clip) return;
  clip = next;
  if (!clip) { wantsMusic = false; return player.pause(); }
  player.src = clip;
  if (wantsMusic) startMusic();
}
function startMusic() {
  // What the lock screen shows must not give the song away.
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: "Welcher Song ist das?", artist: "Beatgrid" });
  player.play().catch((error) => { if (error.name === "NotAllowedError") toast("Tippe auf „Abspielen“, um den Song zu starten."); });
}
for (const event of ["play", "pause", "ended"]) player.addEventListener(event, () => { if (state && clip) render(); });
player.addEventListener("timeupdate", () => {
  const bar = document.getElementById("clipbar");
  if (bar && clip) bar.value = player.currentTime;
});
player.addEventListener("error", () => {
  if (!clip) return;
  if (renewed) return toast("Der Song lässt sich nicht abspielen. Überspring die Runde.");
  renewed = true;
  send("clip");
});
function musicPanel() {
  if (!state.round?.clip) return "";
  const length = Number.isFinite(player.duration) ? player.duration : 30;
  return `<div class="panel music"><progress id="clipbar" max="${length}" value="${player.currentTime}" aria-label="Fortschritt des Songs"></progress>
    <div class="pair"><button data-do="play">${player.paused ? "Abspielen" : "Pause"}</button><button data-do="replay">Von vorn</button></div></div>`;
}

let toastTimer;
function toast(text) {
  const box = document.getElementById("toast");
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4500);
}

// ---------- menu with the leaderboard, on a sheet from below ----------
const sheet = document.getElementById("sheet");
sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); }); // beside the sheet
// First what can be done besides playing the turn, each on its own page. The red entry comes last.
let ranking = [];
let menuPage = "menu"; // or "ranking", "invite", or "players", where the master removes them
const picked = new Set(); // names ticked there
const isRunning = () => state.phase !== "lobby" && state.phase !== "ended";
function showMenu() {
  const { phase, turn } = state;
  const running = isRunning();
  const host = role === "host";
  if (menuPage === "ranking") return drawSheet(rankingPage());
  if (menuPage === "players") return drawSheet(playersPage());
  if (menuPage === "invite") return drawSheet(invitePage());
  const items = [
    running && `<button data-do="ranking">Rangliste</button>`,
    phase !== "ended" && `<button data-do="invite">Spieler einladen</button>`,
    host && phase !== "ended" && `<button data-do="players">Spieler entfernen</button>`,
    host && running && turn > 0 && `<button data-do="end" ${phase === "idle" ? "" : "disabled"}>${phase === "idle" ? "Spiel beenden" : "Spiel beenden (nach dieser Runde)"}</button>`,
    host && phase !== "ended" && `<button data-do="reset">Neu anfangen</button>`,
    // The laptop's master has nowhere else to go: that game belongs to the laptop.
    (!host || cloud) && `<button class="leave" data-do="leave">${host ? "Spiel schließen und verlassen" : "Spiel verlassen"}</button>`,
  ];
  drawSheet(`<div><h2>Menü</h2><div class="actions list">${items.filter(Boolean).join("")}</div></div>`);
}
// A page behind a menu entry, with the way back.
const subpage = (title, body, more = "") =>
  `<div ${more}><div class="row"><h2>${title}</h2><button class="small" data-do="back">Zurück</button></div>${body}</div>`;
const rankingPage = () => subpage("Rangliste", `<div class="scroll">${rankTable(ranking)}</div>`, `class="tall"`);
// For latecomers. A player isn't sent the code, but joined with it.
function invitePage() {
  const code = state.code ?? gameCode;
  const url = state.url ?? location.origin;
  return subpage("Spieler einladen", `<p>Spielcode</p><p class="joincode">${esc(code)}</p>${qr(`${url}/#code=${code}`)}<p class="url">${esc(url)}</p>`, `class="invite"`);
}
function playersPage() {
  const others = ranking.map((p) => p.name).filter((n) => n !== state.me?.name).sort((a, b) => a.localeCompare(b));
  picked.forEach((n) => { if (!others.includes(n)) picked.delete(n); });
  const rows = others.map((n) => `<li><label><input type="checkbox" value="${esc(n)}" ${picked.has(n) ? "checked" : ""}><span>${esc(n)}</span></label>
    <button class="small leave" data-do="kick" data-name="${esc(n)}" aria-label="${esc(n)} entfernen">Entfernen</button></li>`).join("");
  return subpage("Spieler entfernen", `<div class="scroll">${rows ? `<ul class="pick">${rows}</ul>` : `<p class="quiet">Es gibt niemanden zu entfernen.</p>`}</div>
    <div class="actions"><button class="main" data-do="kickPicked" ${picked.size ? "" : "disabled"}>Ausgewählte entfernen${picked.size ? ` (${picked.size})` : ""}</button></div>`, `class="tall"`);
}
function drawSheet(html) {
  const next = document.createElement("template");
  next.innerHTML = html;
  patch(sheet, next.content); // keeps the place in a long list
  // A row can move up into another's place, and the ticks have to follow the names.
  sheet.querySelectorAll("input[type=checkbox]").forEach((box) => { box.checked = picked.has(box.value); });
  if (!sheet.open) open(sheet);
}
sheet.addEventListener("change", (e) => {
  if (e.target.type !== "checkbox") return;
  if (e.target.checked) picked.add(e.target.value);
  else picked.delete(e.target.value);
  showMenu();
});
// Long lists go in parts, because the server takes only short messages.
const removePlayers = (names) => { for (let i = 0; i < names.length; i += 40) send("kick", { names: names.slice(i, i + 40) }); };
const MENU_BUTTON = `<header class="top"><button class="menu" data-do="menu" aria-label="Menü" aria-haspopup="dialog"><svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/></svg></button></header>`;
function rankTable(ranking) {
  const points = state.mode === "points";
  return `<table><thead><tr><th></th><th>Spieler</th>${points ? "<th>Punkte</th>" : ""}<th>Bingos</th><th>Richtig</th><th>Serie</th></tr></thead><tbody>
  ${ranking.map((p) => {
    const mine = p.name === state.me?.name;
    return `<tr class="${mine ? "mine" : ""}"><td>${p.place}</td><td>${esc(p.name)}</td>${points ? `<td>${p.points}</td>` : ""}<td>${p.lines}</td><td>${p.hits}</td><td>${p.best}</td></tr>`;
  }).join("")}</tbody></table>${points ? `<p class="quiet">${MODE_RULES.points}</p>` : ""}`;
}

function showFinale(finale, game) {
  const mine = game.me && game.ranking.find((p) => p.name === game.me.name);
  const won = mine && mine.place <= 3 && mine.hits > 0; // nobody celebrates a game without a right answer
  finale.querySelector('[data-anim="trophy"]').hidden = finale.querySelector(".confetti").hidden = !won;
  finale.querySelector(".podium").dataset.place = won ? mine.place : 0;
  if (won) finale.querySelectorAll('[data-anim="trophy"], [data-anim="confetti"]').forEach((c) => { c.dataset.place = mine.place; });
  document.getElementById("finaleTitle").textContent = won ? ["Du hast gewonnen!", "Platz 2, stark!", "Platz 3, aufs Treppchen!"][mine.place - 1] : "Das Spiel ist vorbei!";
  document.getElementById("finaleText").textContent = won ? `Das Spiel ist vorbei. Glückwunsch, ${mine.name}!`
    : mine ? `Du bist auf Platz ${mine.place} von ${game.ranking.length}. Danke fürs Mitspielen!` : "Danke fürs Mitspielen!";
  open(finale);
  restart(finale);
}

// ---------- questions before something is lost ----------
const question = document.getElementById("question");
question.addEventListener("click", (e) => { if (e.target === question) question.close(""); }); // beside the box
function ask(title, text, yes, then) {
  document.getElementById("questionTitle").textContent = title;
  document.getElementById("questionText").textContent = text;
  question.querySelector(".main").textContent = yes;
  question.returnValue = ""; // Escape keeps the last answer otherwise
  question.onclose = () => { if (question.returnValue === "yes") then(); };
  open(question);
}

// ---------- dropdowns, in the look of the app instead of the browser's own ----------
const choice = document.getElementById("choice");
const ANSWER_TIMES = [0, 20, 30, 45, 60, 90];
const timeLabel = (s) => (Number(s) ? `${s} Sekunden` : "Ohne Limit");
const LISTS = {
  decade: () => ({
    title: "Jahrzehnt",
    options: decades().map((d) => [String(d), `${d}er`]),
    current: String(drafts.answer),
    pick: (d) => { drafts.answer = d; render(); },
  }),
  country: () => ({
    title: "Herkunftsland",
    options: state.round.countries.map((name) => [name, name]),
    current: drafts.answer,
    pick: (name) => { drafts.answer = name; render(); },
  }),
  category: ({ color: c }) => ({
    title: `Kategorie für ${COLOR_NAMES[c]}`,
    options: Object.entries(CATEGORIES).filter(([k]) => askable(k, state.source)).map(([k, v]) => [k, v.label]),
    current: state.categories[c],
    pick: (key) => {
      // Choosing a category that another color already has swaps the two.
      const next = { ...state.categories };
      const other = COLORS.find((x) => next[x] === key);
      if (other) next[other] = next[c];
      next[c] = key;
      send("categories", { categories: next });
    },
  }),
  idle: () => ({
    title: "Inaktive Spieler scheiden aus nach",
    options: IDLE_MINUTES.map((n) => [n, `${n} Minuten`]),
    current: state.idleMinutes,
    pick: (minutes) => send("idle", { minutes }),
  }),
  seconds: () => ({
    title: "Zeit zum Antworten",
    options: ANSWER_TIMES.map((s) => [String(s), timeLabel(s)]),
    current: seconds,
    pick: (s) => { seconds = s; store.set("seconds", s); render(); },
  }),
};
let choosing = null;
// Opens right under its field, or above it if there is more room there.
function openChoice(list, field) {
  choosing = list;
  choice.setAttribute("aria-label", list.title);
  choice.innerHTML = `<div class="options">${list.options.map(([value, label], i) =>
    `<button data-option="${i}" aria-pressed="${value === list.current}">${esc(label)}</button>`).join("")}</div>`;
  const at = field.getBoundingClientRect();
  Object.assign(choice.style, { left: `${at.left}px`, width: `${at.width}px`, top: "0px", maxHeight: "none" });
  open(choice);
  const below = innerHeight - at.bottom - 12, above = at.top - 12;
  const down = below >= Math.min(choice.scrollHeight, 240) || below >= above;
  const height = Math.min(choice.scrollHeight, down ? below : above);
  Object.assign(choice.style, { maxHeight: `${height}px`, top: `${down ? at.bottom + 4 : at.top - height - 4}px` });
  choice.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
}
// It would no longer sit at its field.
addEventListener("scroll", () => choice.close());
addEventListener("resize", () => choice.close());
choice.addEventListener("click", (e) => {
  const option = e.target.closest("[data-option]");
  if (option) choosing.pick(choosing.options[option.dataset.option][0]);
  if (option || e.target === choice) choice.close(); // an option, or beside the list
});
const select = (list, text, name, more = "") =>
  `<button type="button" class="select" data-do="pick" data-list="${list}" ${more} aria-haspopup="dialog" aria-label="${esc(name)}: ${esc(text)}">${esc(text)}</button>`;

// The dialog itself takes the focus, so that no button in it starts with a ring around it.
function open(dialog) {
  dialog.showModal();
  dialog.focus({ preventScroll: true }); // it is still below the screen, sliding in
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
    const undo = me.undo === i; // tapped this turn: a second tap takes it back
    const cls = ["pad", c, on && "on", inLine.has(i) && "line", free && "free"].filter(Boolean).join(" ");
    const where = `Reihe ${Math.floor(i / 5) + 1}, Spalte ${(i % 5) + 1}`;
    return `<button class="${cls}" data-do="${undo ? "unmark" : "mark"}" data-cell="${i}" ${free || undo ? "" : "disabled"} aria-label="${COLOR_NAMES[c]}, ${where}${on ? ", markiert" : ""}${undo ? ", zurücknehmen" : ""}">${on ? "✕" : SHAPES[c]}</button>`;
  }).join("");
  return `<div class="board ${me.canMark ? "picking" : ""}">${pads}</div>`;
}

const legend = () => `<ul class="legend">${COLORS.map((c) => `<li>${SHAPES[c]} ${COLOR_NAMES[c]}: ${CATEGORIES[state.categories[c]].label}</li>`).join("")}</ul>`;

function songPanel() {
  const s = state.round?.song;
  if (!s?.title && !s?.artist && !s?.year) return "";
  // A music card in the color of the category: artist on top, the year large, the title below.
  const line = (cls, value) => `<p class="${cls}">${esc(value || "")}</p>`;
  const card = `<div class="songcard ${state.round.color}">${line("artist", s.artist)}${line("year", s.year)}${line("title", s.title)}</div>`;
  const { category } = state.round;
  const fact = { country: s.countries?.join(" oder "), group: s.type }[category];
  return card + (fact ? `<p class="fact">${CATEGORIES[category].label}: <strong>${esc(fact)}</strong></p>` : "");
}
// Only for songs from the database, and below everything that matters during the turn.
function spotifyLink() {
  const url = state.round?.song?.spotify;
  return url ? `<a class="button" href="${esc(url)}" target="_blank" rel="noopener">In Spotify anhören</a>` : "";
}

function bingoPanel() {
  if (!state.bingos.length) return "";
  return `<div class="panel bingo" role="status"><h2>Bingo!</h2><ul>${state.bingos.map((b) => `<li><strong>${esc(b.name)}</strong>${b.total > 1 ? `, jetzt ${b.total} Bingos` : ""}</li>`).join("")}</ul></div>`;
}

function answerForm() {
  const { me, round } = state;
  const cat = CATEGORIES[round.category];
  if (me.answer !== null && !changing) {
    return `<div class="panel"><p>Deine Antwort</p><h2>${esc(me.answer)}${cat.input === "decade" ? "er" : ""}</h2><button data-do="change">Antwort ändern</button></div>`;
  }
  let input;
  if (cat.input === "choice") {
    return `<div class="panel"><h2>${cat.ask}</h2><div class="pair">${cat.options.map((o) => `<button class="main" data-do="choose" data-value="${o}">${o}</button>`).join("")}</div></div>`;
  }
  if (cat.input === "decade") {
    const chosen = drafts.answer ? `${drafts.answer}er` : "Jahrzehnt wählen";
    return `<form class="panel" data-do="answer"><h2>${cat.ask}</h2>${select("decade", chosen, "Jahrzehnt")}
      <input type="hidden" name="answer" value="${esc(drafts.answer)}"><button class="main" ${drafts.answer ? "" : "disabled"}>Antwort einloggen</button></form>`;
  }
  if (cat.input === "country") {
    return `<form class="panel" data-do="answer"><h2>${cat.ask}</h2>${select("country", drafts.answer || "Land wählen", "Herkunftsland")}
      <input type="hidden" name="answer" value="${esc(drafts.answer)}"><button class="main" ${drafts.answer ? "" : "disabled"}>Antwort einloggen</button></form>`;
  }
  if (cat.input === "year") {
    input = field("answer", `Jahr, ${FIRST_YEAR} bis ${new Date().getFullYear()}`, `inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required title="Vier Ziffern, zum Beispiel 1985"`);
  } else input = field("answer", "Deine Antwort", `maxlength="120" required`);
  return `<form class="panel" data-do="answer"><h2>${cat.ask}</h2>${input}<button class="main">Antwort einloggen</button></form>`;
}

function resultPanel() {
  const { me, round } = state;
  if (me.answer === null) return `<div class="panel"><h2>Diesmal keine Antwort</h2></div>`;
  const said = `<p>Deine Antwort: <strong>${esc(me.answer)}${CATEGORIES[round.category].input === "decade" ? "er" : ""}</strong></p>`;
  if (me.correct === null) {
    return `<div class="panel"><h2>Lagst du richtig?</h2>${said}<div class="pair"><button class="main" data-do="judge" data-value="yes">Ja, richtig</button><button data-do="judge" data-value="no">Nein</button></div></div>`;
  }
  if (!me.correct) return `<div class="panel bad"><h2>Diesmal nicht</h2>${said}</div>`;
  const next = me.canMark ? `Markiere jetzt ein Feld in ${COLOR_NAMES[round.color]}.`
    : me.marked ? "Dein Feld ist markiert. Vertippt? Tippe es noch einmal an." : "Alle deine Felder in dieser Farbe sind schon markiert.";
  return `<div class="panel good" role="status"><h2>Richtig!</h2>${said}<p class="next">${next}</p></div>`;
}

// Players who haven't judged their answer or marked their field yet. The master may go on anyway.
function waitingPanel() {
  const list = state.waitingFor;
  if (!list.length) return `<div class="panel"><h2>Alle sind fertig</h2><button class="main" data-do="finish">Runde abschließen</button></div>`;
  const here = list.filter((p) => !p.away);
  const names = [...here, ...list.filter((p) => p.away)];
  return `<div class="panel ${here.length ? "wait" : ""}"><h2>${here.length ? `Warte: ${here.length} Spieler noch nicht fertig` : "Alle Verbundenen sind fertig"}</h2>
    <ul class="names">${names.slice(0, 12).map((p) => `<li>${esc(p.name)}${p.away ? " (nicht verbunden)" : ""}</li>`).join("")}${names.length > 12 ? `<li>und ${names.length - 12} weitere</li>` : ""}</ul>
    ${here.length ? "<p>Wenn du jetzt abschließt, können sie in dieser Runde kein Feld mehr markieren.</p>" : ""}
    <button class="${here.length ? "" : "main"}" data-do="finish">${here.length ? "Trotzdem abschließen" : "Runde abschließen"}</button></div>`;
}

function finalPanel() {
  const mine = state.me && state.ranking.find((p) => p.name === state.me.name);
  const top = (key) => {
    const best = Math.max(0, ...state.ranking.map((p) => p[key]));
    const who = state.ranking.filter((p) => p[key] === best).map((p) => esc(p.name));
    return best ? `${who.slice(0, 3).join(", ")}${who.length > 3 ? ` und ${who.length - 3} weitere` : ""}: ${best}` : "niemand";
  };
  const standings = `<div class="panel"><p>Meiste richtige Antworten: <strong>${top("hits")}</strong></p><p>Längste Serie: <strong>${top("best")}</strong></p></div>
    <div class="panel">${rankTable(state.ranking)}</div>`;
  // Who played can look at their board again, as it was when the game ended.
  const tab = (name, label) => `<button role="tab" data-do="tab" data-tab="${name}" aria-selected="${finalTab === name}">${label}</button>`;
  return `
    ${mine ? `<div class="panel"><h2>Du bist auf Platz ${mine.place} von ${state.ranking.length}</h2>
      <p>${state.mode === "points" ? `${plural(mine.points, "Punkt", "Punkte")}: ` : ""}${plural(mine.lines, "Bingo", "Bingos")}, ${plural(mine.hits, "richtige Antwort", "richtige Antworten")}${mine.best > 1 ? ` (${mine.best} in Folge)` : ""}, ${plural(mine.marks, "Feld", "Felder")} markiert</p></div>` : ""}
    ${mine ? `<div class="tabs" role="tablist">${tab("ranking", "Rangliste")}${tab("board", "Mein Board")}</div>` : ""}
    ${mine && finalTab === "board" ? board() : standings}`;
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
    const value = a.matches("input") && a.getAttribute("value") !== b.getAttribute("value") ? b.getAttribute("value") ?? "" : null;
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
    return `<h1>Beatgrid</h1><div class="panel"><h2>Spiel leiten</h2><p>Die Songs spielt Beatgrid auf deinem Gerät ab, oder du nimmst Hitster-Karten und die Hitster-App. Deine Gäste brauchen nur ihr Handy.</p>
      <button class="main" data-do="create">Neues Spiel erstellen</button></div><a class="button" href="/">Lieber einem Spiel beitreten</a>`;
  }
  if (role === "host") {
    return `<h1>Beatgrid</h1><div class="panel"><h2>Link für die Spielleitung öffnen</h2><p>Scanne den Code im Terminalfenster des Laptops, um das Spiel von diesem Handy aus zu leiten.</p></div>`;
  }
  if (role === "screen") {
    return `<h1>Beatgrid</h1><div class="panel"><h2>Link für den großen Bildschirm öffnen</h2><p>Nimm den vollständigen Link vom Bildschirm der Spielleitung. Er enthält den Spielcode.</p></div>`;
  }
  return `<h1>Beatgrid</h1><form class="panel" data-do="join">
      ${field("code", "Spielcode", `class="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required title="Der sechsstellige Code"`)}
      ${field("name", "Dein Name", `maxlength="20" required`)}
      <button class="main">Beitreten</button></form>${cloud ? `<a class="button" href="/host">Spiel erstellen</a>` : ""}`;
}

function playerScreen() {
  const { phase, me } = state;
  if (phase === "lobby") return `<h1>Du bist dabei, ${esc(me.name)}!</h1>
    <div class="panel waiting" role="status"><canvas class="disco" data-anim="disco" width="440" height="440" aria-hidden="true"></canvas><h2>Bitte warte noch kurz</h2>
      <p>Noch treten Spieler bei. Sobald alle da sind, eröffnet die Spielleitung das Spiel.</p></div>
    <p class="quiet">Das ist dein Board:</p>${board()}${legend()}`;
  if (phase === "open") return `<h1>Der nächste Song läuft. Hör zu und rate mit.</h1>${tag()}<canvas class="record" data-anim="play" width="880" height="680" aria-hidden="true"></canvas>${answerForm()}`;
  if (phase === "locked") return `<h1>Keine Antworten mehr</h1>${tag()}<p>Gleich kommt die Auflösung.</p>${me.answer !== null ? `<p>Deine Antwort: <strong>${esc(me.answer)}</strong></p>` : ""}${board()}`;
  if (phase === "reveal") return `${tag()}${songPanel()}${resultPanel()}${board()}${legend()}${spotifyLink()}`;
  if (phase === "ended") return `<h1>Endergebnis</h1>${finalPanel()}`;
  return `<h1>${state.turn ? `Runde ${state.turn} ist vorbei` : "Macht euch bereit!"}</h1>${bingoPanel()}<p>Warte auf den nächsten Song…</p>${board()}
    <p class="quiet">${plural(me.hits, "richtige Antwort", "richtige Antworten")}${me.streak > 1 ? `, ${me.streak} in Folge` : ""}</p>${legend()}`;
}

const SKIP_BUTTON = `<button class="plain" data-do="skip">Runde überspringen</button>`;
function hostScreen() {
  const { phase, me } = state;
  const music = state.deck ? `<a class="button" href="${esc(deckUrl("controls"))}">Musiksteuerung</a>` : "";
  if (phase === "lobby") {
    if (!me) return `<h1>Spiel leiten</h1><form class="panel" data-do="name">${field("name", "Dein Name", `maxlength="20" required`)}<button class="main">Weiter</button></form>`;
    return `<h1>Spieler einladen</h1>
      <div class="panel"><p>Spielcode</p><p class="joincode">${state.code}</p>${qr(joinUrl())}<p class="url">${esc(state.url)}</p></div>
      ${state.songs ? `<div class="panel"><h2>Musik</h2><div class="tabs">${Object.entries(SOURCE_NAMES).map(([k, label]) => `<button data-do="source" data-source="${k}" aria-pressed="${state.source === k}">${label}</button>`).join("")}</div>
        <p class="quiet">${SOURCE_RULES[state.source]}</p></div>` : ""}
      <div class="panel"><h2>Kategorien</h2>${COLORS.map((c) => `<div class="catrow ${c}"><span>${SHAPES[c]}</span>${select("category", CATEGORIES[state.categories[c]].label, COLOR_NAMES[c], `data-color="${c}"`)}</div>`).join("")}</div>
      <div class="panel"><h2>Spielmodus</h2><div class="tabs">${Object.entries(MODE_NAMES).map(([k, label]) => `<button data-do="mode" data-mode="${k}" aria-pressed="${state.mode === k}">${label}</button>`).join("")}</div>
        <p class="quiet">${MODE_RULES[state.mode]}</p></div>
      <div class="panel"><h2>${state.players} Spieler</h2><ul class="names">${state.names.map((n) => (n === me.name ? `<li>${esc(n)}</li>` : `<li><button data-do="kick" data-name="${esc(n)}" aria-label="${esc(n)} entfernen">${esc(n)} ✕</button></li>`)).join("")}</ul>
        <div class="field"><span>Inaktive Spieler scheiden aus nach</span>${select("idle", `${state.idleMinutes} Minuten`, "Inaktive Spieler scheiden aus nach")}</div>
        <p class="quiet">Inaktiv heißt: Beatgrid ist geschlossen oder das Handy gesperrt. Lange Pausen zählen nicht.</p></div>
      <button class="main" data-do="begin">Spiel starten</button>
      <p class="quiet url">Großer Bildschirm: ${esc(state.url)}/screen#code=${state.code}</p>`;
  }
  if (phase === "idle") return `<h1>${state.turn ? `Runde ${state.turn} ist vorbei` : "Erster Song"}</h1>${bingoPanel()}
      <div class="panel"><h2>Nächste Kategorie</h2><div class="picker">${COLORS.map((c) => `<button class="${c}" data-do="color" data-color="${c}" aria-pressed="${c === color}">${SHAPES[c]} ${CATEGORIES[state.categories[c]].label}</button>`).join("")}</div>
        <button class="plain" data-do="random">Zufällig wählen</button>
        <div class="field"><span>Zeit zum Antworten</span>${select("seconds", timeLabel(seconds), "Zeit zum Antworten")}</div>
        ${state.deck ? `<button class="main" data-do="scan" ${color ? "" : "disabled"}>Karte scannen</button>
        <button data-do="noscan" ${color ? "" : "disabled"}>Ohne Scannen starten</button>`
    : state.source === "app" ? `<button class="main" data-do="noscan" ${color ? "" : "disabled"}>Runde starten</button>`
    : `<p>Starte hier die Runde und scanne dann eine Karte mit der Hitster-App, um den Song abzuspielen.</p>
        <button class="main" data-do="noscan" ${color ? "" : "disabled"}>Runde starten</button>`}</div>
      <p class="quiet">Code ${state.code}, ${state.online} von ${state.players} verbunden</p>
      ${music}`;
  if (phase === "open") return `<h1>Der Song läuft</h1>${tag()}${musicPanel()}
      <div class="panel"><h2>${state.answered} von ${state.players} haben geantwortet</h2><button class="main" data-do="lock">Antworten schließen</button>${music}${SKIP_BUTTON}</div>${answerForm()}`;
  if (phase === "locked" && state.round.drawn) return `<h1>Keine Antworten mehr</h1>${tag()}${musicPanel()}
      <div class="panel"><button class="main" data-do="solve">Für alle auflösen</button>${SKIP_BUTTON}</div>${me.answer !== null ? `<p>Deine Antwort: <strong>${esc(me.answer)}</strong></p>` : ""}`;
  if (phase === "locked") return `<h1>Prüf die Karte</h1>${tag()}<form class="panel" data-do="reveal">
      <p>${state.round.song ? "Korrigiere, was von der gedruckten Karte abweicht." : state.deck ? "Diese Karte ist nicht in der Liste. Gib ein, was auf der Karte steht." : "Gib ein, was auf der Karte steht. Nach der Auflösung sehen es alle."}</p>
      ${field("title", "Songtitel", needed("title"))}${field("artist", "Interpret", needed("artist"))}
      ${field("year", "Jahr", `inputmode="numeric" pattern="[0-9]{4}" maxlength="4" ${CATEGORIES[state.round.category].check === "year" ? "required" : ""}`)}
      <button class="main">Für alle auflösen</button></form>${SKIP_BUTTON}`;
  if (phase === "reveal") return `${tag()}${songPanel()}
      ${waitingPanel()}${resultPanel()}${board()}${legend()}${musicPanel()}${spotifyLink()}`;
  return `<h1>Endergebnis</h1>${finalPanel()}<button class="main" data-do="reset">Neues Spiel</button>`;
}

function tvScreen() {
  const { phase } = state;
  if (phase === "ended") return `<h1>Endergebnis</h1>${finalPanel()}`;
  const invite = `<div>${qr(joinUrl())}<p>Spielcode</p><p class="joincode">${state.code}</p><p class="url">${esc(state.url)}</p></div>`;
  let left;
  if (phase === "lobby") left = `<h1>Spiel mit</h1><p>${cloud ? "Scanne den Code, um mitzuspielen." : "Verbinde dich mit diesem WLAN und scanne den Code."}</p><h2>${state.players} Spieler</h2><ul class="names">${state.names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
  else if (phase === "open") left = `<h1>Hör zu und rate mit</h1>${tag()}<h2>${state.answered} von ${state.players} haben geantwortet</h2>`;
  else if (phase === "locked") left = `<h1>Keine Antworten mehr</h1>${tag()}`;
  else if (phase === "reveal") left = `${tag()}${songPanel()}<h2>${state.correct} richtig</h2>`;
  else left = `<h1>${state.skipped ? "Runde übersprungen" : state.bingos.length ? "Wir haben ein Bingo" : "Gleich kommt der nächste Song"}</h1>${bingoPanel()}${songPanel()}`;
  return `<div class="split"><div>${left}</div>${invite}</div>`;
}

function render() {
  let html = { host: hostScreen, screen: tvScreen, player: playerScreen }[role]();
  // The laptop's master has no menu before entering a name: there is nothing in it yet.
  if (role === "player" || (role === "host" && (state.me || cloud))) html = MENU_BUTTON + html;
  show(html, `${state.turn} ${state.phase}`);
  animate();
}

// ---------- input ----------
const deckUrl = (mode) => `${state.deck}#${new URLSearchParams({ mode, return: `${location.origin}/host` })}`;
// Players compare their own answer with these, so the one being asked for must be filled in.
const needed = (name) => (state.round.category === name || (name === "artist" && state.round.category === "group") ? "required" : "");
const pickColor = (c) => { color = c; store.set("color", c); render(); };

const clicks = {
  pick: (d, el) => openChoice(LISTS[d.list](d), el),
  mark: (d) => send("mark", { cell: Number(d.cell) }),
  unmark: (d) => send("unmark", { cell: Number(d.cell) }),
  tab: (d) => { finalTab = d.tab; render(); },
  mode: (d) => send("mode", { mode: d.mode }),
  change: () => { changing = true; drafts.answer = state.me.answer; render(); },
  choose: (d) => { changing = false; send("answer", { value: d.value }); },
  judge: (d) => send("judge", { correct: d.value === "yes" }),
  color: (d) => pickColor(d.color),
  random: () => pickColor(COLORS[Math.floor(Math.random() * 4)]),
  scan: () => { location.href = deckUrl("scan"); },
  create: async () => {
    const res = await fetch("/api/games", { method: "POST" }).catch(() => null);
    const made = await res?.json().catch(() => null);
    if (!res?.ok) return toast(made?.message ?? "Das hat nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.");
    gameCode = made.code;
    store.set("hostCode", made.code);
    store.set("hostKey", made.hostKey);
    connect();
  },
  noscan: () => {
    if (state.source === "app") unlockMusic();
    send("start", { color, seconds: Number(seconds) });
  },
  source: (d) => send("source", { source: d.source }),
  play: () => { if (player.paused) { wantsMusic = true; startMusic(); } else player.pause(); },
  replay: () => { player.currentTime = 0; wantsMusic = true; startMusic(); },
  solve: () => send("reveal"),
  begin: () => send("begin"),
  menu: () => {
    ranking = [];
    menuPage = "menu";
    picked.clear();
    showMenu();
  },
  ranking: () => { menuPage = "ranking"; showMenu(); send("ranking"); },
  players: () => { menuPage = "players"; showMenu(); send("ranking"); },
  invite: () => { menuPage = "invite"; showMenu(); },
  back: () => { menuPage = "menu"; picked.clear(); showMenu(); },
  kick: ({ name }) => ask(`${name} entfernen?`, "Das Board wird gelöscht.", "Entfernen", () => removePlayers([name])),
  kickPicked: () => {
    const names = [...picked];
    if (names.length === 1) return clicks.kick({ name: names[0] });
    ask(`${names.length} Spieler entfernen?`, "Ihre Boards werden gelöscht.", "Alle entfernen", () => removePlayers(names));
  },
  leave: () => {
    sheet.close();
    if (role === "host") ask("Spiel schließen?", "Es endet für alle und lässt sich nicht wieder öffnen.", "Schließen", () => send("close"));
    else if (state.phase === "ended") send("leave");
    else ask("Spiel verlassen?", "Dein Board wird gelöscht.", "Verlassen", () => send("leave"));
  },
  lock: () => send("lock"),
  // The Hitster app can't be stopped from here, so in that case the question says so.
  skip: () => ask("Runde überspringen?", `Die Antworten werden nicht gewertet.${state.deck || state.round.drawn ? "" : " Halte den Song in der Hitster-App an."}`, "Überspringen", () => {
    stopMusic = Boolean(state.deck) && ws?.readyState === WebSocket.OPEN;
    send("skip");
  }),
  finish: () => send("finish"),
  end: () => { sheet.close(); ask("Spiel beenden?", "Alle sehen das Endergebnis.", "Beenden", () => send("end")); },
  reset: () => { sheet.close(); ask("Neu anfangen?", "Das aktuelle Spiel wird gelöscht und alle müssen neu beitreten.", "Neu anfangen", () => send("reset")); },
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
  if (el) clicks[el.dataset.do]?.(el.dataset, el);
});
app.addEventListener("submit", (e) => {
  e.preventDefault();
  submits[e.target.dataset.do]?.(Object.fromEntries(new FormData(e.target)));
});
app.addEventListener("input", (e) => { if (e.target.id) drafts[e.target.id] = e.target.value; });

// iPhones show the pressed state of a button only if the page listens for touches.
document.addEventListener("touchstart", () => {}, { passive: true });
document.body.classList.toggle("tv", role === "screen");
const known = { host: !cloud || (store.get("hostKey") && gameCode), screen: linkCode, player: store.get("playerId") && (!cloud || gameCode) }[role];
if (known) connect();
else entry();
