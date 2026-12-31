// Rebuilds docs/cards.json from a local copy of the community card lists:
//   git clone https://github.com/andygruber/songseeker-hitster-playlists lists
//   npm run cards -- lists
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("Usage: npm run cards -- <folder with the CSV files>");

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const sets = {};
for (const file of readdirSync(dir).sort()) {
  const match = file.match(/^hitster-(.+)\.csv$/);
  if (!match) continue;
  const [head, ...rows] = parseCsv(readFileSync(join(dir, file), "utf8").replace(/^\uFEFF/, ""));
  const col = (name) => head.indexOf(name);
  const set = {};
  for (const r of rows) {
    const number = Number(r[col("Card#")]);
    if (!number) continue;
    // [title, artist, year, isrc]
    set[number] = [
      (r[col("Title")] ?? "").trim(),
      (r[col("Artist")] ?? "").trim(),
      Number(r[col("Year")]) || null,
      (r[col("ISRC")] ?? "").trim(),
    ];
  }
  sets[match[1]] = set;
  const all = Object.values(set);
  console.log(match[1], all.length, "cards,", all.filter((c) => !c[2]).length, "without year");
}
writeFileSync("docs/cards.json", JSON.stringify(sets));
