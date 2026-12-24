import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze } from "../src/index.ts";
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
