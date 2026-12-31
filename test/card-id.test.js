import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardId, spotifyTrack } from "../docs/card-id.js";
import { findCard } from "../server/cards.js";

const sets = JSON.parse(readFileSync(new URL("../docs/cards.json", import.meta.url), "utf8"));

test("card codes with and without an edition", () => {
  assert.equal(cardId("http://www.hitstergame.com/de/00012", sets), "de/12");
  assert.equal(cardId("www.hitstergame.com/de/aaaa0019/00012", sets), "de-aaaa0019/12");
  assert.equal(cardId("https://www.hitstergame.com/xx/aaaa0019/00012", sets), "de-aaaa0019/12");
  assert.equal(cardId("https://example.com/de/00012", sets), null);
});

test("spotify links", () => {
  assert.equal(spotifyTrack("https://open.spotify.com/track/0123456789012345678901?si=x"), "0123456789012345678901");
  assert.equal(spotifyTrack("www.hitstergame.com/de/00012"), null);
});

test("the server knows every scanned card and survives nonsense", () => {
  assert.ok(findCard("de-aaaa0019/12").year > 1900);
  for (const bad of [undefined, "", "de", "de/99999", "__proto__/toString", "unlisted"]) assert.equal(findCard(bad), null);
});
