/**
 * Measures how well suspect notes point at real reading mistakes: changes one note at a time in each piece by one
 * line, space or accidental, and checks whether the analyzer points at it. Usage: node eval/find_mistakes.ts <folder> [dev|test] [changes per piece]
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readHarmony } from "../src/harmony.ts";
import { readScore } from "../src/musicxml.ts";
import { midi } from "../src/pitch.ts";
import { cutSlices } from "../src/slices.ts";
import { findMismatches } from "../src/repeats.ts";
import { findSuspects, slips } from "../src/suspects.ts";

const [folder, split = "dev", count = "2"] = process.argv.slice(2);
const tries = Number(count);
let seed = 7;
const random = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n; };
let notes = 0, falseAlarms = 0, planted = 0, found = 0, nearby = 0, fixed = 0, warned = 0, unsureNotes = 0;
for (const file of readdirSync(folder).filter((f) => f.endsWith(".musicxml"))) {
  const id = file.slice(0, -9);
  if ((Number(id) % 3 === 0) !== (split === "test")) continue;
  const xml = readFileSync(join(folder, file), "utf8");
  const run = (at?: number, to = 0) => {
    const score = readScore(xml);
    let right = 0;
    if (at !== undefined) {
      const n = score.notes[at];
      right = midi(n.pitch);
      const options = slips(n.pitch, score.measures[n.measure].fifths);
      n.pitch = options[to % options.length];
    }
    const slices = cutSlices(score);
    const readings = readHarmony(slices, score.measures);
    const suspects = [...findMismatches(score, slices, readings), ...findSuspects(score, slices, readings)];
    const unsure = new Set(slices.flatMap((s, i) => (readings[i].confidence < 0.8 ? s.notes.map((n) => n.note.id) : [])));
    return { score, right, suspects, unsure };
  };
  const clean = run();
  notes += clean.score.notes.length;
  falseAlarms += new Set(clean.suspects.map((s) => s.noteId)).size;
  unsureNotes += clean.unsure.size;
  const before = new Set(clean.suspects.map((s) => s.noteId));
  for (let k = 0; k < tries; k++) {
    const at = random(clean.score.notes.length), n = clean.score.notes[at];
    if (n.tiedFromPrevious || before.has(n.id)) continue;
    const { score, suspects, right, unsure } = run(at, random(4));
    if (midi(score.notes[at].pitch) === right) continue;
    planted++;
    const hit = suspects.find((s) => s.noteId === n.id);
    if (hit) found++;
    if (hit || unsure.has(n.id)) warned++;
    if (suspects.some((s) => !before.has(s.noteId))) nearby++;
    if (hit && hit.suggested === `${n.pitch.step}${"b".repeat(Math.max(0, -n.pitch.alter))}${"#".repeat(Math.max(0, n.pitch.alter))}${n.pitch.octave}`) fixed++;
  }
}
const percent = (a: number, b: number): string => `${((100 * a) / b).toFixed(1)}%`;
console.log(`correct notes flagged: ${falseAlarms} of ${notes} (${percent(falseAlarms, notes)})`);
console.log(`wrong notes pointed at: ${percent(found, planted)} of ${planted}; right pitch suggested: ${percent(fixed, planted)}; something flagged: ${percent(nearby, planted)}`);
console.log(`wrong notes either pointed at or in a chord below 80% confidence: ${percent(warned, planted)}; correct notes in such chords: ${percent(unsureNotes, notes)}`);
