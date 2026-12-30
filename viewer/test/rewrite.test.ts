import assert from "node:assert/strict";
import { test } from "node:test";
import { sample } from "./setup.ts";
import { type Arguments, aboutSong, askedFor, type OpenSong, planChanges, planConfirm, planRewrite } from "../src/assistant.ts";
import type { Analysis, Edit, Reading } from "../src/contract.ts";
import { applyEdits } from "../src/edits.ts";
import { parsePitch, pitchName } from "../src/pitch.ts";
import { findItems, tasks } from "../src/review.ts";
import { fifthsOf, transposed } from "../src/rewrite.ts";
import { readScore, type Score } from "../src/score.ts";

const xml = sample("score.musicxml"), reading = JSON.parse(sample("reading.json")) as Reading, analysis = JSON.parse(sample("analysis.json")) as Analysis;
function song(edits: Edit[] = [], over: Partial<OpenSong> = {}): OpenSong {
  const base = { xml, reading: reading as Reading | null, ...over }, score = readScore(applyEdits(base.xml, edits, reading.voices).xml, reading.voices), items = findItems(score, base.reading, analysis, edits);
  return { code: "abc", title: "Tag", voices: reading.voices, edits, score, analysis, items, tasks: tasks(items, score), credits: reading.text, hasPages: true, selected: null, version: null, ...base };
}
const plan = (s: OpenSong, ...steps: Arguments[]) => planRewrite(s, { song: "abc", version: "lower", reason: "Asked for.", steps }, {});
const line = (score: Score, measure: number, voice: string): string => score.notes.filter((n) => n.measure === measure - 1 && n.voice === voice).map((n) => [n.pitch ? pitchName(n.pitch) : "rest", n.length / score.ticksPerQuarter, n.lyrics[0]?.text].filter(Boolean).join(" ")).join(", ");
const refused = (why: RegExp, ...steps: Arguments[]) => assert.rejects(plan(song(), ...steps), (e: Error) => { assert.match(e.message, /^Nothing was changed\./); assert.match(e.message, why); return true; });

test("a pitch keeps its place in the key when the key moves", () => {
  assert.deepEqual([fifthsOf("Bb major"), fifthsOf("G minor"), fifthsOf("C# major"), fifthsOf("G# major"), fifthsOf("H major")], [-2, -2, 7, null, null]);
  const move = (name: string, fifths: number, semitones: number): string => pitchName(transposed(parsePitch(name), fifths, semitones));
  assert.deepEqual([move("F3", 2, 2), move("A3", 2, 2), move("Bb3", 2, 2), move("B3", 1, 7), move("C4", -5, 1), move("B3", -7, -1), move("F#3", 7, 1)], ["G3", "B3", "C4", "F#4", "Db4", "Bb3", "G3"]);
});

test("a stretch moves to another key, and the key signature comes back after it", async () => {
  const { score, xml: out, said } = await plan(song(), { do: "change_key", from: "2", to: "3", key: "G major" });
  assert.deepEqual([line(score, 2, "T"), line(score, 2, "L")], ["E4 2, F#4 2", "C#4 2 chord, C4 2 once"]);
  assert.equal(line(score, 1, "T"), line(song().score, 1, "T"));
  assert.deepEqual(score.measures.map((m) => m.fifths), [-1, 1, 1, -1]);
  assert.match(said[0], /measures 2 to 3: moved 2 half steps up, now with the key signature of G major/);
  // Back again gives the same notes, and no key signature is printed twice.
  const back = await plan(song([], { xml: out, reading: null }), { do: "change_key", from: "2", to: "3", key: "F major", direction: "down" });
  assert.deepEqual([1, 2, 3, 4].map((m) => line(back.score, m, "R")), [1, 2, 3, 4].map((m) => line(song().score, m, "R")));
  assert.equal(back.xml.match(/<key>/g)!.length, xml.match(/<key>/g)!.length);
});

test("a measure is written anew and keeps the words that are not named", async () => {
  const { score, reading: r } = await plan(song(), { do: "write", measure: "2", singer: "lead", notes: [{ pitch: "A3", length: "2" }, { pitch: "G3", length: "1", word: "now" }, { pitch: "rest", length: "1" }] });
  assert.equal(line(score, 2, "L"), "A3 2 chord, G3 1 now, rest 1");
  assert.deepEqual(Object.keys(r!.notes).sort(), score.notes.filter((n) => n.pitch).map((n) => n.id).sort(), "the reading names every sung note");
  const tied = await plan(song(), { do: "write", measure: "2", singer: "bass", notes: [{ pitch: "C3", length: "4/3", tied: true }, { pitch: "C3", length: "8/3" }] });
  assert.equal(tied.score.notes.find((n) => n.measure === 1 && n.voice === "B")!.tieStart, true);
  await refused(/3 quarter notes long, and the measure has 4/, { do: "write", measure: "2", singer: "lead", notes: [{ pitch: "A3", length: "3" }] });
  await refused(/no note of the same pitch/, { do: "write", measure: "2", singer: "lead", notes: [{ pitch: "A3", length: "2", tied: true }, { pitch: "G3", length: "2" }] });
});

