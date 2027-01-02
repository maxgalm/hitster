// Reads and checks the song list: three CSV files that become the tables in cloud/migrations.
import { FIRST_YEAR } from "../public/categories.js";

const FILES = {
  tracks: ["track_id", "songname", "jahr_erstveroeffentlichung", "isrc", "deezer_id", "spotify_url"],
  artists: ["artist_id", "name", "artist_type", "herkunftsland"],
  track_artists: ["track_id", "artist_id", "rolle"],
};

export function parseCsv(text) {
  const rows = [[""]];
  let quoted = false, last = "";
  for (const [part] of text.replace(/^\uFEFF/, "").matchAll(/"|,|\r?\n|[^",\r\n]+|\r/g)) {
    const row = rows.at(-1);
    if (part === '"') {
      quoted = !quoted;
      if (quoted && last === '"') row[row.length - 1] += '"'; // two in a row stand for one
    }
    else if (quoted) row[row.length - 1] += part;
    else if (part === ",") row.push("");
    else if (part.endsWith("\n")) rows.push([""]);
    else row[row.length - 1] += part;
    last = part;
  }
  const [head, ...body] = rows.map((r) => r.map((v) => v.trim())).filter((r) => r.some(Boolean));
  return body.map((r) => {
    if (r.length !== head.length) throw new Error(`This row has ${r.length} instead of ${head.length} columns: ${r.join(",")}`);
    return Object.fromEntries(head.map((name, i) => [name, r[i]]));
  });
}

// Country names as written in German, so that a typo doesn't become a country of its own.
const COUNTRIES = new Set(["USA", "Großbritannien", "Moldau"]);
const german = new Intl.DisplayNames("de", { type: "region", fallback: "none" });
for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") for (const b of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
  const name = german.of(a + b);
  if (name) COUNTRIES.add(name);
}
// One spelling per country, otherwise the right answer could count as wrong.
for (const other of ["Vereinigte Staaten", "Vereinigtes Königreich", "Republik Moldau"]) COUNTRIES.delete(other);

// files: { tracks, artists, track_artists } as text. Returns { songs, problems }.
export function readSongs(files) {
  const problems = [], songs = {};
  for (const [name, columns] of Object.entries(FILES)) {
    try { songs[name] = parseCsv(files[name]); } catch (error) { problems.push(`${name}.csv: ${error.message}`); continue; }
    const missing = columns.filter((c) => !Object.hasOwn(songs[name][0] ?? {}, c));
    if (missing.length) problems.push(`${name}.csv: no rows, or missing columns: ${missing.join(", ")}`);
  }
  if (problems.length) return { songs, problems };

  const { tracks, artists, track_artists: links } = songs;
  const wrong = (bad, text) => { if (bad) problems.push(text); };
  const unique = (rows, file, column) => {
    const seen = new Set();
    for (const row of rows) {
      wrong(seen.has(row[column]), `${file}.csv: ${column} ${row[column]} appears more than once`);
      seen.add(row[column]);
    }
    return seen;
  };
  const trackIds = unique(tracks, "tracks", "track_id"), artistIds = unique(artists, "artists", "artist_id");
  unique(tracks, "tracks", "isrc");

  for (const t of tracks) {
    const at = `Song ${t.track_id} (${t.songname})`, year = Number(t.jahr_erstveroeffentlichung);
    wrong(!/^[1-9]\d*$/.test(t.track_id), `${at}: track_id must be a number`);
    wrong(!t.songname, `${at}: songname is empty`);
    wrong(!/^\d{4}$/.test(t.jahr_erstveroeffentlichung) || year < FIRST_YEAR || year > new Date().getFullYear(), `${at}: "${t.jahr_erstveroeffentlichung}" is not a valid year`);
    wrong(!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(t.isrc), `${at}: "${t.isrc}" is not a valid ISRC`);
    wrong(!/^([1-9]\d*)?$/.test(t.deezer_id), `${at}: deezer_id must be a number or empty`);
    wrong(t.spotify_url && !/^https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]{22}$/.test(t.spotify_url), `${at}: "${t.spotify_url}" is not a link to a Spotify song`);
    wrong(!links.some((l) => l.track_id === t.track_id && l.rolle === "primary"), `${at}: has no primary artist`);
  }
  for (const a of artists) {
    const at = `Artist ${a.artist_id} (${a.name})`;
    wrong(!a.artist_id || !a.name, `${at}: artist_id or name is empty`);
    wrong(!["Solo", "Gruppe"].includes(a.artist_type), `${at}: artist_type must be Solo or Gruppe`);
    wrong(!COUNTRIES.has(a.herkunftsland), `${at}: unknown country "${a.herkunftsland}"`);
  }
  const pairs = new Set();
  for (const l of links) {
    const pair = `${l.track_id},${l.artist_id}`, at = `track_artists.csv: ${pair}`;
    wrong(!trackIds.has(l.track_id), `${at}: this song doesn't exist`);
    wrong(!artistIds.has(l.artist_id), `${at}: this artist doesn't exist`);
    wrong(!["primary", "featured"].includes(l.rolle), `${at}: rolle must be primary or featured`);
    wrong(pairs.has(pair), `${at}: appears more than once`);
    pairs.add(pair);
  }
  return { songs, problems };
}

