import assert from "node:assert/strict";
import { test } from "node:test";
import { sample } from "./setup.ts";
import { namedMeasures } from "../src/check.ts";
import type { Edit, Reading } from "../src/contract.ts";
import { applyEdits, openProposals } from "../src/edits.ts";
import { forDrawing } from "../src/engrave.ts";
import { writeMidi } from "../src/midi.ts";
import { perform } from "../src/performance.ts";
import { parsePitch, pitchName, pretty, spokenPitch, stepBy } from "../src/pitch.ts";
import { adopt, excerpt, readScore, tiedWith } from "../src/score.ts";
import { speakable } from "../src/speech.ts";

const xml = sample("score.musicxml");
const voices = (JSON.parse(sample("reading.json")) as Reading).voices;
const pitchOf = (x: string, id: string): string => pitchName(readScore(x, voices).notes.find((n) => n.id === id)!.pitch!);
const edit = (e: Partial<Edit>): Edit => ({ id: "e", op: "set", ...e });

test("names", () => {
  assert.equal(pretty("Bb7"), "B♭7");
  assert.equal(pretty("F#m7b5"), "F♯m7♭5");
  assert.equal(pretty("bb7"), "♭♭7");
  assert.equal(spokenPitch("Gb2"), "G flat");
  assert.equal(speakable("Gb7 stands in for C7 and slides to F."), "G flat seventh stands in for C seventh and slides to F.");
  assert.equal(speakable("A barbershop seventh on D, then Ebm and F#m7b5."), "A barbershop seventh on D, then E flat minor and F sharp half-diminished seventh.");
  assert.equal(pitchName(stepBy(parsePitch("A3"), 1, -1)), "Bb3");
  assert.equal(pitchName(stepBy(parsePitch("C4"), -1, 0)), "B3");
});

test("the sample score is read as the contract describes it", () => {
  const s = readScore(xml, voices);
  assert.equal(s.measures.length, 4);
  assert.equal(s.notes.length, 24);
  assert.deepEqual(s.notes.filter((n) => n.start === 0).map((n) => n.voice).sort(), ["B", "L", "R", "T"]);
});

test("a changed pitch gets the accidental it needs and leaves the original alone", () => {
  const out = applyEdits(xml, [edit({ noteId: "n1L", field: "pitch", before: "A3", after: "Ab3" })], voices);
  assert.deepEqual(out.skipped, []);
  assert.equal(pitchOf(out.xml, "n1L"), "Ab3");
  assert.equal(pitchOf(xml, "n1L"), "A3");
  assert.match(out.xml, /id="n1L".*?<accidental>flat<\/accidental>/);
  assert.match(out.xml, /id="n2L">(?:(?!<\/note>).)*<accidental>natural<\/accidental>/); // the A after it goes back
});

test("undone, proposed and confirming edits change nothing", () => {
  const same = applyEdits(xml, [edit({ op: "confirm", noteId: "n1L", field: "pitch" }), edit({ noteId: "n1L", field: "pitch", after: "Ab3", status: "undone" }), edit({ noteId: "n1L", field: "pitch", after: "G3", status: "proposed" })], voices);
  assert.equal(same.xml, xml);
});

test("a changed length moves the rest of its voice only", () => {
  const out = readScore(applyEdits(xml, [edit({ noteId: "n1T", field: "duration", after: "1" })], voices).xml, voices);
  const at = (id: string): number => out.notes.find((n) => n.id === id)!.start / out.ticksPerQuarter;
  assert.equal(at("n2T"), 1);
  assert.equal(at("n1L"), 0);
  assert.equal(at("n2L"), 2);
  assert.equal(at("n3T"), 4);
});

test("a deleted note becomes a rest, and edits that cannot work are reported", () => {
  const out = applyEdits(xml, [edit({ op: "delete", noteId: "n1T" }), edit({ op: "insert", noteId: "new" }), edit({ noteId: "n2T", field: "voice", after: "X" }), edit({ noteId: "n99", field: "pitch", after: "C4" })], voices);
  assert.equal(readScore(out.xml, voices).notes.find((n) => n.id === "n1T")!.pitch, null);
  assert.equal(out.skipped.length, 3);
});

