/** Groups the key chosen for each slice into regions, spells the tonic, and looks for the older modes. */
import type { Score } from "./musicxml.ts";
import { fifthsName, mod12, pcToFifths } from "./pitch.ts";
import type { Key, Reading } from "./harmony.ts";
import type { NamedKey } from "./corrections.ts";
import type { Slice } from "./slices.ts";

export type Mode = "major" | "minor" | "dorian" | "phrygian" | "lydian" | "mixolydian" | "locrian";

export interface Region extends Key {
  first: number;
  last: number;
  fifths: number;
  mode: Mode;
  confidence: number;
  matchesPrinted: boolean;
  /** The correction that named this key. */
  named?: NamedKey;
}

/** Sharps in the signature, compared with the major key on the same tonic. */
const SIGNATURE: Record<Mode, number> = { lydian: 1, major: 0, mixolydian: -1, dorian: -2, minor: -3, phrygian: -4, locrian: -5 };

export const modeSignature = (fifths: number, mode: Mode): number => fifths + SIGNATURE[mode];

/** `named` holds the key a correction gives to each slice, if any. */
export function findRegions(readings: Reading[], slices: Slice[], score: Score, named: (NamedKey | undefined)[] = []): Region[] {
  const regions: Region[] = [];
  readings.forEach((r, i) => {
    const last = regions.at(-1);
    const starts = named[i] !== undefined && named[i] !== last?.named;
    if (last && !starts && last.tonic === r.key.tonic && last.minor === r.key.minor) { last.last = i; return; }
    regions.push({ ...r.key, first: i, last: i, fifths: 0, mode: r.key.minor ? "minor" : "major", confidence: 0, matchesPrinted: false, named: named[i] });
  });
  for (const region of regions) {
    const printed = score.measures[slices[region.first].measure].fifths;
    region.mode = region.named?.mode ?? findMode(region, readings, slices);
    // Of the two or three ways to write the tonic, take the one whose signature is closest to the printed one.
    region.fifths = pcToFifths(region.tonic, printed - SIGNATURE[region.mode]);
    if (Math.abs(modeSignature(region.fifths, region.mode)) > 7) region.fifths = pcToFifths(region.tonic, -SIGNATURE[region.mode]);
    if (region.named) region.fifths = region.named.fifths;
    region.matchesPrinted = modeSignature(region.fifths, region.mode) === printed;
    let time = 0, sure = 0;
    for (let i = region.first; i <= region.last; i++) { time += slices[i].beats; sure += readings[i].keyConfidence * slices[i].beats; }
    region.confidence = region.named ? 1 : sure / time;
  }
  return regions;
}

/**
 * A mode is named only when its special note is used and the ordinary one never is. Notes in secondary dominants are
 * left out, because the flat seventh in a barbershop I7 does not make a song mixolydian.
 */
function findMode(region: Key & { first: number; last: number }, readings: Reading[], slices: Slice[]): Mode {
  const plain: Mode = region.minor ? "minor" : "major";
  const time = Array<number>(12).fill(0);
  let total = 0, beats = 0;
  for (let i = region.first; i <= region.last; i++) {
    beats += slices[i].beats;
    const label = readings[i].label;
    if (!label || (label.quality.family === "dominant" && mod12(label.root - region.tonic) !== 7)) continue;
    for (const n of slices[i].notes) { time[mod12(n.pc - region.tonic)] += slices[i].beats; total += slices[i].beats; }
  }
  const used = (step: number): boolean => time[step] > 0.03 * total;
  const never = (step: number): boolean => time[step] === 0;
  if (beats < 16) return plain;
  if (region.minor) {
    if (used(1) && never(2)) return used(6) && never(7) ? "locrian" : "phrygian";
    if (used(9) && never(8) && never(11)) return "dorian";
  } else {
    if (used(10) && never(11)) return "mixolydian";
    if (used(6) && never(5)) return "lydian";
  }
  return plain;
}

export const keyName = (r: { fifths: number; mode: Mode }): string => `${fifthsName(r.fifths)} ${r.mode}`;

/** Steps on the line of fifths above the tonic, for each semitone, in the spelling musicians usually expect. */
export const USUAL = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];

/** The usual spelling of a pitch class in a key, as a place on the line of fifths. */
export const usualFifths = (pc: number, region: { tonic: number; fifths: number }): number => region.fifths + USUAL[mod12(pc - region.tonic)];
