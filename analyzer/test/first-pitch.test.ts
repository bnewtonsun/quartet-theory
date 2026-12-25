import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze } from "../src/analyze.ts";
import { type FirstPitch, firstPitch, type Key } from "../src/first-pitch.ts";
import { score } from "./score.ts";

const find = async (chords: Parameters<typeof score>[0], fifths: number, key?: Key): Promise<FirstPitch> => firstPitch(await analyze(score(chords, fifths)), undefined, key)!;
const way = (f: FirstPitch, voice: string, i = 0): string => {
  const r = f.singers.find((s) => s.voice === voice)!.routes[i];
  return `${r.interval} ${r.direction}: ${r.walk.map((w) => w.syllable).join(" ")}`;
};

test("a song that starts on its home chord is built from the root, the octave, the fifth and the third", async () => {
  const f = await find(["D4 Bb3 F3 Bb2", "Eb4 C4 A3 F3", "D4 Bb3 F3 Bb2"], -2);
  assert.deepEqual(f.key, { tonic: "Bb", mode: "major" });
  assert.deepEqual(f.first.steps.map((s) => `${s.voice} ${s.pitch} ${s.how}`), [
    "B Bb2 The root, the key note itself.", "L Bb3 The root, an octave above the bass.",
    "R F3 The fifth, a perfect fourth below the lead.", "T D4 The third, a major third above the lead."]);
  assert.deepEqual(f.first.steps.map((s) => s.way.walk.map((w) => w.syllable).join(" ")), ["do", "do", "do ti la sol", "do re mi"], "an octave is the same syllable");
  assert.equal(way(f, "T"), "a major third up: do re mi");
  assert.equal(way(f, "R"), "a perfect fourth down: do ti la sol");
  assert.equal(way(f, "R", 1), "a perfect fifth up: do re mi fa sol");
  assert.equal(way(f, "B"), "the same note same: do");
  assert.equal(f.home!.back.length, 1);
});

test("a song that starts elsewhere backs up from the first major chord on the key note", async () => {
  // G7, C7, F7, Bb
  const f = await find(["F4 B3 D4 G3", "E4 Bb3 C4 G3", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2"], -2);
  assert.equal(f.first.name, "G7");
  assert.equal(way(f, "L"), "a half step up: do di");
  assert.equal(f.first.steps[0].how, "The root, a major sixth above the key note.");
  assert.deepEqual(f.home!.back.map((b) => b.name), ["Bb", "F7", "C7", "G7"]);
  assert.deepEqual(f.home!.back.map((b) => b.pitches.L), ["Bb3", "A3", "Bb3", "B3"]);
  assert.deepEqual(f.home!.back.map((b) => b.syllables.L), ["do", "ti", "do", "di"]);
  assert.deepEqual(f.home!.back.map((b) => b.moves.L && `${b.moves.L.interval} ${b.moves.L.direction}`), [undefined, "a half step down", "a half step up", "a half step up"]);
  assert.equal(f.home!.measureId, "m4");
});

test("the way starts where a man in that part hums the key note, not from the nearest one", async () => {
  // The beginning of "Angels We Have Heard on High": F, with the baritone a fifth above the F in the middle of the bass clef.
  const f = await find(["F4 A3 C4 F3", "E4 A3 C4 C3", "F4 C4 A3 F3"], -1, { tonic: "F", mode: "major" });
  assert.deepEqual(["T", "L", "R", "B"].map((v) => way(f, v)), ["the same note same: do", "a major third up: do re mi", "a perfect fifth up: do re mi fa sol", "the same note same: do"]);
  assert.equal(way(f, "R", 1), "a perfect fourth down: do ti la sol", "the other octave can still be chosen");
  assert.equal(f.first.steps.find((s) => s.voice === "R")!.how, "The fifth, a perfect fifth above the bass.");
  const low = await find(["A3 F3 C3 F2", "C4 E3 Bb2 C3", "A3 F3 C3 F2"], -1, { tonic: "F", mode: "major" });
  assert.equal(way(low, "B"), "an octave down: do ti la sol fa mi re do");
  assert.equal(way(low, "B", 1), "the same note same: do");
});

test("a singer more than an octave from the root walks the scale from the root in their own octave", async () => {
  const f = await find(["D4 F3 F3 Bb2", "Eb4 C4 A3 F3", "D4 Bb3 F3 Bb2"], -2), tenor = f.first.steps.find((s) => s.voice === "T")!;
  assert.match(tenor.how, /an octave and a major third above the bass/);
  assert.deepEqual(tenor.way.walk.map((w) => w.pitch), ["Bb3", "C4", "D4"]);
});

test("in a minor key the key note is la, and home is the minor chord", async () => {
  const f = await find(["C4 A3 E3 A2", "D4 B3 G#3 E3", "C4 A3 E3 A2"], 0, { tonic: "A", mode: "minor" });
  assert.equal(way(f, "T"), "a minor third up: la ti do");
  assert.equal(f.home!.name, "Am");
});

test("a lead who begins alone is told apart from those who begin with the chord", async () => {
  const f = await find([{ notes: "- F3 - -", quarters: 1 }, "D4 Bb3 F3 Bb2", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2"], -2);
  assert.equal(f.first.steps.length, 4);
  assert.deepEqual(f.singers.map((s) => s.enters), ["with", "before", "with", "with"]);
  assert.equal(f.singers[1].first, "F3");
});

test("another key note can be used, and a chord without its root still has an order", async () => {
  const f = await find(["D4 A3 F3 C3", "D4 Bb3 F3 Bb2", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2"], -2, { tonic: "F", mode: "major" });
  assert.equal(f.key.tonic, "F");
  assert.equal(f.first.steps.length, 4);
  assert.match(f.first.steps[0].how, /key note/);
  assert.equal(f.singers.find((s) => s.voice === "R")!.routes.length, 1);
});
