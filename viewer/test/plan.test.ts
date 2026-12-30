/** The song map without its screen: phrases, the line, and what happens to a plan when the song changes. */
import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { perform } from "../src/performance.ts";
import { blank, heightAt, type Melody, melodyOf, type MelodyNote, moved, phrasesOf, type Plan, readPlan, smooth, startOf, stroke, writePlan } from "../src/plan.ts";
import { adopt, readScore } from "../src/score.ts";
import { sample } from "./setup.ts";

const notes = (words: string, length = 1): MelodyNote[] => words.split(" ").map((word, i) => ({ at: i * length, length, midi: 60, step: 28, word: word === "_" ? "" : word }));
const song = (ids: string[], length = 4): Melody => ({ bars: ids.map((id, i) => ({ id, at: i * length, length, number: `${i + 1}`, heading: "" })), notes: [], phrases: [], length: ids.length * length });
const full = (m: Melody): Plan => ({ ...blank(m, [{ from: 0, letter: "A", name: "" }]), line: Array.from({ length: m.length * 4 + 1 }, (_, i) => i / (m.length * 4)) });

test("lines of the words are phrases, and the word I does not begin one by itself", () => {
  assert.deepEqual(phrasesOf(notes("When you and I were young, I sang to you. Now all is still"), 14).map((p) => p.words), ["When you and I were young, I sang to you.", "Now all is still"]);
  assert.deepEqual(phrasesOf(notes("Lit- tle star so bright, Shine on me"), 8).map((p) => [p.from, p.to, p.words]), [[0, 5, "Little star so bright,"], [5, 8, "Shine on me"]]);
});
test("without words, long rests divide the melody", () => {
  const all = notes("_ _ _ _ _ _").map((n, i) => ({ ...n, at: i < 3 ? i : i + 3 }));
  assert.deepEqual(phrasesOf(all, 9).map((p) => p.from), [0, 6]);
});
test("a section begins with its pickup", () => {
  const m = { ...song(["a", "b", "c"]), phrases: [{ from: 0, to: 7, words: "" }, { from: 7, to: 12, words: "" }] };
  assert.equal(startOf(m, 2), 7);
  assert.equal(startOf({ ...m, phrases: [] }, 2), 8);
});
test("the melody of the sample has its words and fits its measures", () => {
  const { xml, voices } = adopt(sample("score.musicxml")), score = readScore(xml, voices), m = melodyOf(score, perform(score), "L");
  assert.equal(m.length, m.bars.reduce((a, b) => a + b.length, 0));
  assert.ok(m.notes.length > 2 && m.notes.some((n) => n.word));
  // Another singer shares the words that are printed for the lead.
  assert.deepEqual(melodyOf(score, perform(score), "B").notes.filter((n) => n.word).length > 0, true);
});
test("a stroke fills the line in either direction, and smoothing keeps its ends", () => {
  const line = Array<number | null>(17).fill(null);
  stroke(line, [3, 1], [1, 0]);
  assert.deepEqual(line.map((x) => (x === null ? "-" : "x")).join(""), "----xxxxxxxxx----");
  assert.equal(heightAt(line, 2), 0.5);
  smooth(line, 1, 3, 0.5);
  assert.equal(line[3], null);
  assert.ok(line[4]! < 0.2 && line[12]! > 0.8);
});
test("places stay with their measure when the song changes", () => {
  const old = song(["a", "b", "c"]), plan: Plan = { ...full(old), notes: [{ id: "n1", at: 5, kind: "story", text: "here" }, { id: "n2", at: 9, kind: "singing", text: "there" }], peak: 9, hooks: [4], sections: [{ at: 0, letter: "A", name: "" }, { at: 8, letter: "B", name: "Tag", happens: "The end" }] };
  const again = moved(plan, song(["a", "b", "a", "b", "c"]));
  assert.deepEqual([again.notes.map((n) => n.at), again.peak, again.hooks, again.sections.map((s) => s.at)], [[5, 17], 17, [4], [0, 16]]);
  assert.equal(again.line.length, 81);
  assert.deepEqual([again.line[4 * 5], again.line[4 * 10], again.line[4 * 17]], [plan.line[4 * 5], null, plan.line[4 * 9]]);
  const gone = moved(plan, song(["a", "b"]));
  assert.ok(gone.notes[1].at > 7 && gone.notes[1].at < 8, "a note whose measure is gone goes to the one before");
  assert.equal(gone.sections.map((s) => s.happens).join(), ",The end");
  assert.equal(moved(plan, old), plan);
});
test("a plan is read as it was written, and a damaged one is left out", () => {
  const m = song(["a", "b"]), plan = full(m), log = console.error;
  assert.deepEqual(readPlan(writePlan(plan), m), plan);
  console.error = () => {};
  try { for (const bad of ["{", "{}", '{"measures":[],"line":[],"notes":[],"hooks":[],"sections":[]}']) assert.equal(readPlan(new TextEncoder().encode(bad), m), null); } finally { console.error = log; }
});
