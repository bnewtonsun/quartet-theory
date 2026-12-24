/**
 * Scores the analyzer against expert analyses of Bach chorales (see fetch_chorales.py), weighted by time.
 * Usage: node eval/score_chorales.ts <folder> [dev|test|all]
 *
 * Weights were tuned only on "dev". "test" is every third chorale and is kept for reporting.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readHarmony, WEIGHTS } from "../src/harmony.ts";
import { readScore } from "../src/musicxml.ts";
import { cutSlices } from "../src/slices.ts";

interface Expert { start: number; end: number; figure: string; root: number; pcs: number[]; tonic: number; minor: boolean }

const [folder, split = "dev"] = process.argv.slice(2);
// Try other weights without editing the source, such as TRY='{"keyChange":-5}'.
Object.assign(WEIGHTS, JSON.parse(process.env.TRY ?? "{}"));
const totals: Record<string, number> = {};
const add = (name: string, amount: number): void => { totals[name] = (totals[name] ?? 0) + amount; };
const buckets = Array.from({ length: 5 }, () => [0, 0]);
const confusions = new Map<string, number>();

for (const file of readdirSync(folder).filter((f) => f.endsWith(".json"))) {
  const id = file.slice(0, -5);
  if (split !== "all" && (Number(id) % 3 === 0) !== (split === "test")) continue;
  const expert: Expert[] = JSON.parse(readFileSync(join(folder, file), "utf8"));
  const score = readScore(readFileSync(join(folder, `${id}.musicxml`), "utf8"));
  const slices = cutSlices(score);
  const readings = readHarmony(slices, score.measures);
  // Some scores are in another key than the analysis, or repeat differently. Leave out those where the expert's chords
  // do not contain most of the sounding notes. This looks only at the data, never at the analyzer's answer.
  const agree = slices.flatMap((s) => {
    const e = expert.find((x) => x.end > s.start / score.ticksPerQuarter + 1e-6);
    return e ? s.notes.map((n) => (e.pcs.includes(n.pc) ? 1 : 0)) : [];
  });
  if (agree.reduce((a: number, b) => a + b, 0) < 0.65 * agree.length) { add("left out", 1); continue; }
  let at = 0;
  const before = [totals.root ?? 0, totals.time ?? 0];
  const home = [new Map<string, number>(), new Map<string, number>()];
  slices.forEach((s, i) => {
    const t = s.start / score.ticksPerQuarter, length = (s.end - s.start) / score.ticksPerQuarter;
    while (at + 1 < expert.length && expert[at].end <= t + 1e-6) at++;
    const e = expert[at], r = readings[i];
    add("time", length);
    const root = r.label?.root === e.root;
    if (root) add("root", length);
    const mine = r.label?.quality.tones.map((x) => (r.label!.root + x.semitones) % 12) ?? [];
    if (root && e.pcs.filter((p) => mine.includes(p)).length >= Math.min(3, e.pcs.length)) add("root and type", length);
    else {
      const name = `${e.figure} [${e.pcs}] as ${r.label ? `${(r.label.root - e.tonic + 12) % 12}${r.label.quality.suffix}` : "N.C."}`;
      confusions.set(name.replace(/\[.*\] /, ""), (confusions.get(name.replace(/\[.*\] /, "")) ?? 0) + length);
    }
    if (r.key.tonic === e.tonic && r.key.minor === e.minor) add("key", length);
    for (const [k, map] of [[e, home[0]], [r.key, home[1]]] as const) map.set(`${k.tonic}${k.minor}`, (map.get(`${k.tonic}${k.minor}`) ?? 0) + length);
    if (root || (r.label && [...new Set(mine)].sort().join() === [...e.pcs].sort().join())) add("root, or another name for the same notes", length);
    const b = buckets[Math.min(4, Math.floor(r.confidence * 5))];
    b[0] += length; if (root) b[1] += length;
  });
  const most = home.map((m) => [...m].sort((a, b) => b[1] - a[1])[0][0]);
  add("pieces", 1);
  if (process.env.PIECES) console.log(id, score.measures[0].fifths, ...most, ((100 * (totals.root - before[0])) / (totals.time - before[1])).toFixed(0));
  if (most[0] === most[1]) add("main key", 1);
}
console.log(`left out because score and analysis do not line up: ${totals["left out"] ?? 0}`);
console.log(`main key of the piece: ${totals["main key"]} of ${totals.pieces}`);
for (const name of ["root", "root, or another name for the same notes", "root and type", "key"]) console.log(`${name}: ${((100 * totals[name]) / totals.time).toFixed(1)}%`);
console.log("confidence bucket: share of time, root correct");
buckets.forEach(([n, ok], i) => console.log(`  ${i * 20}-${i * 20 + 20}%: ${((100 * n) / totals.time).toFixed(1)}%, ${n ? ((100 * ok) / n).toFixed(0) : "-"}%`));
if (process.env.CONFUSIONS) console.log([...confusions].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${v.toFixed(0)} ${k}`).join("\n"));
