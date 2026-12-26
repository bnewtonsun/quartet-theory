import assert from "node:assert/strict";
import { test } from "node:test";
import "./setup.ts";
import { applyEdits } from "../src/edits.ts";
import { flipped, forDrawing } from "../src/engrave.ts";
import { perform } from "../src/performance.ts";
import { decide } from "../src/review.ts";
import { readScore } from "../src/score.ts";
import { kids, parseXml } from "../src/xml.ts";

const voices = [{ id: "T", name: "Tenor", part: "P1", voice: "1" }, { id: "L", name: "Lead", part: "P1", voice: "2" }];
const TYPES: Record<string, [string, number]> = { h: ["half", 48], q: ["quarter", 24], e: ["eighth", 12], s: ["16th", 6] };
/** Notes such as "q" and "e.", with "3" for one of a triplet, "5" for one of a quintuplet, "[" and "]" for marks in the file and "-" for a gap. */
const line = (voice: number, words: string): string => words.split(" ").map((w, i) => {
  const [type, plain] = TYPES[w.replace(/[[\]\-.35]/g, "")], dot = w.includes("."), three = w.includes("3"), five = w.includes("5");
  const length = plain * (dot ? 1.5 : 1) * (three ? 2 / 3 : five ? 4 / 5 : 1);
  if (w.includes("-")) return `<forward><duration>${length}</duration></forward>`;
  const ratio = three ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : five ? "<time-modification><actual-notes>5</actual-notes><normal-notes>4</normal-notes></time-modification>" : "";
  const marks = [w.includes("[") ? '<tuplet type="start"/>' : "", w.includes("]") ? '<tuplet type="stop"/>' : ""].join("");
  return `<note id="v${voice}n${i + 1}"><pitch><step>${voice === 1 ? "E" : "B"}</step><octave>${voice === 1 ? 4 : 3}</octave></pitch><duration>${length}</duration><voice>${voice}</voice><type>${type}</type>${dot ? "<dot/>" : ""}${ratio}${marks ? `<notations>${marks}</notations>` : ""}</note>`;
}).join("");
const song = (upper: string, lower?: string): string => `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1"><measure number="1" id="m1"><attributes><divisions>24</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${line(1, upper)}${lower ? `<backup><duration>96</duration></backup>${line(2, lower)}` : ""}</measure></part></score-partwise>`;
/** The first and last note of each bracket. */
function brackets(xml: string): string[] {
  const out: string[] = [], open = new Map<string, string>();
  for (const n of Array.from(parseXml(forDrawing(xml, [])).getElementsByTagName("note"))) {
    const id = n.getAttribute("id")!, voice = id.slice(0, 2);
    for (const all of kids(n, "notations")) for (const t of kids(all, "tuplet")) {
      if (t.getAttribute("type") === "start") open.set(voice, `${id}${t.getAttribute("placement") ? ` ${t.getAttribute("placement")}` : ""}`);
      else { out.push(`${open.get(voice)} to ${id}`); open.delete(voice); }
    }
  }
  assert.equal(open.size, 0);
  return out;
}

test("each triplet gets one bracket, whatever notes fill it", () => {
  assert.deepEqual(brackets(song("q3 q3 q3 q3 q3 q3")), ["v1n1 to v1n3", "v1n4 to v1n6"]);
  assert.deepEqual(brackets(song("h3 q3 q3 h3")), ["v1n1 to v1n2", "v1n3 to v1n4"]);
  assert.deepEqual(brackets(song("e3 e3 e3 q3 e3 q h")), ["v1n1 to v1n3", "v1n4 to v1n5"]);
  assert.deepEqual(brackets(song("e.3 s3 e3 q h")), ["v1n1 to v1n3"]);
  assert.deepEqual(brackets(song("s5 s5 s5 s5 s5 q h")), ["v1n1 to v1n5"]);
  assert.deepEqual(brackets(song("q q h")), []);
});

test("both singers on a staff can have triplets at once", () => {
  assert.deepEqual(brackets(song("q3 q3 q3 h", "h3 q3 q3 q3 q3")), ["v1n1 above to v1n3", "v2n1 below to v2n2", "v2n3 below to v2n5"]);
});

test("a triplet with a missed note still has its bracket", () => {
  assert.deepEqual(brackets(song("h q3 q3- q3")), ["v1n2 to v1n4"]);
  assert.deepEqual(brackets(song("q q3 q3 h")), ["v1n2 to v1n3"]);
});

test("marks in the file stay, unless they no longer fit", () => {
  assert.deepEqual(brackets(song("[e3 e3 e3 e3 e3 e3] h")), ["v1n1 to v1n6"]);
  assert.deepEqual(brackets(song("[q3 q3 q3 h")), ["v1n1 to v1n3"]);
  assert.deepEqual(brackets(song("[q q q] q")), []);
});

test("notes that a person makes into a triplet get a bracket, and are played as one", () => {
  const xml = song("q q q q"), score = readScore(xml, voices);
  const edits = ["v1n2", "v1n3", "v1n4"].reduce((all, id) => decide(score, all, id, { field: "duration", value: "2/3" }), [] as ReturnType<typeof decide>);
  const { xml: changed, skipped } = applyEdits(xml, edits, voices);
  assert.deepEqual(skipped, []);
  assert.deepEqual(brackets(changed), ["v1n2 to v1n4"]);
  const after = readScore(changed, voices), at = after.notes.map((n) => n.start / after.ticksPerQuarter);
  assert.deepEqual(at.map((t) => Number(t.toFixed(4))), [0, 1, 1.6667, 2.3333]);
  const played = perform(after, 60).notes; // a quarter note lasts a second
  assert.deepEqual(played.map((n) => [Number(n.start.toFixed(3)), Number(n.length.toFixed(3))]), [[0, 1], [1, 0.667], [1.667, 0.667], [2.333, 0.667]]);
});

test("a sign is turned over for the PDF without a transform", () => {
  assert.equal(flipped("M 161 326 Q 255 -32.5 0 0 V 5 H 7 Z"), "M 161 -326 Q 255 32.5 0 0 V -5 H 7 Z");
  assert.equal(flipped("M 0 0 a 1 1 0 0 1 2 2"), null);
});