// Songs whose id already belongs to another song, for example from a second list that starts at 1 again.
export const conflicts = (tracks, stored) => tracks.flatMap((t) => {
  const old = stored.find((s) => String(s.track_id) === t.track_id);
  return old && old.isrc !== t.isrc && old.songname !== t.songname
    ? [`Song ${t.track_id}: the database has "${old.songname}", the list has "${t.songname}"`] : [];
});

// Looks every song up at Deezer, fills in missing numbers and returns what needs a look.
// Deezer allows 50 requests in 5 seconds.
export async function checkDeezer(tracks, { get = (path) => fetch("https://api.deezer.com" + path).then((r) => r.json()), pause = 110 } = {}) {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const ask = async (path) => {
    for (let tries = 0; ; tries++) {
      await wait(pause);
      const answer = await get(path);
      if (answer.error?.code !== 4 || tries === 3) return answer; // 4: too many requests
      await wait(pause * 50);
    }
  };
  const notes = [];
  for (const t of tracks) {
    const at = `Song ${t.track_id} (${t.songname})`;
    let found = t.deezer_id ? await ask(`/track/${t.deezer_id}`) : null;
    if (found?.error) notes.push(`${at}: Deezer doesn't know the number ${t.deezer_id}`);
    else if (found && found.isrc !== t.isrc) notes.push(`${at}: Deezer's ISRC is ${found.isrc}, the list has ${t.isrc}`);
    if (!found || found.error) {
      found = await ask(`/track/isrc:${t.isrc}`);
      if (!found.error) t.deezer_id = String(found.id);
    }
    if (!found.preview) notes.push(`${at}: no clip at Deezer`);
  }
  return notes;
}

const sql = (value) => (value === "" ? "NULL" : `'${value.replaceAll("'", "''")}'`);
function upsert(table, key, rows) {
  const columns = FILES[table], rest = columns.filter((c) => c !== key);
  return rows.map((row) => `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((c) => sql(row[c])).join(", ")})`
    + ` ON CONFLICT (${key}) DO UPDATE SET ${rest.map((c) => `${c} = excluded.${c}`).join(", ")};`);
}

// Adds and updates songs. Leaves r2_key, aktiv and songs that are not in the list alone.
export const toSql = ({ tracks, artists, track_artists: links }) => [
  ...upsert("artists", "artist_id", artists),
  ...upsert("tracks", "track_id", tracks),
  ...tracks.map((t) => `DELETE FROM track_artists WHERE track_id = ${sql(t.track_id)};`),
  ...links.map((l) => `INSERT INTO track_artists (track_id, artist_id, rolle) VALUES (${sql(l.track_id)}, ${sql(l.artist_id)}, ${sql(l.rolle)});`),
].join("\n") + "\n";
