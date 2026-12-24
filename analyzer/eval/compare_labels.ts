/**
 * Compares the analyzer with chord names a person wrote on the page. Usage: node eval/compare_labels.ts <folder>
 * Each <song>.musicxml needs a <song>.json: a list of { measure, start (quarter notes), notes, name, repeated }.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "../src/index.ts";
import { readScore } from "../src/musicxml.ts";
import { cutSlices } from "../src/slices.ts";

interface Label { measure: number; start: number; notes: string[]; name: string; repeated: boolean }

const folder = process.argv[2];
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** The same name written with another letter for the same root counts as the same. */
const plain = (name: string): string => {
  const root = /^[A-G](##?|bb?)?/.exec(name)![0];
  return `${(LETTERS[root[0]] + root.split("#").length - root.slice(1).split("b").length + 12) % 12}${name.slice(root.length)}`;
};
const sum = { all: 0, same: 0 };
const buckets = new Map<string, [number, number]>();
for (const file of readdirSync(folder).filter((f) => f.endsWith(".json"))) {
  const labels: Label[] = JSON.parse(readFileSync(join(folder, file), "utf8"));
  const xml = readFileSync(join(folder, file.replace(/json$/, "musicxml")), "utf8");
  const score = readScore(xml);
  const starts = cutSlices(score).map((s) => s.start / score.ticksPerQuarter);
  const analysis = await analyze(xml);
  const own = { all: 0, same: 0 };
  console.log(`\n${file}: ${analysis.keys.map((k) => `${k.tonic} ${k.mode} from ${k.measureId}`).join(", ")}`);
  for (const l of labels) {
    const chord = analysis.chords[starts.indexOf(l.start)];
    if (!l.name || !chord) continue;
    const same = chord.root !== null && plain(chord.name) === plain(l.name);
    own.all++; if (same) own.same++;
    const bucket = chord.confidence >= 0.8 ? "80% or more" : chord.confidence >= 0.6 ? "60-79%" : "under 60%";
    const b = buckets.get(bucket) ?? [0, 0];
    b[0]++; if (same) b[1]++;
    buckets.set(bucket, b);
    if (!same) console.log(`  m${l.measure} ${l.notes.join(" ")}  written ${l.name}${l.repeated ? " (carried on)" : ""}, analyzer ${chord.name} ${chord.confidence}  ${chord.alternatives.map((a) => `${a.name} ${a.confidence}`).join(", ")}`);
  }
  console.log(`  same name: ${own.same} of ${own.all}`);
  for (const s of analysis.suspectNotes) console.log(`  suspect ${s.noteId}: ${s.reason}`);
  sum.all += own.all; sum.same += own.same;
}
console.log(`\nTotal: ${sum.same} of ${sum.all} the same`);
for (const [name, [all, same]] of buckets) console.log(`  confidence ${name}: ${same} of ${all}`);
