import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { shaped } from "../src/balance.ts";
import type { Edit, Reading } from "../src/contract.ts";
import { applyEdits, openProposals } from "../src/edits.ts";
import { perform } from "../src/performance.ts";
import { decideMark, decideSigns, describe, orderInWords } from "../src/review.ts";
import { readScore, type Score } from "../src/score.ts";
import { type Bar, isKnown, loudness, mainSpeed, type Mark, paces, playOrder, stress } from "../src/signs.ts";
import { sample } from "./setup.ts";

const xml = sample("score.musicxml"), voices = (JSON.parse(sample("reading.json")) as Reading).voices;
type Printed = [number, string][];
interface Case { what: string; bpm: number; bars: { cut?: boolean; compound?: boolean; marks?: Printed; lower?: Printed; held?: number[]; onsets?: number[] }[]; speeds?: Printed; last?: number[]; upper?: number[][]; lower?: number[][] }
const cases = JSON.parse(readFileSync(new URL("../../contract/performance-cases.json", import.meta.url), "utf8")) as { order: { signs: string[]; sung: number[] }[]; pace: Case[]; loudness: Case[]; stress: Case };
const bars = (c: Case): Bar[] => c.bars.map((b, i) => {
  const on = (part: string, all: Printed = []): Mark[] => all.map(([at, text]) => ({ at, part, text }));
  return { at: 4 * i, size: 4, cut: b.cut ?? false, compound: b.compound, marks: [...on("P1", b.marks), ...on("P2", b.lower)], held: b.held ?? [], onsets: b.onsets ?? [0, 1, 2, 3] };
});

test("the shared cases: order, speed and loudness", () => {
  for (const c of cases.order) assert.deepEqual(playOrder(c.signs.map((s) => s.split(" ").filter(Boolean))), c.sung, c.signs.join(" | "));
  for (const c of cases.pace) {
    const got = paces(bars(c), mainSpeed(bars(c), c.bpm));
    if (c.last) assert.deepEqual(got.at(-1), c.last, c.what); else assert.deepEqual(got, c.speeds, c.what);
  }
  for (const c of cases.loudness) for (const [part, name] of [["P1", "upper"], ["P2", "lower"]] as const) if (c[name]) assert.deepEqual(loudness(bars(c), part), c[name], c.what);
  assert.deepEqual(stress(bars(cases.stress), "P1"), cases.stress.upper);
  assert.ok(isKnown("poco rit.") && isKnown("mf") && !isKnown("Chorus 2"));
});

const read = (edits: Edit[]): Score => { const r = applyEdits(xml, edits, voices); assert.deepEqual(r.skipped, []); return readScore(r.xml, voices); };
const plain = read([]);

test("a person puts the signs for the order of singing right", () => {
  let edits = decideSigns(plain, [], 1, ["segno"]);
  edits = decideSigns(read(edits), edits, 2, ["dal-segno"]);
  edits = decideSigns(read(edits), edits, 1, ["to-coda", "segno"]);
  edits = decideSigns(read(edits), edits, 3, ["coda"]);
  const s = read(edits);
  assert.deepEqual(s.measures.map((m) => m.signs), [[], ["segno", "to-coda"], ["dal-segno"], ["coda"]]);
  assert.equal(orderInWords(s), "1 to 3, 2, 4");
  assert.deepEqual(read(decideSigns(s, edits, 1, [])).measures[1].signs, []);
  assert.equal(describe(edits[2], s, () => ""), "Order of singing at measure 2: the sign (segno) stands here, from here to the coda");
  assert.equal(applyEdits(xml, [edits[2]], voices).skipped.length, 1); // it was made for a measure with another sign
});