test("singers move by an octave, and measures are added, copied and removed", async () => {
  const low = await plan(song(), { do: "octave", from: "1", to: "2", singers: ["bass"], octaves: 1, from_beat: "3" });
  assert.equal(line(low.score, 1, "B"), line(song().score, 1, "B").replace(/, (\w)(\d)/, (_, n: string, o: string) => `, ${n}${Number(o) + 1}`));
  const more = await plan(song(), { do: "insert", after: "4", copy_from: "1", copy_to: "2" }, { do: "insert", after: "1", count: 2 });
  assert.deepEqual(more.score.measures.map((m) => m.number), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  assert.equal(line(more.score, 7, "L"), line(song().score, 1, "L"));
  assert.equal(line(more.score, 2, "L"), "rest 4");
  assert.equal(new Set(more.score.notes.map((n) => n.id)).size, more.score.notes.length);
  const less = await plan(song(), { do: "remove", from: "1", to: "1" });
  assert.deepEqual(less.score.measures.map((m) => [m.number, m.fifths, m.expected / less.score.ticksPerQuarter]), [["1", -1, 4], ["2", -1, 4], ["3", -1, 4]]);
  await refused(/remove the whole song/, { do: "remove", from: "1", to: "4" });
  await refused(/removed that measure/, { do: "remove", from: "2" }, { do: "octave", from: "2", octaves: 1 });
  await refused(/does not know the step/, { do: "improve" });
});

test("open doubts go along, and settled ones and the page don't", async () => {
  const open = await plan(song(), { do: "octave", from: "1", singers: ["tenor"], octaves: 1 });
  assert.ok(open.reading!.issues.some((i) => i.noteIds.includes("n3R")));
  assert.ok(Object.values(open.reading!.notes).every((n) => !n.box && !n.page));
  assert.equal(open.version.madeFrom.doubtful, 1);
  const moved = await plan(song(), { do: "change_key", from: "1", to: "4", key: "G major" });
  assert.match(moved.reading!.issues.find((i) => i.noteIds.includes("n3R"))!.message, /was doubtful in the song/);
  const right = song(planConfirm(song(), { song: "abc", notes: ["n3R"], reason: "The page shows F." }, "Claude", () => true));
  assert.equal(right.tasks.length, 0);
  assert.ok(right.edits.every((e) => e.by?.kind === "ai" && e.op === "confirm"));
  assert.ok(!(await plan(right, { do: "octave", from: "1", singers: ["tenor"], octaves: 1 })).reading!.issues.some((i) => i.noteIds.includes("n3R")));
  assert.match(aboutSong(song([], { version: open.version, title: open.title })), /rewritten version, "lower", made from "Tag"\. Asked for\. 1 doubtful places/);
});

test("a doubt is only settled after a look at the page", () => {
  const ask = { song: "abc", notes: ["n3R"], reason: "x" };
  assert.throws(() => planConfirm(song(), ask, "Claude", () => false), /Look at measure 2 with show_page first/);
  assert.throws(() => planConfirm(song([], { hasPages: false }), ask, "Claude", () => true), /only the person can settle/);
  assert.throws(() => planConfirm(song(), { ...ask, notes: ["n1L"] }, "Claude", () => true), /is not doubtful/);
});

test("a new version still tells what was asked for before it was made", async () => {
  const swapped = planChanges(song(), { song: "abc", reason: "Swap them.", changes: [{ do: "swap", measure: "2", singer: "lead", with: "bari" }] }, "Claude", () => true).edits;
  const made = await plan(song(swapped, { transposed: { how: "up 2 half steps", from: "F major" } }), { do: "octave", from: "4", singers: ["bass"], octaves: -1 });
  const next = song(made.edits, { xml: made.xml, reading: made.reading, version: made.version });
  assert.deepEqual(askedFor(next).map((c) => c.reason), ["Swap them.", "Transposed up 2 half steps from F major.", "Asked for."]);
  const again = await plan(next, { do: "octave", from: "4", singers: ["bass"], octaves: 1 });
  assert.deepEqual([again.version.carried!.length, again.version.changes.length], [2, 2]);
  assert.equal((await plan(song(), { do: "octave", from: "4", singers: ["bass"], octaves: -1 })).version.carried, undefined);
});
