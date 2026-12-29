/** The sections that the app suggests for a song. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type SungMeasure, songForm } from "../src/index.ts";

/** Four or eight measures of four notes each. The same seed gives the same melody. */
const tune = (seed: number, bars = 8): number[][] => Array.from({ length: bars }, (_, b) => Array.from({ length: 4 }, (_, i) => 55 + ((seed * 7 + b * 5 + i * (seed + 2) + b * i) % 12)));
const song = (parts: number[][][], more: (bar: number) => Partial<SungMeasure> = () => ({})): SungMeasure[] =>
  parts.flat().map((notes, i) => ({ id: `m${i + 1}`, length: 4, melody: notes.flatMap((n) => [n, n]), words: `some words here ${i}`, ...more(i) }));
const letters = (s: SungMeasure[]): string => songForm(s).map((x) => x.letter).join("");
const [A, B, C] = [tune(1), tune(3), tune(4)];

test("the usual forms are found", () => {
  assert.equal(letters(song([A, A, B, A])), "AABA");
  assert.equal(letters(song([A, B, A, C])), "ABAC");
  assert.equal(letters(song([A, B, A, B])), "ABAB");
  assert.deepEqual(songForm(song([A, A, B, A])).map((x) => x.from), [0, 8, 16, 24]);
});
test("a short song has sections of four measures", () => assert.equal(letters(song([A.slice(0, 4), A.slice(0, 4), B.slice(0, 4), A.slice(0, 4)])), "AABA"));
test("a melody that comes back a step higher or with another ending is still the same", () => {
  assert.equal(letters(song([A, B, A.map((b) => b.map((n) => n + 1)), C])), "ABAC");
  assert.equal(letters(song([A, B, [...A.slice(0, 5), ...C.slice(5)], C])), "ABAC");
});
test("an introduction and a tag stand by themselves", () => {
  assert.deepEqual(songForm(song([tune(6, 4), A, A, B, A, tune(8, 4)])).map((x) => x.from), [0, 4, 12, 20, 28, 36]);
});
test("headings on the page begin a section and name it", () => {
  const found = songForm(song([C, A, A, B, A], (i) => (i === 0 ? { heading: "VERSE:" } : i === 8 ? { heading: "Chorus" } : {})));
  assert.deepEqual(found.map((x) => x.name), ["Verse", "Chorus", "", "", ""]);
});
test("a repeat with new words is a verse, and what keeps its words is the chorus", () => {
  const once = song([A, B]), all = [0, 1, 2].flatMap((v) => once.map((m, i) => ({ ...m, words: i < 8 ? `verse ${"abc"[v]} words ${"xyz"[v]}` : "the chorus is the same" })));
  assert.deepEqual(songForm(all).map((x) => [x.from, x.letter, x.name]), [[0, "A", "Verse 1"], [16, "A", "Verse 2"], [32, "A", "Verse 3"]].flatMap(([from, letter, name]) => [[from, letter, name], [Number(from) + 8, "B", "Chorus"]]));
});
test("silence is no melody, and no song has no sections", () => {
  assert.equal(new Set(letters(song([A, A, A, A]).map((m) => ({ ...m, melody: m.melody.map(() => null) })))).size, 4);
  assert.deepEqual(songForm([]), []);
});