test("repeats and endings over several measures", () => {
  let edits: Edit[] = [];
  for (const [i, signs] of [[1, ["ending-1"]], [2, ["ending-1", "repeat-end"]], [3, ["ending-2"]]] as [number, string[]][]) edits = decideSigns(read(edits), edits, i, signs);
  const s = read(edits);
  assert.deepEqual(s.measures.map((m) => m.signs.join(" ")), ["", "ending-1", "ending-1 repeat-end", "ending-2"]);
  assert.equal(orderInWords(s), "1 to 3, 1, 4");
  assert.deepEqual(read(decideSigns(s, edits, 2, ["ending-1", "repeat-end-3"])).measures[2].signs, ["ending-1", "repeat-end-3"]);
  assert.deepEqual(read(decideSigns(s, edits, 1, [])).measures.map((m) => m.signs.join(" ")), ["", "", "ending-1 repeat-end", "ending-2"]);
});

test("marks are added, changed and removed, and change what is heard", () => {
  let edits = decideMark(plain, [], 1, 2, "", "rit.");
  assert.deepEqual(read(edits).measures[1].marks, [{ at: 2, part: "P1", text: "rit." }]);
  assert.ok(perform(read(edits), 60).duration > 16.5);
  assert.equal(perform(read(edits), 60, false).duration, 16);
  assert.equal(describe(edits[0], plain, () => ""), "Measure 2, beat 3: “rit.” is printed");
  edits = decideMark(plain, edits, 1, 2, "rit.", "f");
  const loud = perform(read(edits), 60).notes, early = loud.find((n) => n.start < 1)!, late = loud.find((n) => n.start > 9)!;
  assert.deepEqual([early.marked, late.marked], [undefined, [{ at: 0, db: 3 }]]);
  const heard = shaped(loud);
  assert.deepEqual([heard.find((n) => n.ids[0] === early.ids[0])!.level, heard.find((n) => n.ids[0] === late.ids[0])!.level], [-3, 0]);
  assert.deepEqual(read(decideMark(plain, edits, 1, 2, "f", "")).measures[1].marks, []);
  assert.equal(applyEdits(xml, decideMark(plain, [], 1, 2, "", "Chorus"), voices).skipped.length, 1);
});

test("a hairpin is added as two marks and written as a wedge", () => {
  let edits = decideMark(plain, [], 1, 0, "", "crescendo hairpin");
  edits = decideMark(read(edits), edits, 1, 2, "", "hairpin ends");
  assert.deepEqual(read(edits).measures[1].marks.map((m) => [m.at, m.text]), [[0, "crescendo hairpin"], [2, "hairpin ends"]]);
  for (const type of ["crescendo", "stop"]) assert.ok(applyEdits(xml, edits, voices).xml.includes(`<wedge type="${type}"/>`));
});

test("an answer about a measure's signs settles the suggestion", () => {
  const ai: Edit = { ...decideSigns(plain, [], 1, ["segno"])[0], id: "a1", status: "proposed", by: { kind: "ai", name: "m" } };
  assert.equal(openProposals([ai]).length, 1);
  assert.equal(openProposals(decideSigns(plain, [ai], 1, [])).length, 0);
});

test("accents, staccato, slides and small notes are heard", () => {
  const at = (id: string, more: string): (x: string) => string => (x) => x.replace(new RegExp(`(id="${id}">.*?<stem>\\w+</stem>)`), `$1<notations>${more}</notations>`);
  const with4 = at("n3T", "<articulations><staccato/></articulations>")(at("n1T", '<articulations><accent/></articulations><slide type="start"/>')(xml))
    .replace('<note id="n4T">', '<note><grace/><pitch><step>B</step><octave>3</octave></pitch><voice>1</voice></note><note id="n4T">');
  const s = readScore(with4, voices), p = perform(s, 60), find = (id: string) => p.notes.find((n) => n.ids[0] === id)!;
  assert.equal(find("n1T").slideTo, find("n2T").midi);
  assert.deepEqual(find("n1T").marked, [{ at: 0, db: 3 }]);
  const heard = shaped(p.notes), small = heard.find((n) => !n.ids.length)!;
  assert.equal(heard.find((n) => n.ids[0] === "n3T")!.length, find("n3T").length / 2);
  assert.ok(small.midi === 59 && Math.abs(small.start + small.length - find("n4T").start) < 1e-9);
});
