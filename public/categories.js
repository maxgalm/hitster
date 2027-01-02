// Shared by the server (checking answers) and the browser (showing inputs).
// check: "year" = verified against the card's year, "self" = player judges.
// known: for songs from the database the server knows the answer and checks it itself.
// only: "app" = can only be asked about songs from the database.
const within = (n) => (answer, year) => Math.abs(Number(answer) - year) <= n;

export const COLORS = ["blue", "green", "yellow", "red"];

// The master picks after how long without a sign of life a player drops out.
export const IDLE_MINUTES = [5, 10, 15];

export const CATEGORIES = {
  artist: { label: "Interpret", ask: "Wer singt oder spielt diesen Song?", input: "text", check: "self" },
  title: { label: "Songtitel", ask: "Wie heißt dieser Song?", input: "text", check: "self" },
  decade: { label: "Jahrzehnt", ask: "Aus welchem Jahrzehnt ist er?", input: "decade", check: "year", test: (a, y) => Number(a) === Math.floor(y / 10) * 10 },
  year: { label: "Genaues Jahr", ask: "In welchem Jahr genau ist er erschienen?", input: "year", check: "year", test: within(0) },
  year2: { label: "Jahr ± 2", ask: "In welchem Jahr ist er erschienen? Zwei Jahre daneben zählen noch.", input: "year", check: "year", test: within(2) },
  year3: { label: "Jahr ± 3", ask: "In welchem Jahr ist er erschienen? Drei Jahre daneben zählen noch.", input: "year", check: "year", test: within(3) },
  year4: { label: "Jahr ± 4", ask: "In welchem Jahr ist er erschienen? Vier Jahre daneben zählen noch.", input: "year", check: "year", test: within(4) },
  before2000: { label: "Vor 2000?", ask: "Ist er vor 2000 erschienen?", input: "choice", options: ["Vor 2000", "2000 oder später"], check: "year", test: (a, y) => (a === "Vor 2000") === y < 2000 },
  group: { label: "Solo oder Gruppe", ask: "Ist es ein Solokünstler oder eine Gruppe? Duette zählen als Gruppe, Gäste nicht.", input: "choice", options: ["Solo", "Gruppe"], check: "self", known: (a, song) => a === song.type },
  country: { label: "Herkunftsland", ask: "Aus welchem Land kommt der Interpret?", input: "country", check: "self", only: "app", known: (a, song) => song.countries.includes(a) },
};

export const FIRST_YEAR = 1900;

export function decades(now = new Date().getFullYear()) {
  const list = [];
  for (let d = Math.floor(now / 10) * 10; d >= FIRST_YEAR; d -= 10) list.push(d);
  return list;
}

export const askable = (category, source) => !CATEGORIES[category].only || CATEGORIES[category].only === source;

// Returns the cleaned answer, or null when it is not acceptable.
export function cleanAnswer(category, raw, now = new Date().getFullYear(), countries = []) {
  const text = String(raw ?? "").trim();
  const { input, options } = CATEGORIES[category];
  if (input === "text") return text.slice(0, 120) || null;
  if (input === "choice") return options.includes(text) ? text : null;
  if (input === "country") return countries.includes(text) ? text : null;
  if (!/^\d{4}$/.test(text)) return null;
  const n = Number(text);
  if (input === "decade") return decades(now).includes(n) ? text : null;
  return n >= FIRST_YEAR && n <= now ? text : null;
}
