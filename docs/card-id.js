// Turns the text of a card's QR code into "set/number", for example
// "www.hitstergame.com/de/aaaa0019/00012" -> "de-aaaa0019/12".
export function cardId(text, sets) {
  const m = String(text).trim().match(/hitstergame\.com\/([a-z-]+)\/(?:([a-z]{4}\d{4})\/)?(\d{1,6})\/?(?:[?#].*)?$/i);
  if (!m) return null;
  const [, country, edition] = m;
  const number = Number(m[3]);
  const lang = country.toLowerCase();
  let set = edition ? `${lang}-${edition.toLowerCase()}` : lang;
  if (edition && !sets[set]) set = Object.keys(sets).find((k) => k.endsWith(`-${edition.toLowerCase()}`)) ?? set;
  return `${set}/${number}`;
}

// Cards that link straight to a Spotify song.
export const spotifyTrack = (text) =>
  String(text).match(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/)?.[1] ?? null;
