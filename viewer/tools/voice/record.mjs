/**
 * Records every phrase in phrases.mjs into viewer/assets/voice. The results are committed, so this rarely has to run.
 * Needs ffmpeg. Usage: npm install && npm run record
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
import { phonemize } from "phonemizer";
import { PHRASES, respell } from "./phrases.mjs";

if (process.env.MODELS) { env.localModelPath = process.env.MODELS; env.allowRemoteModels = false; }
const out = process.env.OUT ?? new URL("../../assets/voice/", import.meta.url).pathname;
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : /./;

const RATE = 24000, PER_FILE = 120, GAP = 0.15;
const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "fp32", device: "cpu" });
const key = (phrase) => phrase.toLowerCase().replace(/[^a-z' ]/g, "").trim();

/** The words with the marks at the end kept, since they decide how the voice ends. The note A must not sound like "a". */
async function sounds(phrase) {
  const end = phrase.at(-1), words = phrase.slice(0, -1).replace(/\bA\b/g, "Eh");
  const pieces = await Promise.all(words.split(/, ?/).map(async (w) => respell((await phonemize(w, "en-us")).join(" "))));
  return pieces.join(", ") + end;
}

/** Cuts the silence at both ends, and evens out the strength of the voice. */
function trim(audio) {
  const loud = 0.012, first = audio.findIndex((x) => Math.abs(x) > loud), last = audio.findLastIndex((x) => Math.abs(x) > loud);
  const cut = audio.slice(Math.max(0, first - RATE * 0.02), Math.min(audio.length, last + RATE * 0.05));
  const spoken = cut.filter((x) => Math.abs(x) > loud), level = Math.sqrt(spoken.reduce((s, x) => s + x * x, 0) / spoken.length), gain = Math.min(0.13 / level, 0.97 / cut.reduce((m, x) => Math.max(m, Math.abs(x)), 0));
  const fade = RATE * 0.008;
  return cut.map((x, i) => x * gain * Math.min(1, i / fade, (cut.length - 1 - i) / fade));
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const index = {}, phrases = PHRASES.filter((p) => only.test(p)), gap = new Float32Array(RATE * GAP);
for (let f = 0; f * PER_FILE < phrases.length; f++) {
  const parts = [gap];
  let at = GAP;
  for (const phrase of phrases.slice(f * PER_FILE, (f + 1) * PER_FILE)) {
    const { input_ids } = tts.tokenizer(await sounds(phrase), { truncation: true });
    const audio = trim((await tts.generate_from_ids(input_ids, { voice: "af_heart" })).audio), length = audio.length / RATE;
    // The same words can end a sentence or lead on. Both are kept, and told apart by a comma.
    index[key(phrase) + (phrase.endsWith(",") ? "," : "")] = [f, Number(at.toFixed(3)), Number(length.toFixed(3))];
    parts.push(audio, gap);
    at += length + GAP;
  }
  const raw = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(RATE), "-ac", "1", "-i", "-", "-b:a", "32k", "-map_metadata", "-1", join(out, `${f}.mp3`)], { input: raw });
  console.log(f, Object.keys(index).length, "of", phrases.length);
}
writeFileSync(join(out, "index.json"), `${JSON.stringify(index)}\n`);