const line = (x: string, voice: string, measure: number): string => {
  const s = readScore(x, voices), from = s.measures[measure].start;
  return s.notes.filter((n) => n.voice === voice && n.measure === measure).map((n) => `${(n.start - from) / s.ticksPerQuarter}:${n.pitch ? pitchName(n.pitch) : "-"}:${n.length / s.ticksPerQuarter}`).join(" ");
};
const add = (offset: string, duration: string, more: Partial<Edit> = {}): Edit => edit({ op: "insert", noteId: "new", at: { measureId: "m1", offset }, duration, voice: "T", after: "Eb4", ...more });

test("an added note takes the place of rests", () => {
  const out = applyEdits(xml, [edit({ op: "delete", noteId: "n2T" }), add("3", "1/2")], voices);
  assert.deepEqual(out.skipped, []);
  assert.equal(line(out.xml, "T", 0), "0:C4:2 2:-:1 3:Eb4:0.5 3.5:-:0.5");
  assert.equal(line(out.xml, "L", 0), line(xml, "L", 0));
  assert.equal(line(out.xml, "T", 1), line(xml, "T", 1));
  assert.match(out.xml, /<note id="new">(?:(?!<\/note>).)*<accidental>flat/);
});

test("an added note pushes later notes only as far as it has to, and cannot start inside one", () => {
  const short = edit({ id: "s", noteId: "n2T", field: "duration", after: "1" });
  assert.equal(line(applyEdits(xml, [short, add("2", "1")], voices).xml, "T", 0), "0:C4:2 2:Eb4:1 3:C4:1");
  assert.match(applyEdits(xml, [add("1", "1")], voices).skipped[0].why, /middle of another note/);
});

test("notes struck together change length together and leave the other singer alone", () => {
  const pair = xml.replace(/(<note id="n1T">)(.*?<\/note>)/, '$1$2<note id="n1U"><chord/>$2');
  const longer = edit({ noteId: "n1U", field: "duration", after: "1" });
  for (const edits of [[longer], [longer, edit({ op: "delete", noteId: "n2T" }), add("3", "1")]]) {
    const out = applyEdits(pair, edits, voices);
    assert.match(line(out.xml, "T", 0), /^0:C4:1 0:C4:1 /);
    assert.equal(line(out.xml, "L", 0), line(xml, "L", 0));
  }
});

test("two singers can swap notes across the staffs", () => {
  const out = applyEdits(xml, [edit({ noteId: "n1L", field: "voice", after: "R" }), edit({ noteId: "n1R", field: "voice", after: "L" })], voices);
  assert.deepEqual(out.skipped, []);
  assert.equal(line(out.xml, "L", 0).split(" ")[0], line(xml, "R", 0).split(" ")[0]);
  assert.equal(line(out.xml, "R", 0).split(" ")[0], line(xml, "L", 0).split(" ")[0]);
});

test("a triplet fits even when the file counts in whole quarter notes", () => {
  const out = applyEdits(xml, [edit({ op: "delete", noteId: "n2T" }), add("2", "2/3")], voices);
  assert.match(line(out.xml, "T", 0), /^0:C4:2 2:Eb4:0\.666/);
  assert.equal(readScore(out.xml, voices).measures[1].start / readScore(out.xml, voices).ticksPerQuarter, 4);
});

test("a proposal closes when a person decides on that note", () => {
  const second = edit({ id: "b", noteId: "n1L", field: "lyric", verse: 2, after: "x", status: "proposed", by: { kind: "ai", name: "m" } });
  assert.equal(openProposals([second, edit({ noteId: "n1L", field: "lyric", after: "y" })]).length, 1);
  assert.equal(openProposals([second, edit({ noteId: "n1L", field: "lyric", verse: 2, after: "y" })]).length, 0);
  const ai = edit({ id: "a", noteId: "n1T", field: "pitch", after: "D4", status: "proposed", by: { kind: "ai", name: "m" } });
  assert.equal(openProposals([ai]).length, 1);
  assert.equal(openProposals([ai, edit({ op: "confirm", noteId: "n1T", field: "pitch" })]).length, 0);
  assert.equal(openProposals([ai, edit({ op: "confirm", noteId: "n1T", field: "pitch", status: "undone" })]).length, 1);
});

