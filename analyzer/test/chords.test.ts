/** Every chord in the vocabulary, built from its definition in all twelve keys, must come back with its own name. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze } from "../src/index.ts";
import { fifthsName, pcToFifths, pitchName, respell } from "../src/pitch.ts";
import { QUALITIES } from "../src/vocabulary.ts";
import { score } from "./score.ts";

/** Chords that share all their notes with another chord, which only the music around them can settle. */
const SHARED = new Set(["dominant-ninth", "half-diminished-seventh", "minor-sixth", "major-sixth", "minor-seventh", "seventh-flat-five", "suspended-fourth"]);

function voicing(root: number, degrees: string[], quality: (typeof QUALITIES)[number]): string {
  const up = degrees.map((d, i) => {
    const tone = quality.tones.find((t) => t.degree === d)!;
    const height = (i ? 55 : 36) + ((root + tone.semitones - (i ? 55 : 36) + 120) % 12);
    const plain = { step: "C", alter: height % 12, octave: Math.floor(height / 12) - 1 };
    return pitchName(respell(plain, pcToFifths(root, 0) + tone.fifths));
  });
  return `${up[3]} ${up[2]} ${up[1]} ${up[0]}`;
}

for (const quality of QUALITIES.filter((q) => q.id !== "suspended-second")) {
  test(`${quality.id} is named in all twelve keys`, async () => {
    for (let root = 0; root < 12; root++) {
      const degrees = quality.tones.map((t) => t.degree).filter((d) => !(quality.tones.length === 5 && d === (quality.id === "dominant-ninth" ? "1" : "5")));
      if (degrees.length === 3) degrees.push("1");
      const { chords } = await analyze(score([voicing(root, degrees, quality)], pcToFifths(root, 0)));
      const want = fifthsName(pcToFifths(root, 0)) + quality.suffix;
      const names = [chords[0].name, ...chords[0].alternatives.map((a) => a.name)];
      if (SHARED.has(quality.id)) assert.ok(names.includes(want), `${want} is missing from ${names}`);
      else assert.equal(chords[0].name, want);
      if (chords[0].name === want) assert.ok(chords[0].members.every((m) => m.degree !== "non-chord" && m.printed === m.spelled), JSON.stringify(chords[0].members));
    }
  });
}
