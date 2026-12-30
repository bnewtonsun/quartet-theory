import assert from "node:assert/strict";
import { test } from "node:test";
import { type Sounding, tensionLine } from "../src/tension.ts";

const chord = (at: number, length: number, value: number | null, doubtful = false): Sounding => ({ at, length, value, doubtful });

test("the line goes from chord to chord, and from afar it shows their mean", () => {
  const all = Array.from({ length: 16 }, (_, i) => chord(i * 2, 2, i % 2));
  const near = tensionLine(all, 0.25), far = tensionLine(all, 6);
  assert.equal(near.length, 1);
  assert.ok(near[0].points.some((p) => p.value > 0.95) && near[0].points.some((p) => p.value < 0.05));
  assert.ok(far[0].points.filter((p) => p.at > 12 && p.at < 20).every((p) => Math.abs(p.value - 0.5) < 0.05));
});
test("a breath does not break the line, but a voice alone does", () => {
  assert.equal(tensionLine([chord(0, 4, 0.2), chord(4, 1, null), chord(5, 4, 0.2)], 0.5).length, 1);
  const two = tensionLine([chord(0, 4, 0.2), chord(4, 4, null), chord(8, 4, 0.8)], 1);
  assert.equal(two.length, 2);
  assert.ok(two[0].points.every((p) => Math.abs(p.value - 0.2) < 1e-9 && p.at < 4) && two[1].points.every((p) => Math.abs(p.value - 0.8) < 1e-9 && p.at >= 8));
});
test("places with a doubtful note are pieces of their own that join the others", () => {
  const pieces = tensionLine([chord(0, 2, 0.1), chord(2, 2, 0.5, true), chord(4, 2, 0.1)], 0.5);
  assert.deepEqual(pieces.map((p) => p.doubtful), [false, true, false]);
  assert.equal(pieces[0].points.at(-1)!.at, pieces[1].points[0].at);
});
test("a song without chords has no line", () => assert.deepEqual(tensionLine([chord(0, 8, null)], 1), []));
