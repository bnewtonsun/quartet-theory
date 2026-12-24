/** Everything that the app reads aloud must have been recorded, so that the computer's own voice never steps in. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analyze, CHORD_TYPES } from "@barbershop-chords/analyzer";
import { strFromU8, unzipSync } from "fflate";
import "../../viewer/test/setup.ts";
import type { Chord, Reading, VoiceName } from "../../viewer/src/contract.ts";
import { cut, type VoiceIndex } from "../../viewer/src/cut.ts";
import { explanationOf, speakable } from "../../viewer/src/speech.ts";

const at = (path: string): URL => new URL(path, import.meta.url);
const index = JSON.parse(readFileSync(at("../../viewer/assets/voice/index.json"), "utf8")) as VoiceIndex;
const example = unzipSync(readFileSync(at("../public/examples/aura-lee.barbershop")));
const xml = strFromU8(example["score.musicxml"]);
const voices: VoiceName[] = (JSON.parse(strFromU8(example["reading.json"])) as Reading).voices;
const nameOf = (id: string): string => voices.find((v) => v.id === id)?.name ?? id;
const missing = (lines: string[]): string[] => [...new Set(lines.filter((l) => !cut(l, index)))];

test("every line about the example song is recorded, in all twelve keys", async () => {
  // Moving every note by the same step gives other names to say.
  const analysis = await analyze(xml, voices, []);
  assert.ok(analysis.chords.length > 40);
  const lines = (a: typeof analysis): string[] => [...a.chords.flatMap((c) => explanationOf(c as Chord, nameOf)), ...(a.progressions ?? []).map((p) => speakable(p.explanation))];
  assert.deepEqual(missing(lines(analysis)), []);
  for (let up = 1; up < 12; up++) {
    const names = up % 2 ? ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] : ["C", "C#", "D", "D#", "E", "F", "Gb", "G", "G#", "A", "A#", "B"];
    const moved = xml.replace(/<pitch>\s*<step>([A-G])<\/step>\s*(?:<alter>(-?\d)<\/alter>\s*)?<octave>(\d)<\/octave>\s*<\/pitch>/g, (_, step: string, alter: string | undefined, octave: string) => {
      const midi = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as Record<string, number>)[step] + Number(alter ?? 0) + 12 * Number(octave) + up, name = names[((midi % 12) + 12) % 12];
      return `<pitch><step>${name[0]}</step>${name[1] ? `<alter>${name[1] === "b" ? -1 : 1}</alter>` : ""}<octave>${Math.floor(midi / 12)}</octave></pitch>`;
    });
    assert.deepEqual(missing(lines(await analyze(moved, voices, []))), [], `${up} half steps higher`);
  }
});

test("every chord name that a person can choose is recorded", () => {
  const roots = [..."ABCDEFG"].flatMap((l) => [l, `${l}b`, `${l}#`]);
  assert.deepEqual(missing(roots.flatMap((r) => CHORD_TYPES.map((t) => `${speakable(r + t.suffix)}.`))), []);
});
