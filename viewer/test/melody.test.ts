import "./setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { correctionsVersion, type Edit, type MelodyTurn, type Reading } from "../src/contract.ts";
import { applyEdits } from "../src/edits.ts";
import { decideMelody, endOfWords, melodyNotes, passageAt, passagesOf } from "../src/melody.ts";
import { perform } from "../src/performance.ts";
import { melodyOf } from "../src/plan.ts";
import { describe } from "../src/review.ts";
import { carryDoubts, carryNames } from "../src/rewrite.ts";
import { readScore } from "../src/score.ts";

/** Four measures for lead and bass, in quarter notes. Only the lead's words are printed in the first two. */
const words = ["When", "you", "come", "home,", "I", "will", "wait", "here.", "Oh", "my", "own", "dear,", "stay", "with", "me", "now."];
const part = (id: string, octave: number, sung: (i: number) => string): string => `<part id="${id}">${[0, 1, 2, 3].map((m) => `<measure id="m${m + 1}" number="${m + 1}">${m ? "" : "<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"}${[0, 1, 2, 3].map((q) => { const i = m * 4 + q; return `<note id="${id}${i}"><pitch><step>C</step><octave>${octave}</octave></pitch><duration>2</duration><voice>1</voice>${sung(i) ? `<lyric><text>${sung(i)}</text></lyric>` : ""}</note>`; }).join("")}</measure>`).join("")}</part>`;
const xml = `<score-partwise version="4.0"><part-list><score-part id="L"><part-name>Lead</part-name></score-part><score-part id="B"><part-name>Bass</part-name></score-part></part-list>${part("L", 4, (i) => words[i])}${part("B", 3, (i) => (i < 8 ? "" : words[i]))}</score-partwise>`;
const voices = [{ id: "L", name: "Lead", part: "L", voice: "1" }, { id: "B", name: "Bass", part: "B", voice: "1" }], score = readScore(xml, voices), q = score.ticksPerQuarter;
const turns: MelodyTurn[] = [{ measureId: "m1", offset: "0", voice: "L", source: "usual" }, { measureId: "m2", offset: "1", voice: "B", source: "printed" }, { measureId: "m3", offset: "0", voice: "L", source: "usual" }];

test("the melody goes through the notes of whoever has it", () => {
  const passages = passagesOf(score, turns);
  assert.deepEqual(passages.map((p) => [p.from / q, p.to / q, p.voice]), [[0, 5, "L"], [5, 8, "B"], [8, 16, "L"]]);
  assert.equal(passageAt(passages, 5 * q)?.voice, "B");
  assert.deepEqual(melodyNotes(score, passages).map((n) => n.id).slice(3, 11), ["L3", "L4", "B5", "B6", "B7", "L8", "L9", "L10"]);
  assert.deepEqual(passagesOf(score), []);
});
test("the song map takes the same melody, with the words that are printed for others", () => {
  const passages = passagesOf(score, turns), song = melodyOf(score, perform(score), (tick) => passageAt(passages, tick)?.voice);
  assert.deepEqual(song.notes.map((n) => n.midi).slice(3, 11), [60, 60, 48, 48, 48, 60, 60, 60]);
  assert.deepEqual(song.notes.map((n) => n.word), words);
});
test("the words that begin here end with their punctuation", () => {
  assert.equal(endOfWords(score, "L", 0) / q, 4);
  assert.equal(endOfWords(score, "B", 5 * q) / q, 8);
  assert.equal(endOfWords(score, "L", 7 * q) / q, 12);
});
test("a person's word about the melody is kept, says what it is, and changes no note", () => {
  const [e, ...rest] = decideMelody(score, [], 5 * q, 12 * q, "B", "L");
  assert.equal(rest.length, 0);
  assert.deepEqual(e, { id: e.id, op: "set", field: "melody", at: { measureId: "m2", offset: "1" }, duration: "7", before: "L", after: "B", by: { kind: "person" } } satisfies Edit);
  assert.deepEqual(applyEdits(xml, [e], voices), { xml, skipped: [] });
  assert.equal(correctionsVersion([e]), "0.29");
  assert.equal(describe(e, score, (v) => voices.find((x) => x.id === v)?.name ?? ""), "Bass: has the melody from measure 2, beat 2");
});
test("a rewritten song keeps who has the melody, where the measures and notes are still there", () => {
  const edits = decideMelody(score, [], 5 * q, 12 * q, "B"), shorter = { ...score, measures: score.measures.slice(0, 2), notes: score.notes.filter((n) => n.measure < 2) };
  assert.equal(carryNames(edits, score, score, new Set(["m2"])).length, 1);
  assert.equal(carryNames(edits, score, shorter, new Set()).length, 0);
  const reading = { notes: {}, text: [], issues: [], melodyLines: [{ from: "L4", to: "B5" }, { from: "B11", to: "L12" }] } as unknown as Reading;
  assert.deepEqual(carryDoubts(reading, score, shorter, new Set(), "x", "y").melodyLines, [{ from: "L4", to: "B5" }]);
});
