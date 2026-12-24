import assert from "node:assert/strict";
import { test } from "node:test";
import { balance, levelsOf, strength } from "../src/balance.ts";
import type { Analysis, Chord, Reading } from "../src/contract.ts";
import { writeMidi } from "../src/midi.ts";
import { perform } from "../src/performance.ts";
import { phrase } from "../src/phrase.ts";
import { readScore } from "../src/score.ts";
import { sample } from "./setup.ts";

const voices = (JSON.parse(sample("reading.json")) as Reading).voices;
const chords = (JSON.parse(sample("analysis.json")) as Analysis).chords;
const score = readScore(sample("score.musicxml"), voices);
const performance = perform(score);

test("every note plays at the level that the analysis gives it", () => {
  const wanted = levelsOf(chords);
  assert.ok(wanted.size > 10);
  for (const n of balance(performance, score, chords)) assert.equal(n.level, wanted.get(n.ids[0]));
});

test("a held note gets a new level when the chord changes under it", () => {
  const long = performance.notes.find((n) => n.length > 1)!, first = chords.find((c) => c.members.some((m) => m.noteId === long.ids[0]))!;
  const place = Number(first.offset), at = (offset: number, level: number): Chord => ({ ...first, id: `x${offset}`, offset: String(offset), members: first.members.map((m) => ({ ...m, level })) });
  const got = balance(performance, score, [at(place, 0), at(place + 1, -4), at(place + 1.5, -4)]).find((n) => n.ids[0] === long.ids[0])!;
  assert.equal(got.level, 0);
  assert.deepEqual(got.swells?.map((s) => s.level), [-4]);
  assert.ok(Math.abs(got.swells![0].at - 60 / performance.bpm) < 0.01);
});

test("without levels everything is even, and strengths stay between 0 and 1", () => {
  const plain = chords.map((c) => ({ ...c, members: c.members.map(({ level: _, ...m }) => m) }));
  assert.ok(balance(performance, score, plain).every((n) => n.level === undefined && !n.swells));
  assert.deepEqual([3, 0, -40].map(strength), [1, 1, 0]);
});

test("softer notes are softer in the MIDI file too", () => {
  const file = (level: number): Uint8Array => writeMidi({ ...performance, notes: performance.notes.map((n) => ({ ...n, level })) }, voices);
  assert.ok(file(0).includes(88) && file(-6).includes(62));
});

test("notes in a phrase are joined, and a rest separates two phrases", () => {
  const line = phrase([[0, 1], [1, 0.5], [2, 1]].map(([start, length]) => ({ voice: "L", midi: 60, start, length })).concat({ voice: "B", midi: 40, start: 1.5, length: 0.5 }));
  assert.deepEqual(line.map((n) => [n.fromBefore, n.intoNext]), [[false, true], [true, false], [false, false], [false, false]]);
});
