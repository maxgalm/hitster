-- The songs of the cloud version. Column names match the CSV files that scripts/import-songs.js reads.
CREATE TABLE artists (
  artist_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  artist_type TEXT NOT NULL CHECK (artist_type IN ('Solo', 'Gruppe')),
  herkunftsland TEXT NOT NULL
);

CREATE TABLE tracks (
  track_id INTEGER PRIMARY KEY,
  songname TEXT NOT NULL,
  jahr_erstveroeffentlichung INTEGER NOT NULL,
  isrc TEXT NOT NULL UNIQUE,
  deezer_id INTEGER,
  spotify_url TEXT,
  r2_key TEXT,                                            -- file name of an own clip in R2; empty: play Deezer's
  aktiv INTEGER NOT NULL DEFAULT 1 CHECK (aktiv IN (0, 1)) -- 0: never drawn
);

CREATE TABLE track_artists (
  track_id INTEGER NOT NULL REFERENCES tracks (track_id) ON DELETE CASCADE,
  artist_id TEXT NOT NULL REFERENCES artists (artist_id),
  rolle TEXT NOT NULL CHECK (rolle IN ('primary', 'featured')),
  PRIMARY KEY (track_id, artist_id)
);
