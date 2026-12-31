import assert from "node:assert/strict";
import { test } from "node:test";
import { sample } from "./setup.ts";
import { aboutSong, type Arguments, askedFor, changesBy, explainChord, listChanges, listDoubts, type OpenSong, placesOf, planChanges, planUndo, readMeasures } from "../src/assistant.ts";
import { type Analysis, correctionsVersion, type Edit, type Reading } from "../src/contract.ts";
import { applyEdits, decisions } from "../src/edits.ts";
import { pitchName } from "../src/pitch.ts";
import { findItems, tasks } from "../src/review.ts";
import { readScore } from "../src/score.ts";

const xml = sample("score.musicxml"), reading = JSON.parse(sample("reading.json")) as Reading, analysis = JSON.parse(sample("analysis.json")) as Analysis;
const song = (edits: Edit[] = []): OpenSong => {
  const score = readScore(applyEdits(xml, edits, reading.voices).xml, reading.voices), items = findItems(score, reading, analysis, edits);
  return { code: "abc", title: "Tag", xml, voices: reading.voices, edits, reading, score, analysis, items, tasks: tasks(items, score), credits: reading.text, hasPages: true, selected: null, version: null };
};
const known = (name: string): boolean => /^[A-G][b#]?(7|m|m7)?$/.test(name);
const plan = (s: OpenSong, ...changes: Arguments[]) => planChanges(s, { song: "abc", reason: "Asked for.", changes }, "Claude", known);
/** What a singer has in a measure, such as "C4 2 that". */
const line = (s: OpenSong, measure: number, voice: string): string[] => s.score.notes.filter((n) => n.measure === measure - 1 && n.voice === voice).map((n) => [n.pitch ? pitchName(n.pitch) : "rest", n.length / s.score.ticksPerQuarter, n.lyrics[0]?.text].filter(Boolean).join(" "));
const refused = (s: OpenSong, why: RegExp, ...changes: Arguments[]): void => { assert.throws(() => plan(s, ...changes), (e: Error) => { assert.match(e.message, /^Nothing was changed\./); assert.match(e.message, why); return true; }); };

test("the song, its measures, chords and doubts can be read", () => {
  const s = song();
  assert.match(aboutSong(s), /Title: "Tag"\nSong code: abc[^]*Singers: Tenor, Lead, Baritone, Bass\nMeasures: 1 to 4[^]*Keys: F major from measure 1[^]*wait for an answer: 1/);
  const text = readMeasures(s, [1]);
  assert.match(text, /^Measure 2, 4 quarter notes\n {2}Chords: beat 1 G7, beat 3 C7\n {2}Tenor: \[n3T\] beat 1 D4 length 2 \| \[n4T\] beat 3 E4 length 2/);
  assert.match(text, /\[n3R\] beat 1 F3 length 2 [^|]*DOUBTFUL/);
  assert.match(listDoubts(s), /Measure 2, Baritone: \[n3R\] F3\. .*could be F or E.*Could be: pitch E3 \(the reader's other guess\)/i);
  assert.match(explainChord(s, { measure: "1", beat: "3.5" }), /^Measure 1, beat 3: D7, 98% sure[^]*Baritone: F#3, 3 \[n2R\]/);
  assert.throws(() => explainChord(s, { measure: "9" }), /no measure 9. It goes from 1 to 4/);
  assert.throws(() => explainChord(s, { measure: "1", beat: "6" }), /no beat 6/);
  assert.deepEqual(placesOf(s, [0, 1]).map((p) => [p.page, p.measures]), [[1, ["1", "2"]]]);
});

test("a change is the person's own, says who made it, and is undone as a whole", () => {
  const { edits, name } = plan(song(), { do: "pitch", note: "n1L", pitch: "Ab3" }, { do: "word", note: "n1L", word: "Sing" }), s = song(edits);
  assert.deepEqual(line(s, 1, "L"), ["Ab3 2 Sing", "A3 2 that"]);
  assert.ok(edits.every((e) => e.by?.kind === "person" && e.by.through === "Claude" && e.group === name && e.reason === "Asked for."));
  assert.equal(decisions(edits, "n1L").length, 2);
  assert.deepEqual([correctionsVersion(edits), correctionsVersion([])], ["0.22", "0.12"]);
  assert.match(listChanges(s), new RegExp(`^${name}: Asked for\\. measure 1, Lead: A3 becomes A♭3; measure 1, Lead: the word is “Sing”`));
  const back = planUndo(s, { song: "abc", change: name }).edits;
  assert.deepEqual(line(song(back), 1, "L"), ["A3 2 Ring", "A3 2 that"]);
  assert.equal(changesBy(back)[0].standing, false);
  assert.throws(() => planUndo(song(back), { song: "abc", change: name }), /undone already/);
});

test("a later correction on the same note has to be undone first, and the person's own ones can't be", () => {
  const first = plan(song(), { do: "pitch", note: "n1L", pitch: "Ab3" }), second = plan(song(first.edits), { do: "pitch", note: "n1L", pitch: "G3" });
  assert.throws(() => planUndo(song(second.edits), { song: "abc", change: first.name }), /builds on this one/);
  const own: Edit = { id: "p1", op: "set", noteId: "n1L", field: "pitch", before: "A3", after: "G3", by: { kind: "person" } };
  assert.throws(() => planUndo(song([own]), { song: "abc", change: "p1" }), /no change p1 by Claude/);
});

test("lead and baritone swap a measure or a part of it, and keep their words", () => {
  const whole = song(plan(song(), { do: "swap", measure: "2", singer: "lead", with: "bari" }).edits);
  assert.deepEqual([line(whole, 2, "L"), line(whole, 2, "R")], [["F3 2 chord", "G3 2 once"], ["B3 2", "Bb3 2"]]);
  assert.match(listChanges(whole), /measure 2, Lead to Baritone: 2 notes; measure 2, Baritone to Lead: 2 notes$/);
  const part = song(plan(song(), { do: "word", note: "n3R", word: "ooh" }, { do: "swap", measure: "2", singer: "R", with: "Lead", to_beat: "3" }).edits);
  assert.deepEqual([line(part, 2, "L"), line(part, 2, "R")], [["F3 2 chord", "Bb3 2 once"], ["B3 2 ooh", "G3 2"]]);
  refused(song(), /held across the edge/, { do: "swap", measure: "2", singer: "lead", with: "bari", from_beat: "2" });
  refused(song(), /two different singers/, { do: "swap", measure: "2", singer: "lead", with: "lead" });
});

test("a tie between notes that swap together stays", () => {
  const tied = song(plan(song(), { do: "pitch", note: "n4R", pitch: "F3" }, { do: "tie", note: "n3R", tied: true }).edits);
  assert.equal(tied.score.notes.find((n) => n.id === "n3R")!.tieStart, true);
  const s = song(plan(tied, { do: "swap", measure: "2", singer: "lead", with: "bari" }).edits), n = s.score.notes.find((x) => x.id === "n3R")!;
  assert.deepEqual([n.voice, n.tieStart], ["L", true]);
});

test("changes in one call can build on each other", () => {
  const s = song(plan(song(), { do: "length", note: "n1T", length: "1" }, { do: "add", measure: "1", singer: "tenor", beat: "2", length: "1", pitch: "D4", word: "a" }, { do: "length", note: "n2T", length: "2" }).edits);
  assert.deepEqual(line(s, 1, "T"), ["C4 1", "D4 1 a", "C4 2"]);
  const thirds = song(plan(song(), { do: "length", note: "n1B", length: "0.667" }, { do: "add", measure: "1", singer: "bass", beat: "1.667", length: "4/3", pitch: "G2" }).edits);
  assert.deepEqual(line(thirds, 1, "B").map((x) => x.split(" ")[0]), ["F2", "G2", "D3"]);
});

test("nothing is changed when one part does not fit", () => {
  const s = song();
  refused(s, /tenor would have 3 instead of 4 quarter notes in measure 1/, { do: "length", note: "n1T", length: "1" });
  refused(s, /Change 2 \(pitch\).*"H3" is not a pitch/, { do: "pitch", note: "n1T", pitch: "D4" }, { do: "pitch", note: "n1L", pitch: "H3" });
  refused(s, /no note n99/, { do: "remove", note: "n99" });
  refused(s, /nothing to tie it to/, { do: "tie", note: "n1L", tied: true }, { do: "pitch", note: "n2L", pitch: "B3" });
  refused(s, /middle of another note/, { do: "add", measure: "1", singer: "bass", beat: "2", length: "1", pitch: "G2" });
  refused(s, /The bass would have 6 instead of 4/, { do: "add", measure: "1", singer: "bass", beat: "1", length: "2", pitch: "G2" });
  refused(s, /in a call of their own/, { do: "chord", measure: "1", name: "C7" }, { do: "pitch", note: "n1L", pitch: "Bb3" });
  refused(s, /does not know a chord/, { do: "chord", measure: "1", name: "Hello" });
  refused(s, /does not know the change "transpose"/, { do: "transpose" });
  assert.throws(() => plan(s, { do: "pitch", note: "n1L", pitch: "A3" }), /like that already/);
  assert.throws(() => planChanges(s, { song: "old", reason: "x", changes: [{ do: "remove", note: "n1L" }] }, "Claude", known), /Another song is open/);
  assert.deepEqual(s.edits, []);
});

test("chord names, keys and marks", () => {
  const [name] = plan(song(), { do: "chord", measure: "3", beat: "2", name: "C7" }).fresh;
  assert.deepEqual([name.at, name.duration, name.before, name.after], [{ measureId: "m3", offset: "0" }, "4", "Gb7", "C7"]);
  const [key] = plan(song(), { do: "key", measure: "3", name: "Bb major" }).fresh;
  assert.deepEqual([key.before, key.after], ["F major", "Bb major"]);
  const s = song(plan(song(), { do: "mark", measure: "4", now: "rit." }).edits);
  assert.throws(() => plan(s, { do: "mark", measure: "4", now: "rit." }), /like that already/);
  assert.deepEqual(s.score.measures[3].marks.map((m) => m.text), ["rit."]);
  assert.deepEqual(song(plan(s, { do: "mark", measure: "4", was: "rit." }).edits).score.measures[3].marks, []);
  refused(s, /does not know what "wobbly" does/, { do: "mark", measure: "4", now: "wobbly" });
});

test("what differs from the original on purpose is what the person asked for, not a correction or a name", () => {
  const own: Edit[] = [{ id: "p1", op: "set", noteId: "n1L", field: "pitch", before: "A3", after: "G3", by: { kind: "person" } }, { id: "c1", op: "set", noteId: "n1T", field: "lyric", before: "", after: "Oh", by: { kind: "ai", name: "Claude" } }];
  assert.deepEqual(askedFor(song(own)), []);
  const named = plan(song(own), { do: "chord", measure: "2", name: "Dm" }).edits;
  assert.deepEqual(askedFor(song(named)), []);
  const swapped = plan(song(named), { do: "swap", measure: "2", singer: "lead", with: "bari" });
  assert.deepEqual(askedFor(song(swapped.edits)), [{ reason: "Asked for.", steps: ["measure 2, Lead to Baritone: 2 notes", "measure 2, Baritone to Lead: 2 notes"] }]);
  assert.deepEqual(askedFor(song(planUndo(song(swapped.edits), { song: "abc", change: swapped.name }).edits)), []);
});
