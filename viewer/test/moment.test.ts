import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./setup.ts";
import type { Reading } from "../src/contract.ts";
import { placeAt, placesOnPages, timeAt, wordsAt } from "../src/moment.ts";
import { perform } from "../src/performance.ts";
import { readScore } from "../src/score.ts";

const VOICES = [{ id: "T", name: "Tenor", part: "P1", voice: "1" }, { id: "L", name: "Lead", part: "P1", voice: "2" }];
const note = (id: string, voice: number, step: string, length: number, words: string[] = []): string => `<note id="${id}"><pitch><step>${step}</step><octave>4</octave></pitch><duration>${length}</duration><voice>${voice}</voice>${words.map((w, i) => (w ? `<lyric number="${i + 1}"><syllabic>single</syllabic><text>${w}</text></lyric>` : "")).join("")}</note>`;
const back = "<backup><duration>4</duration></backup>";
/** Two measures. The first is sung twice, with two verses. */
const score = readScore(`<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${note("t1", 1, "E", 4)}${back}${note("l1", 2, "C", 1, ["one", "uno"])}${note("l2", 2, "D", 1)}${note("l3", 2, "C", 2, ["two", "due"])}<barline location="right"><repeat direction="backward"/></barline></measure>
<measure number="2">${note("t2", 1, "E", 2, ["ooh"])}<note id="tr"><rest/><duration>2</duration><voice>1</voice></note>${back}${note("l4", 2, "C", 4, ["three"])}</measure></part></score-partwise>`, VOICES);

test("a moment is the same place in the music at any speed, also the second time through", () => {
  const slow = perform(score, 60), fast = perform(score, 120);
  assert.deepEqual([placeAt(slow, 1.5), placeAt(slow, 5.5)].map((p) => [p.measure, Math.floor(p.tick), p.time]), [[0, 1, 1], [0, 1, 2]]);
  assert.ok(Math.abs(timeAt(fast, placeAt(slow, 5.5))! - 2.75) < 0.05);
  assert.equal(timeAt(fast, { measure: 7, tick: 0, time: 1 }), null);
});

test("a word lasts over the notes it is stretched to, and each time through has its verse", () => {
  const words = (tick: number, measure = 0, time = 1): string[] => wordsAt(score, { measure, tick, time }).map((w) => `${w.noteId}/${w.line}`);
  assert.deepEqual(words(0), ["l1/0"]);
  assert.deepEqual(words(1), ["l1/0"]);
  assert.deepEqual(words(2, 0, 2), ["l3/1"]);
  assert.deepEqual(words(5, 1), ["t2/0", "l4/0"]);
  assert.deepEqual(words(7, 1), ["l4/0"], "the tenor rests");
});

test("a singer without printed words does not hold on to an old one", () => {
  const shared = readScore(`<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
${note("t1", 1, "E", 2, ["home"])}${note("t2", 1, "F", 2)}${back}${note("l1", 2, "C", 2, ["home"])}${note("l2", 2, "D", 2, ["my"])}</measure></part></score-partwise>`, VOICES);
  assert.deepEqual(wordsAt(shared, { measure: 0, tick: 2, time: 1 }), [{ noteId: "l2", line: 0 }]);
});

test("a moment on the page covers all the parts and ends where the next one begins", () => {
  const boxes: Record<string, [number, number]> = { t1: [0.1, 0.2], l1: [0.1, 0.25], l2: [0.2, 0.25], l3: [0.3, 0.25], t2: [0.1, 0.5], l4: [0.1, 0.55] };
  const reading = { notes: Object.fromEntries(Object.entries(boxes).map(([id, [x, y]]) => [id, { confidence: { pitch: 1, rhythm: 1, voice: 1 }, page: 1, box: [x, y, 0.01, 0.01] }])) } as unknown as Reading;
  const find = placesOnPages(score, reading), [a, b, c, d] = [[0, 0], [0, 1], [0, 3], [1, 6]].map(([measure, tick]) => find({ measure, tick, time: 1 })!);
  assert.ok(a.left < 0.1 && a.left + a.width <= b.left + 1e-9 && b.left < 0.2 && b.left > 0.18 && c.left > 0.28);
  assert.ok(a.top < 0.2 && a.top + a.height > 0.26 && a.top + a.height < 0.4 && d.top > 0.4, "each line of music by itself");
  assert.equal(placesOnPages(score, { notes: {} } as unknown as Reading)({ measure: 0, tick: 0, time: 1 }), null);
});

test("the notes of a project are on its pages", () => {
  const folder = new URL("../../contract/sample-project/", import.meta.url), reading = JSON.parse(readFileSync(new URL("reading.json", folder), "utf8")) as Reading;
  const real = readScore(readFileSync(new URL("score.musicxml", folder), "utf8"), reading.voices);
  if (!Object.values(reading.notes).some((n) => n.box)) return;
  const find = placesOnPages(real, reading);
  for (const n of real.notes) if (reading.notes[n.id]?.box) { const at = find({ measure: n.measure, tick: n.start, time: 1 })!, [x, y] = reading.notes[n.id].box!; assert.ok(x >= at.left - 0.02 && x <= at.left + at.width + 0.02 && y >= at.top && y <= at.top + at.height, n.id); }
});
