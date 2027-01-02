// The song list: reading the CSV files, finding mistakes, and what ends up in the database.
// Needs Node.js 22.13 or newer for node:sqlite.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { checkDeezer, conflicts, parseCsv, readSongs, toSql } from "../scripts/songs.js";

const good = {
  tracks: `track_id,songname,jahr_erstveroeffentlichung,isrc,deezer_id,spotify_url
1,"Don't ""Stop"", Now",2006,USUM70609035,979041,https://open.spotify.com/track/2kQuhkFX7uSVepCD3h29g5
2,Zwei,2000,DEAX10500026,,
`,
  artists: "artist_id,name,artist_type,herkunftsland\r\nA1,Mark 'Oh,Solo,Deutschland\r\nA2,Duo,Gruppe,USA\r\n",
  track_artists: "track_id,artist_id,rolle\n1,A1,primary\n1,A2,featured\n2,A2,primary",
};
const database = () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../cloud/migrations/0001_songs.sql", import.meta.url), "utf8"));
  return db;
};

test("CSV with quotes, commas, line breaks and a byte order mark", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n,z\n'), [{ a: 'x, "y"', b: "1\n2" }, { a: "", b: "z" }]);
  assert.deepEqual(parseCsv('a,b\n"""y"" z",""'), [{ a: '"y" z', b: "" }]);
  assert.throws(() => parseCsv("a,b\n1,2,3"), /3 instead of 2/);
});

test("a good list has no problems, every mistake is named", () => {
  assert.deepEqual(readSongs(good).problems, []);
  const broken = (file, from, to) => readSongs({ ...good, [file]: good[file].replace(from, to) }).problems.join("\n");
  assert.match(broken("tracks", "2006", "206"), /not a valid year/);
  assert.match(broken("tracks", "USUM70609035", "USUM7060903"), /not a valid ISRC/);
  assert.match(broken("tracks", "DEAX10500026", "USUM70609035"), /isrc USUM70609035 appears more than once/);
  assert.match(broken("tracks", "open.spotify.com", "evil.example"), /not a link to a Spotify song/);
  assert.match(broken("tracks", "isrc", "code"), /missing columns: isrc/);
  assert.match(broken("artists", "Gruppe", "Band"), /must be Solo or Gruppe/);
  assert.match(broken("artists", "Deutschland", "Deutschlnd"), /unknown country/);
  assert.match(broken("artists", "USA", "Vereinigte Staaten"), /unknown country/);
  assert.match(broken("track_artists", "2,A2,primary", "2,A9,primary"), /artist doesn't exist/);
  assert.match(broken("track_artists", "2,A2,primary", "2,A2,featured"), /Song 2 .* no primary artist/);
});

test("importing twice updates songs and keeps own clips and switched-off songs", () => {
  const db = database(), { songs } = readSongs(good);
  db.exec(toSql(songs));
  db.exec("UPDATE tracks SET r2_key = 'a7.mp3', aktiv = 0 WHERE track_id = 1");
  songs.tracks[0].jahr_erstveroeffentlichung = "2007";
  songs.track_artists = songs.track_artists.filter((l) => l.rolle === "primary");
  db.exec(toSql(songs));
  assert.deepEqual({ ...db.prepare("SELECT * FROM tracks WHERE track_id = 1").get() }, {
    track_id: 1, songname: 'Don\'t "Stop", Now', jahr_erstveroeffentlichung: 2007, isrc: "USUM70609035", deezer_id: 979041,
    spotify_url: "https://open.spotify.com/track/2kQuhkFX7uSVepCD3h29g5", r2_key: "a7.mp3", aktiv: 0,
  });
  const two = db.prepare("SELECT * FROM tracks WHERE track_id = 2").get();
  assert.deepEqual([two.deezer_id, two.spotify_url, two.r2_key, two.aktiv], [null, null, null, 1]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM track_artists").get().n, 2);
});

test("a second list must not overwrite other songs with the same numbers", () => {
  const { tracks } = readSongs(good).songs;
  assert.equal(conflicts(tracks, [{ track_id: 1, isrc: "GBAAA0500836", songname: "Naive" }]).length, 1);
  assert.deepEqual(conflicts(tracks, [{ track_id: 1, isrc: "GBAAA0500836", songname: tracks[0].songname }, { track_id: 9, isrc: "X", songname: "Y" }]), []);
});

test("Deezer: fills in missing numbers, retries when slowed down, reports the rest", async () => {
  const { tracks } = readSongs(good).songs;
  const replies = {
    "/track/979041": [{ error: { code: 4 } }, { id: 979041, isrc: "OTHER", preview: "x" }],
    "/track/isrc:DEAX10500026": [{ id: 77, isrc: "DEAX10500026", preview: "" }],
  };
  const notes = await checkDeezer(tracks, { get: async (path) => replies[path].shift(), pause: 0 });
  assert.equal(tracks[1].deezer_id, "77");
  assert.equal(notes.length, 2);
  assert.match(notes[0], /ISRC is OTHER/);
  assert.match(notes[1], /no clip/);
});
