// Draws songs from the database and finds something to play for them.
import { GameError } from "../server/game.js";

const TRIES = 5; // songs without a clip are skipped
const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`);

// Deezer's 30-second clip. Its address works for about 15 minutes, so it is asked for every time.
export async function findClip({ deezer, isrc }, api = "https://api.deezer.com") {
  for (const path of [deezer && `/track/${deezer}`, isrc && `/track/isrc:${isrc}`]) {
    if (!path) continue;
    try {
      const { preview } = await (await fetch(api + path, { signal: AbortSignal.timeout(4000) })).json();
      if (preview) return preview;
    } catch (error) { console.error("Deezer:", error.message); }
  }
  return null;
}

// played holds the numbers of earlier songs. Returns what startRound needs, and the new list of played songs.
export async function drawSong(db, played, api) {
  const pick = (without) => db.prepare(
    "SELECT * FROM tracks WHERE aktiv = 1 AND track_id NOT IN (SELECT value FROM json_each(?)) ORDER BY random() LIMIT 1",
  ).bind(JSON.stringify(without)).first();
  const failed = [];
  for (let i = 0; i < TRIES; i++) {
    let track = await pick([...played, ...failed]);
    if (!track && played.length) { // everything was played once: start over, but not with the same song
      played = played.slice(-1);
      track = await pick([...played, ...failed]) ?? await pick(failed);
    }
    if (!track) break;
    const source = { id: track.track_id, deezer: track.deezer_id, isrc: track.isrc };
    const clip = await findClip(source, api);
    if (!clip) { failed.push(track.track_id); continue; }

    const [{ results: artists }, { results: countries }] = await db.batch([
      db.prepare("SELECT name, artist_type, herkunftsland, rolle FROM track_artists l JOIN artists USING (artist_id) WHERE track_id = ? ORDER BY l.rowid").bind(track.track_id),
      db.prepare("SELECT DISTINCT herkunftsland AS name FROM artists"),
    ]);
    // Guests are named, but only the main artists count for the questions.
    const main = artists.filter((a) => a.rolle === "primary"), guests = artists.filter((a) => a.rolle === "featured");
    return {
      song: {
        title: track.songname, year: track.jahr_erstveroeffentlichung, spotify: track.spotify_url,
        artist: list(main.map((a) => a.name)) + (guests.length ? ` feat. ${list(guests.map((a) => a.name))}` : ""),
        type: main.length > 1 ? "Gruppe" : main[0].artist_type,
        countries: [...new Set(main.map((a) => a.herkunftsland))],
      },
      source, clip,
      countries: countries.map((c) => c.name).sort((a, b) => a.localeCompare(b, "de")),
      played: [...played, track.track_id],
    };
  }
  throw new GameError(failed.length ? "Gerade lässt sich kein Song abspielen. Versuch es gleich noch einmal."
    : "Die Songliste ist leer. Fang neu an und wähle Hitster-Karten.");
}
