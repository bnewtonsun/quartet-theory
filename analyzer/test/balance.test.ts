import assert from "node:assert/strict";
import { test } from "node:test";
import { balance } from "../src/balance.ts";
import { analyze, CHORD_TYPES, KINDS_OF_CHORD, levelsBy } from "../src/index.ts";
import { score } from "./score.ts";

/** Levels of the middle chord for tenor, lead, baritone and bass, and the reason. */
async function middle(notes: string, before = "E4 C4 G3 C3", after = before, fifths = 0) {
  const chord = (await analyze(score([before, notes, after], fifths))).chords[1];
  return { name: chord.name, levels: chord.members.map((m) => m.level), why: chord.balance };
}

test("the root leads, then the fifth, then the third and seventh, and notes above the melody are lighter", async () => {
  const c = await middle("F4 D4 B3 G2");
  assert.deepEqual(c, {
    name: "G7", levels: [-6, 0, -4, 0],
    why: "Keep the lead's melody clear, and the bass's root firm. Sing the tenor's flat seventh and the baritone's third more lightly.",
  });
});

test("the melody is never under the harmony, even on a third", async () => {
  assert.deepEqual((await middle("G4 E4 C4 C3", "F4 D4 B3 G2")).levels, [-4, 0, -1, 0]);
});

test("a baritone above the lead is lighter than the same note below", async () => {
  const [, , below] = (await middle("E4 C4 G3 C3", "F4 B3 G3 G2")).levels;
  const [, , above] = (await middle("E4 C4 G4 C3", "F4 B3 G3 G2")).levels;
  assert.equal(below - above, 2);
});

test("a half-diminished chord leads with its perfect fifth, from flat third to flat seventh", async () => {
  const c = await middle("G4 Eb4 C4 A2", "G4 D4 Bb3 G2", "F#4 C4 A3 D3", -2);
  assert.equal(c.name, "Am7b5");
  // The baritone has the flat third. The tenor's flat seventh would match it, but it is above the melody.
  assert.deepEqual(c.levels, [-2, 0, 0, -2]);
});

test("a diminished seventh is even apart from the melody and the notes above it", async () => {
  const c = await middle("A4 Eb4 C4 F#3", "G4 E4 C4 C3", "G4 D4 B3 G3");
  assert.match(c.name, /dim7$/);
  assert.deepEqual(c.levels, [-4, 0, -2, -1]);
  assert.match(c.why, /weigh the same/);
});

test("every moment has a loudest note at 0, also without a chord or a lead", async () => {
  const { chords } = await analyze(score(["E4 C4 G3 C3", "- C4 - -", "E4 - G3 C3", "E4 C4 G3 C3"]));
  for (const c of chords) {
    assert.equal(Math.max(...c.members.map((m) => m.level)), 0);
    assert.ok(c.balance.length > 0);
  }
});

test("a person's rule for a kind of chord takes the place of the usual levels", () => {
  const ninth = KINDS_OF_CHORD.find((k) => k.id === "dominant-ninth")!;
  assert.equal(ninth.name, "barbershop ninth");
  assert.deepEqual(ninth.tones.map((t) => [t.degree, t.level]), [["1", 0], ["3", -3], ["5", -1], ["b7", -3], ["9", -3]]);
  assert.equal(new Set(KINDS_OF_CHORD.map((k) => k.id)).size, CHORD_TYPES.length);
  assert.deepEqual([...new Set(KINDS_OF_CHORD.map((k) => k.group))].length, 5);
  const chord = { quality: "dominant-ninth", members: [["T", "9", "D4"], ["L", "b7", "Bb3"], ["R", "3", "E3"], ["B", "1", "C3"]].map(([voice, degree, printed]) => ({ voice, degree, printed })) };
  const usual = { tones: Object.fromEntries(ninth.tones.map((t) => [t.degree, t.level])), singers: true };
  // The same numbers give the same balance as without a rule.
  assert.deepEqual(levelsBy(chord, usual, "L"), balance([{ voice: "tenor", degree: "9", midi: 62 }, { voice: "lead", degree: "b7", midi: 58 }, { voice: "baritone", degree: "3", midi: 52 }, { voice: "bass", degree: "1", midi: 48 }], "dominant-ninth"));
  const even = { tones: { "1": 0, "3": 0, "5": 0, b7: 0, "9": 0 }, singers: false };
  assert.deepEqual(levelsBy(chord, even, "L"), [0, 0, 0, 0]);
  assert.deepEqual(levelsBy(chord, { ...even, singers: true }, "L"), [-4, 0, -2, -1]);
  // A kind that is softer as a whole stays softer.
  assert.equal(Math.max(...levelsBy(chord, { tones: { "1": -6, "3": -6, "5": -6, b7: -6, "9": -6 }, singers: true }, "L")), -6);
});