test("ties join, fermatas are held, and the performance adds up", () => {
  const s = readScore(xml, voices);
  assert.equal(perform(s, 60).duration, 16);
  const tied = xml.replace(/(id="n1T">.*?<duration>2<\/duration>)/, '$1<tie type="start"/>').replace(/(id="n2T">.*?<duration>2<\/duration>)/, '$1<tie type="stop"/>');
  const t = readScore(tied, voices);
  const p = perform(t, 60);
  assert.equal(p.notes.length, 23);
  assert.deepEqual(p.notes.find((n) => n.ids[0] === "n1T")!.ids, ["n1T", "n2T"]);
  assert.equal(tiedWith(t, t.notes.find((n) => n.id === "n2T")!).length, 2);
  const held = readScore(xml.replace(/(id="n6T">.*?<stem>up<\/stem>)/, "$1<notations><fermata/></notations>"), voices);
  assert.ok(perform(held, 60).duration > 18);
});

test("each time through sings its own verse, and words printed once serve every time", () => {
  const both = applyEdits(xml, [edit({ noteId: "n1L", field: "lyric", verse: 2, after: "Sing" }), edit({ noteId: "n2T", field: "lyric", verse: 2, after: "la" })], voices);
  assert.deepEqual(both.skipped, []);
  const twice = readScore(both.xml.replace(/(<measure[^>]*id="m2".*?)<\/measure>/, '$1<barline location="right"><repeat direction="backward"/></barline></measure>'), voices);
  const sung = (voice: string): string[] => perform(twice, 60).notes.filter((n) => n.voice === voice).map((n) => n.lyric);
  assert.deepEqual(sung("L"), ["Ring", "that", "chord", "once", "Sing", "", "chord", "once", "more", "now"]);
  assert.equal(sung("T")[1], "la");
  const back = applyEdits(both.xml, [edit({ noteId: "n1L", field: "lyric", after: "" })], voices);
  assert.deepEqual(readScore(back.xml, voices).notes.find((n) => n.id === "n1L")!.lyrics.map((l) => l?.text), [undefined, "Sing"]);
});

test("an excerpt keeps the key and clefs", () => {
  const s = readScore(excerpt(xml, 2), voices);
  assert.deepEqual(s.measures.map((m) => [m.id, m.fifths]), [["m3", -1]]);
  assert.match(excerpt(xml, 2), /<clef-octave-change>/);
});

test("a plain MusicXML file gets ids and the four singers", () => {
  const plain = xml.replace(/ id="[nm]\d+[TLRB]?"/g, "");
  const a = adopt(plain);
  assert.deepEqual(a.voices.map((v) => v.id), ["T", "L", "R", "B"]);
  assert.equal(new Set(readScore(a.xml, a.voices).notes.map((n) => n.id)).size, 24);
  assert.equal(adopt(xml).xml, xml);
});

test("sharps, flats and naturals that a file leaves out are drawn", () => {
  const signs = (x: string): string[] => [...x.matchAll(/<note id="(\w+)">(?:(?!<\/note>).)*?<accidental>(.*?)</g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(signs(forDrawing(xml.replace(/<accidental>.*?<\/accidental>/g, ""), [])), ["n3L natural", "n4L flat", "n2R sharp", "n5R flat", "n5B flat"]);
});

test("MIDI has a tempo track and one track for each singer", () => {
  const bytes = writeMidi(perform(readScore(xml, voices)), voices);
  assert.equal(String.fromCharCode(...bytes).match(/MTrk/g)!.length, 5);
});

test("measures named by their printed numbers", () => {
  const all = ["0", "1", "2", "3", "3", "4"].map((number, i) => ({ id: `m${i}`, number }));
  assert.deepEqual([namedMeasures("2, 3–4", all), namedMeasures(" 3 ", all), namedMeasures("1;1-2", all)], [["m2", "m3", "m4", "m5"], ["m3", "m4"], ["m1", "m2"]]);
  for (const text of ["", "9", "1-9", "4-2", "1-2-3", "x"]) assert.equal(namedMeasures(text, all), null);
});
