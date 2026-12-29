import assert from "node:assert/strict";
import { test } from "node:test";
import { FEELINGS, placeAt, RINGS, turnTo, withWord } from "../src/wheel.ts";

test("the wheel has 8 broad feelings, 32 finer and 64 finest, and no word twice", () => {
  assert.deepEqual(RINGS.map((r) => r.words.length), [8, 32, 64]);
  assert.equal(new Set(RINGS.flatMap((r) => r.words.map((w) => w.toLowerCase()))).size, 104);
  assert.equal(new Set(FEELINGS.map(([, hue]) => hue)).size, 8);
});

test("every word can be turned to the pointer, by the shorter way", () => {
  RINGS.forEach((r, i) => r.words.forEach((_, k) => {
    for (const from of [0, 100, -725]) {
      const to = turnTo(i, k, from);
      assert.equal(Math.floor(placeAt(to) / r.span), k);
      assert.ok(Math.abs(to - from) <= 180);
    }
  }));
});

test("a word is added to what is written already", () => {
  assert.equal(withWord("", "Wistful"), "Wistful");
  assert.equal(withWord("We miss home, ", "Wistful"), "We miss home, wistful");
});
