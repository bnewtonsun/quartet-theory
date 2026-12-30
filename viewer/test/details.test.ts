import "./setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type Details, type DetailsOf, decideDetails, detailsOf, keepStart, nameInXml, nameSong } from "../src/details.ts";
import type { Edit } from "../src/contract.ts";
import { applyEdits, isApplied } from "../src/edits.ts";
import { perform } from "../src/performance.ts";
import { type Project } from "../src/project.ts";
import { readScore } from "../src/score.ts";
import { correctSignatures, signaturesOf } from "../src/signature.ts";
import { transposeProject } from "../src/transpose.ts";

interface Case { says: string; score: string; edits: Edit[]; becomes: Record<string, string>; signatures: number[] }
const cases = JSON.parse(readFileSync(new URL("../../contract/signature-cases.json", import.meta.url), "utf8")) as Case[];
const VOICES = [{ id: "V1", name: "A", part: "P1", voice: "1" }];

test("corrects a signature and the notes under it as contract/signature-cases.json says", () => {
  for (const c of cases) {
    const { xml, changed } = correctSignatures(c.score, c.edits);
    assert.deepEqual(Object.fromEntries(changed.map((n) => [n.id, n.to])), c.becomes, c.says);
    assert.deepEqual(signaturesOf(c.score, c.edits), c.signatures, c.says);
    // Doing it again changes nothing, which the transposed view relies on.
    assert.deepEqual(correctSignatures(xml, c.edits).changed, [], c.says);
    // Every correction of a note still fits.
    applyEdits(c.score, c.edits, VOICES);
  }
});

const measure = (i: number, notes: string, more = ""): string => `<measure number="${i}" id="m${i}">${i === 1 ? "<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>" : ""}${more}${notes}</measure>`;
const eighths = (i: number): string => Array.from({ length: 8 }, (_, n) => `<note id="n${i}-${n}"><pitch><step>${n % 2 ? "B" : "C"}</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type></note>`).join("");
const words = (text: string): string => `<direction placement="above"><direction-type><words>${text}</words></direction-type></direction>`;
const tune = (marks: Record<number, string> = {}): string => `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list><part id="P1">${[1, 2, 3, 4].map((i) => measure(i, eighths(i), marks[i] && words(marks[i]))).join("")}</part></score-partwise>`;
const of = (xml: string, edits: Edit[] = []): DetailsOf => ({ xml, edits, score: readScore(applyEdits(xml, edits, VOICES).xml, VOICES), analysis: { keys: [], chords: [] } as never, texts: [{ role: "title", text: "Tset Song" }] as never, bpm: 100 });
const want = (s: DetailsOf, more: Partial<Details>): ReturnType<typeof decideDetails> => decideDetails(s, { ...detailsOf(s), ...more });
/** How many seconds each measure lasts. */
const lasting = (s: DetailsOf): number[] => perform(s.score).spans.map((x) => Math.round((x.end - x.start) * 1000) / 1000);

test("details that nobody changed make no edits", () => {
  const s = of(tune({ 1: "Swing", 3: "Slower" }));
  assert.deepEqual(want(s, {}), { edits: [], tempo: false, style: false });
});

test("a corrected title and arranger are shown and exported, and the score keeps what was read", () => {
  const s = of(tune()), { edits, tempo, style } = want(s, { title: "  Test   Song ", arranger: "A. Person" });
  assert.deepEqual(nameSong(s.texts, edits).map((t) => [t.role, t.text]), [["title", "Test Song"], ["arranger", "A. Person"]]);
  assert.match(nameInXml(s.xml, edits), /<work-title>Test Song<\/work-title>[\s\S]*<creator type="arranger">A\. Person<\/creator>/);
  assert.equal(applyEdits(s.xml, edits, VOICES).xml.includes("Test Song"), false);
  assert.deepEqual([tempo, style], [false, false]);
  const undone = want({ ...of(s.xml, edits), texts: nameSong(s.texts, edits) }, { arranger: "" });
  assert.deepEqual(nameSong(s.texts, undone.edits).map((t) => t.role), ["title"]);
});

test("a new speed from a measure on leaves the beginning as it was", () => {
  const s = of(tune()), { edits, tempo } = want(s, { changes: [{ measure: 2, at: 0, bpm: 60 }] }), now = of(s.xml, edits);
  assert.equal(tempo, true);
  assert.deepEqual([detailsOf(now).start, detailsOf(now).changes], [100, [{ measure: 2, at: 0, bpm: 60 }]]);
  assert.equal(new Set(edits.map((e) => e.group)).size, 1);
  assert.deepEqual(lasting(now), [2.4, 2.4, 4, 4]);
  // Taking it away again leaves the one speed.
  const back = of(s.xml, want(now, { changes: [{ measure: 2, at: 0, bpm: null }] }).edits);
  assert.deepEqual(detailsOf(back).changes, []);
});

test("a speed added by a mark keeps the beginning too", () => {
  const s = of(tune());
  assert.equal(keepStart(s.score, [], 2, 96).at(-1)!.after, "= 96");
  assert.equal(keepStart(s.score, [], 0, 96).length, 0);
});

test("swing is written into the song and taken away again", () => {
  const s = of(tune()), on = want(s, { swing: true }), now = of(s.xml, on.edits);
  assert.deepEqual([on.style, on.tempo, detailsOf(now).swing], [true, false, true]);
  assert.equal(detailsOf(of(s.xml, want(now, { swing: false }).edits)).swing, false);
  assert.notDeepEqual(JSON.stringify(perform(now.score)), JSON.stringify(perform(s.score)));
});

test("tempo and swing at once are one decision, also when one mark names both", () => {
  const s = of(tune({ 1: "Moderate swing" })), { edits } = want(s, { start: 90, swing: false }), now = detailsOf(of(s.xml, edits));
  assert.deepEqual([now.start, now.swing], [90, false]);
});

test("a corrected signature is one flat, and the transposed view follows it", () => {
  const s = of(tune()), { edits } = want(s, { keys: [{ measure: 0, fifths: -1, name: "F major" }] });
  assert.deepEqual(edits.map((e) => [e.field, e.after]), [["key-signature", "-1"], ["key", "F major"]]);
  const p: Project = { name: "x", xml: s.xml, reading: null, voices: VOICES, edits, transpose: 2, original: null, extras: {}, notes: [] }, { view } = transposeProject(p)!;
  assert.match(view.xml, /<fifths>1<\/fifths>/);
  const shown = readScore(applyEdits(view.xml, view.edits, VOICES).xml, VOICES).notes.slice(0, 2).map((n) => n.pitch!);
  assert.deepEqual(shown.map((x) => `${x.step}${x.alter}`), ["D0", "C0"]);
  // Back to the old signature: nothing is left in force.
  assert.equal(want(of(s.xml, edits), { keys: [{ measure: 0, fifths: 0, name: "" }] }).edits.filter(isApplied).length, 0);
});
