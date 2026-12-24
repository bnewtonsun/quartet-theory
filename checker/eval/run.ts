/**
 * Runs a real check on a folder (see song.ts), and spends money: ANTHROPIC_API_KEY=... node eval/run.ts <folder> [all|doubtful] [most dollars]
 * Writes result.json into the folder.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, estimate, type Scope } from "../src/index.ts";
import { loadSong, newCanvas } from "./song.ts";

const [folder, scope = "doubtful", most = "1"] = process.argv.slice(2), key = process.env.ANTHROPIC_API_KEY;
if (!folder || !key) throw new Error("Give a folder, and an API key in ANTHROPIC_API_KEY.");
const song = loadSong(folder), guess = estimate(song, scope as Scope);
console.log(`${guess.measures} measures, estimated at $${guess.dollars.toFixed(2)}`);
const result = await check(song, { key, scope: scope as Scope, maxDollars: Number(most), newCanvas });
writeFileSync(join(folder, "result.json"), JSON.stringify(result, null, 2));
for (const e of result.edits) if (e.op !== "confirm") console.log(e.status, e.op, e.noteId, e.field ?? "", e.before ?? "", "->", e.after ?? "", `(${e.reason})`);
console.log(result.report);
