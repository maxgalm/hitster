import { readFileSync } from "node:fs";

const sets = JSON.parse(readFileSync(new URL("../docs/cards.json", import.meta.url), "utf8"));

// "de-aaaa0019/12" -> { title, artist, year }, or null for an unknown card.
export function findCard(id) {
  const [set, number] = String(id ?? "").split("/");
  const card = Object.hasOwn(sets, set) && Object.hasOwn(sets[set], number) ? sets[set][number] : null;
  return card && { title: card[0], artist: card[1], year: card[2] };
}
