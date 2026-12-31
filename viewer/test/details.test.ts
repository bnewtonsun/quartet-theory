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
import { readBlocks, writeBlocks } from "../src/songnotes.ts";
import { feelInWords, snapped, swungBeats } from "../src/swing.ts";
import { swingWords } from "../src/signs.ts";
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
  const s = of(tune()), on = want(s, { swing: 2 / 3 }), now = of(s.xml, on.edits);
  assert.deepEqual([on.style, on.tempo, swingWords(detailsOf(now).swing)], [true, false, "Swing"]);
  assert.equal(detailsOf(of(s.xml, want(now, { swing: 0.5 }).edits)).swing, 0.5);
  assert.notDeepEqual(JSON.stringify(perform(now.score)), JSON.stringify(perform(s.score)));
});

test("amounts of swing hold from their place on, beside a speed, and can be taken away", () => {
  const s = of(tune({ 3: "Swing = 80" })), { edits } = want(s, { swing: 0.6, swings: [{ measure: 1, at: 2, share: 0.75 }, { measure: 2, at: 0, share: 5 / 8 }] }), now = of(s.xml, edits), got = detailsOf(now);
  assert.deepEqual([got.swing, got.swings, got.changes], [0.6, [{ measure: 1, at: 2, share: 0.75 }, { measure: 2, at: 0, share: 0.625 }], [{ measure: 2, at: 0, bpm: 80 }]]);
  // Of a beat of 0.75 seconds, the first eighth gets 60 percent.
  const { notes } = perform(now.score, 80), at = (id: string): number => Math.round(1000 * notes.find((n) => n.ids[0] === id)!.start) / 1000;
  assert.equal(at("n1-1"), 0.45);
  assert.ok(Math.abs(at("n2-5") - at("n2-4") - 0.5625) < 0.002);
  const back = detailsOf(of(s.xml, want(now, { swings: got.swings.map((x) => ({ ...x, share: null })) }).edits));
  assert.deepEqual([back.swing, back.swings, back.changes], [0.6, [], [{ measure: 2, at: 0, bpm: 80 }]]);
});

test("swing in words, and how many beats it changes", () => {
  assert.equal(feelInWords(2 / 3), "Triplet · 2:1 · 66.7%");
  assert.equal(feelInWords(0.55), "Light swing · 1.22:1 · 55%");
  assert.deepEqual([snapped(0.604), snapped(0.61), snapped(0.571)], [0.6, 0.61, 4 / 7]);
  const { score } = of(tune());
  assert.equal(swungBeats(score, { measure: 0, at: 0 }), 16);
  assert.equal(swungBeats(score, { measure: 1, at: 1 }, { measure: 2, at: 0 }), 3);
});

test("a person's notes keep their headings, bold words and lists", () => {
  const text = "# Our plan\nSing it **softly** at first\n\n- 2 \\* 3 beats\n\\- not a list\n";
  assert.equal(writeBlocks(readBlocks(text)), text);
  assert.deepEqual(readBlocks(text)[1], { kind: "text", runs: [{ text: "Sing it ", bold: false }, { text: "softly", bold: true }, { text: " at first", bold: false }] });
  assert.equal(writeBlocks([{ kind: "text", runs: [{ text: " ", bold: false }] }]), "");
});

test("tempo and swing at once are one decision, also when one mark names both", () => {
  const s = of(tune({ 1: "Moderate swing" })), { edits } = want(s, { start: 90, swing: 0.5 }), now = detailsOf(of(s.xml, edits));
  assert.deepEqual([now.start, now.swing], [90, 0.5]);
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
