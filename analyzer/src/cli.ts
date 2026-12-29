/**
 * Usage: node src/cli.ts <folder> [--print]. Writes analysis.json next to the score it describes. In a saved project that
 * is the corrected score. The chords and keys named in corrections.json are used as given.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze } from "./index.ts";

const [folder, print] = process.argv.slice(2);
if (!folder) throw new Error("Usage: node src/cli.ts <folder> [--print]");
const load = (name: string) => (existsSync(join(folder, name)) ? JSON.parse(readFileSync(join(folder, name), "utf8")) : undefined);
const home = existsSync(join(folder, "corrected/score.musicxml")) ? join(folder, "corrected") : folder;
const reading = load("reading.json");
const analysis = await analyze(readFileSync(join(home, "score.musicxml"), "utf8"), reading?.voices, load("corrections.json")?.edits, reading?.notes, [], reading?.melodyLines);
if (print !== "--print") writeFileSync(join(home, "analysis.json"), `${JSON.stringify(analysis, null, 1)}\n`);
else {
  for (const k of analysis.keys) console.log(`Key from ${k.measureId}+${k.offset}: ${k.tonic} ${k.mode} (${k.confidence})${k.matchesPrinted ? "" : ", not the printed key"}`);
  for (const c of analysis.chords) {
    const notes = c.members.map((m) => `${m.voice}:${m.printed}=${m.degree === "non-chord" ? `x-${m.nonChordKind ?? "none"}` : m.degree}`).join(" ");
    console.log(`${c.measureId}+${c.offset}`.padEnd(10), c.name.padEnd(8), c.function.padEnd(10), String(c.confidence).padEnd(5), notes, c.alternatives.map((a) => `${a.name}?${a.confidence}`).join(" "));
  }
  for (const p of analysis.progressions) console.log(`${p.kind}: ${p.name} [${p.chordIds}] ${p.confidence}`);
  for (const s of analysis.suspectNotes) console.log(`Suspect ${s.noteId}: ${s.reason}`);
}
