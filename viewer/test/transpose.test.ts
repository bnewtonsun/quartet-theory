import "./setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Edit } from "../src/contract.ts";
import { applyEdits } from "../src/edits.ts";
import { midiOf, parsePitch, pitchName } from "../src/pitch.ts";
import { openFiles, type Project, saveProject } from "../src/project.ts";
import { readScore } from "../src/score.ts";
import { editsBack, moveChord, moveKey, movePitch, shiftOf, transposeProject } from "../src/transpose.ts";

const file = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const cases = JSON.parse(new TextDecoder().decode(file("../../contract/transpose-cases.json"))) as {
  shifts: { keys: number[]; semitones: number; fifths: number[] }[]; pitches: { pitch: string; fifths: number; semitones: number; becomes: string }[]; names: { field: string; name: string; fifths: number; becomes: string }[] };
const song = (): Promise<Project> => openFiles([{ name: "aura-lee.barbershop", bytes: file("../../app/test/aura-lee.barbershop") }]);
const person = { kind: "person" } as const;

/** A score with one whole note, D4 or what is given, in each measure, in these keys. */
const tune = (keys: (number | null)[], pitches: string[] = []): string => `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list><part id="P1">${keys.map((k, i) => {
  const p = parsePitch(pitches[i] ?? "D4");
  return `<measure number="${i + 1}" id="m${i + 1}">${i === 0 || k !== null ? `<attributes>${i ? "" : "<divisions>1</divisions>"}${k === null ? "" : `<key><fifths>${k}</fifths></key>`}${i ? "" : "<time><beats>4</beats><beat-type>4</beat-type></time>"}</attributes>` : ""}<note id="n${i + 1}"><pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ""}<octave>${p.octave}</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note></measure>`;
}).join("")}</part></score-partwise>`;
const moved = (xml: string, transpose: number, edits: Edit[] = []): Project => transposeProject({ name: "x", xml, reading: null, voices: [{ id: "V1", name: "A", part: "P1", voice: "1" }], edits, transpose, original: null, extras: {}, notes: [] })!.view;
const signatures = (xml: string): string[] => [...xml.matchAll(/<fifths>(-?\d+)</g)].map((m) => m[1]);
const sung = (p: Project): string[] => readScore(applyEdits(p.xml, p.edits, p.voices).xml, p.voices).notes.map((n) => (n.pitch ? pitchName(n.pitch) : ""));

test("moves names and picks the interval as contract/transpose-cases.json says", () => {
  for (const c of cases.shifts) assert.deepEqual(shiftOf(tune(c.keys), c.semitones).fifths, c.fifths, JSON.stringify(c));
  for (const c of cases.pitches) assert.equal(pitchName(movePitch(parsePitch(c.pitch), c.fifths, c.semitones)), c.becomes);
  for (const c of cases.names) assert.equal((c.field === "key" ? moveKey : moveChord)(c.name, c.fifths), c.becomes);
});

test("B3 up a whole step is C sharp and not D flat, with its signature", () => {
  const view = moved(tune([1, null, 4], ["B3", "F#4", "D#4"]), 2);
  assert.deepEqual(sung(view), ["C#4", "G#4", "E#4"]);
  assert.deepEqual(signatures(view.xml), ["3", "6"]);
});

test("a page without a key signature gets one, and a section past six sharps is spelled in flats as a whole", () => {
  assert.deepEqual(signatures(moved(tune([null, null]), 2).xml), ["2"]);
  const view = moved(tune([0, null, 6, null], ["C4", "E4", "F#4", "A#4"]), 2);
  assert.deepEqual(signatures(view.xml), ["2", "-4"]);
  assert.deepEqual(sung(view), ["D4", "F#4", "Ab4", "C5"]);
});

test("a whole song moves by the same interval in every key, and its corrections with it", async () => {
  const p = await song(), was = readScore(applyEdits(p.xml, p.edits, p.voices).xml, p.voices);
  for (let transpose = -12; transpose <= 12; transpose++) {
    if (!transpose) continue;
    const { view, shift } = transposeProject({ ...p, transpose })!, { xml, skipped } = applyEdits(view.xml, view.edits, view.voices), now = readScore(xml, p.voices);
    assert.equal(skipped.length, 0);
    assert.equal(now.notes.length, was.notes.length);
    now.notes.forEach((n, i) => {
      const old = was.notes[i];
      assert.deepEqual([n.id, n.start, n.length, n.voice], [old.id, old.start, old.length, old.voice]);
      if (n.pitch) assert.equal(midiOf(n.pitch) - midiOf(old.pitch!), transpose);
      if (n.pitch) assert.equal(pitchName(n.pitch), pitchName(movePitch(old.pitch!, shift.fifths[n.measure], transpose)));
    });
    assert.deepEqual(editsBack({ ...p, transpose }, view, shift, view.edits), p.edits);
  }
});

test("a correction made in the new key is kept in the key of the page", () => {
  const own = { ...moved(tune([0, null], ["C4", "E4"]), 2), xml: tune([0, null], ["C4", "E4"]), transpose: 2 }, { view, shift } = transposeProject(own)!;
  const made: Edit[] = [{ id: "e1", op: "set", noteId: "n2", field: "pitch", before: "F#4", after: "G4", by: person }, { id: "e2", op: "set", field: "chord-name", at: { measureId: "m1", offset: "0" }, duration: "4", before: "D", after: "D7", by: person },
    { id: "e3", op: "insert", noteId: "x1", at: { measureId: "m1", offset: "0" }, duration: "4", voice: "V1", after: "A4", by: person }, { id: "e4", op: "set", noteId: "n1", field: "lyric", before: "", after: "A", by: person }];
  const back = editsBack(own, view, shift, made);
  assert.deepEqual(back.map((e) => [e.before, e.after]), [["E4", "F4"], ["C", "C7"], [undefined, "G4"], ["", "A"]]);
  assert.deepEqual(transposeProject({ ...own, edits: back })!.view.edits, made);
});

test("the key is saved with the project and found again", async () => {
  const p = await song(), { xml } = applyEdits(p.xml, p.edits, p.voices), analysis = { chords: [] } as never;
  const open = async (q: Project): Promise<Project> => openFiles([{ name: "x.barbershop", bytes: await saveProject(q, xml, analysis) }]);
  const again = await open({ ...p, transpose: -3 });
  assert.equal(again.transpose, -3);
  assert.equal(again.xml, p.xml);
  assert.equal("transpose" in await open(p), false);
});
