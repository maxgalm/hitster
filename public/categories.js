// Shared by the server (checking answers) and the browser (showing inputs).
// check: "year" = verified against the card's year, "self" = player judges.
const within = (n) => (answer, year) => Math.abs(Number(answer) - year) <= n;

export const COLORS = ["blue", "green", "yellow", "red"];

// The master picks after how long without a sign of life a player drops out.
export const IDLE_MINUTES = [5, 10, 15];

export const CATEGORIES = {
  artist: { label: "Artist", ask: "Who performs this song?", input: "text", check: "self" },
  title: { label: "Song title", ask: "What is this song called?", input: "text", check: "self" },
  decade: { label: "Decade", ask: "Which decade is it from?", input: "decade", check: "year", test: (a, y) => Number(a) === Math.floor(y / 10) * 10 },
  year: { label: "Exact year", ask: "Which exact year was it released?", input: "year", check: "year", test: within(0) },
  year2: { label: "Year ± 2", ask: "Which year was it released? Two years either way counts.", input: "year", check: "year", test: within(2) },
  year3: { label: "Year ± 3", ask: "Which year was it released? Three years either way counts.", input: "year", check: "year", test: within(3) },
  year4: { label: "Year ± 4", ask: "Which year was it released? Four years either way counts.", input: "year", check: "year", test: within(4) },
  before2000: { label: "Before 2000?", ask: "Was it released before 2000?", input: "choice", options: ["Before 2000", "2000 or later"], check: "year", test: (a, y) => (a === "Before 2000") === y < 2000 },
  group: { label: "Solo or group", ask: "Is it a solo artist or a group? Duets count as groups.", input: "choice", options: ["Solo artist", "Group"], check: "self" },
};

export const FIRST_YEAR = 1900;

export function decades(now = new Date().getFullYear()) {
  const list = [];
  for (let d = Math.floor(now / 10) * 10; d >= FIRST_YEAR; d -= 10) list.push(d);
  return list;
}

// Returns the cleaned answer, or null when it is not acceptable.
export function cleanAnswer(category, raw, now = new Date().getFullYear()) {
  const text = String(raw ?? "").trim();
  const { input, options } = CATEGORIES[category];
  if (input === "text") return text.slice(0, 120) || null;
  if (input === "choice") return options.includes(text) ? text : null;
  if (!/^\d{4}$/.test(text)) return null;
  const n = Number(text);
  if (input === "decade") return decades(now).includes(n) ? text : null;
  return n >= FIRST_YEAR && n <= now ? text : null;
}
