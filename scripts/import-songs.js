// Checks a folder with tracks.csv, artists.csv and track_artists.csv and loads it into the song database.
// Run: npm run songs -- <folder>            into the database on this computer
//      npm run songs -- <folder> --remote   into the one at Cloudflare
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDeezer, conflicts, readSongs, toSql } from "./songs.js";

const fail = (...lines) => { console.error(lines.join("\n")); process.exit(1); };
const [folder, ...options] = process.argv.slice(2);
const at = options.indexOf("--persist-to"); // only used by the tests
const target = options.includes("--remote") ? ["--remote"] : ["--local", ...(at < 0 ? [] : options.slice(at, at + 2))];
if (!folder || folder.startsWith("--")) fail("Which folder? For example: npm run songs -- ~/Desktop/songs");

function d1(...args) {
  const run = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", ...args, ...target], { encoding: "utf8", env: { ...process.env, CI: "1" } });
  if (run.status !== 0) fail("The database refused this:", run.stdout, run.stderr);
  return run.stdout;
}
const query = (command) => JSON.parse(d1("execute", "songs", "--json", "--command", command))[0].results;

const files = {};
for (const name of ["tracks", "artists", "track_artists"]) {
  try { files[name] = readFileSync(join(folder, `${name}.csv`), "utf8"); } catch { fail(`${join(folder, `${name}.csv`)} can't be read.`); }
}
const { songs, problems } = readSongs(files);
if (problems.length) fail("Nothing was imported. Please correct:", ...problems.map((p) => "- " + p));

d1("migrations", "apply", "songs");
const stored = query("SELECT track_id, isrc, songname FROM tracks");
const taken = conflicts(songs.tracks, stored);
if (taken.length) fail("Nothing was imported. These numbers already belong to other songs:", ...taken.map((p) => "- " + p));

console.log(`Checking ${songs.tracks.length} songs at Deezer ...`);
const notes = await checkDeezer(songs.tracks);

const dir = mkdtempSync(join(tmpdir(), "beatgrid-songs-"));
try {
  writeFileSync(join(dir, "songs.sql"), toSql(songs));
  d1("execute", "songs", "--yes", "--file", join(dir, "songs.sql"));
} finally { rmSync(dir, { recursive: true }); }

const listed = new Set(songs.tracks.map((t) => t.track_id));
const others = stored.filter((s) => !listed.has(String(s.track_id))).length;
const [{ n }] = query("SELECT count(*) AS n FROM tracks");
console.log(`Done: ${songs.tracks.length} songs imported, ${n} in the database.`);
if (others) console.log(`${others} of them are not in this list and were left alone.`);
if (notes.length) console.log(["Worth a look:", ...notes.map((p) => "- " + p)].join("\n"));
