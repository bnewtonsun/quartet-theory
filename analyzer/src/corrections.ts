/** Finds the chords and keys that a person, or the AI check, has named. contract/README.md gives the rules. */
import type { Key } from "./harmony.ts";
import { type Mode, modeSignature } from "./keys.ts";
import type { Score } from "./musicxml.ts";
import { accidentals, fifthsToPc } from "./pitch.ts";
import type { Slice } from "./slices.ts";
import { type Label, NO_CHORD, QUALITIES } from "./vocabulary.ts";

/** The parts of an edit in corrections.json that the analyzer reads. */
export interface Edit {
  id: string;
  op: string;
  field?: string;
  at?: { measureId: string; offset: string };
  /** Quarter notes. */
  duration?: string;
  after?: string;
  by?: { kind: string };
  status?: string;
}

/** A name the analyzer cannot use as given. It never swaps in another one. */
export class CorrectionError extends Error {
  override name = "CorrectionError";
  readonly editId: string;
  constructor(editId: string, message: string) {
    super(message);
    this.editId = editId;
  }
}

export interface NamedChord {
  editId: string;
  /** Null when the person says there is no chord here. */
  label: Label | null;
  /** The root as the person spelled it. */
  fifths: number;
}

export interface NamedKey extends Key {
  editId: string;
  fifths: number;
  mode: Mode;
  /** The first slice in this key. */
  first: number;
  measure: number;
  /** Ticks from the start of the piece. */
  start: number;
}

const NAME = /^([A-G])(#{1,2}|b{1,2})?/;
const MINOR_LIKE: readonly string[] = ["minor", "dorian", "phrygian", "locrian"];
const MODES: readonly string[] = ["major", "lydian", "mixolydian", ...MINOR_LIKE];

function readRoot(name: string): { fifths: number; rest: string } | null {
  const found = NAME.exec(name);
  if (!found) return null;
  const [root, step, sign = ""] = found;
  return { fifths: "FCGDAEB".indexOf(step) - 1 + 7 * (sign[0] === "b" ? -sign.length : sign.length), rest: name.slice(root.length) };
}

/** The chord with this name, such as "Gb7", or null when the analyzer has no such chord. "N.C." is not a chord. */
export function readChordName(name: string): { label: Label; fifths: number } | null {
  const root = readRoot(name);
  const quality = QUALITIES.find((q) => q.suffix === root?.rest);
  if (!root || !quality) return null;
  // Past a double sharp or flat, the notes of the chord could not be written.
  if (quality.tones.some((t) => Math.abs(accidentals(root.fifths + t.fifths)) > 2)) return null;
  return { label: { root: fifthsToPc(root.fifths), quality }, fifths: root.fifths };
}

/** Whether a person may give a chord this name. */
export const isChordName = (name: string): boolean => name === NO_CHORD || readChordName(name) !== null;

function readKeyName(name: string): (Key & { fifths: number; mode: Mode }) | null {
  const root = readRoot(name);
  const mode = root?.rest.slice(1);
  if (!root || !mode || root.rest[0] !== " " || !MODES.includes(mode)) return null;
  if (Math.abs(modeSignature(root.fifths, mode as Mode)) > 7) return null;
  return { tonic: fifthsToPc(root.fifths), minor: MINOR_LIKE.includes(mode), fifths: root.fifths, mode: mode as Mode };
}

function ticks(quarters: string, ticksPerQuarter: number): number {
  const [top, bottom = 1] = quarters.split("/").map(Number);
  return (top * ticksPerQuarter) / bottom;
}

export const holds = (edit: Edit): boolean => (edit.status ?? "applied") === "applied";

/** Where an edit of a place begins and ends, in ticks from the start of the piece. */
export function placeOf(edit: Edit, score: Score): { measure: number; start: number; stop: number } {
  const measure = score.measures.findIndex((m) => m.id === edit.at!.measureId);
  if (measure < 0) throw new CorrectionError(edit.id, edit.field === "melody" ? "The score no longer has a measure in which somebody was given the melody." : `The score has no measure "${edit.at!.measureId}" for the name "${edit.after}".`);
  const start = score.measures[measure].start + ticks(edit.at!.offset, score.ticksPerQuarter);
  return { measure, start, stop: start + ticks(edit.duration ?? "0", score.ticksPerQuarter) };
}

/** The named chord for each slice, and the named keys in order. Where two edits cover one moment, the later one holds. */
export function readCorrections(edits: Edit[], score: Score, slices: Slice[]): { chords: (NamedChord | undefined)[]; keys: NamedKey[] } {
  // Places in thirds or fifths of a beat may fall between ticks, so compare with a little room.
  const near = 1e-6;
  const held: { edit: Edit; at: number; stop: number; measure: number }[] = [];
  for (const edit of edits) {
    if ((edit.field !== "chord-name" && edit.field !== "key") || (edit.op !== "set" && edit.op !== "confirm")) continue;
    if (!edit.at || !holds(edit)) continue;
    const { measure, start: at, stop } = placeOf(edit, score);
    const overlaps = held.filter((h) => h.edit.field === edit.field && (Math.abs(h.at - at) < near || (h.at < stop - near && at < h.stop - near)));
    if (edit.by?.kind === "ai" && overlaps.some((h) => h.edit.by?.kind !== "ai")) continue;
    held.push({ edit, at, stop, measure });
  }

  const chords: (NamedChord | undefined)[] = slices.map(() => undefined);
  const keys = new Map<number, NamedKey>();
  for (const { edit, at, stop, measure } of held) {
    const name = edit.after ?? "";
    if (edit.field === "key") {
      const key = readKeyName(name);
      if (!key) throw new CorrectionError(edit.id, `The analyzer does not know a key called "${name}".`);
      const first = slices.findIndex((s) => s.start >= at - near);
      if (first >= 0) keys.set(first, { ...key, editId: edit.id, first, measure, start: Math.round(at) });
      continue;
    }
    const chord = name === NO_CHORD ? { label: null, fifths: 0 } : readChordName(name);
    if (!chord) throw new CorrectionError(edit.id, `The analyzer does not know a chord called "${name}".`);
    slices.forEach((s, i) => { if (s.start >= at - near && s.start < stop - near) chords[i] = { ...chord, editId: edit.id }; });
  }
  return { chords, keys: [...keys.values()].sort((a, b) => a.first - b.first) };
}

/**
 * The named key for each slice. A name replaces the key the analyzer heard at that place, so it holds until the next
 * named key or the next change of key that the analyzer hears by itself.
 */
export function spreadKeys(keys: NamedKey[], changes: number[], count: number): (NamedKey | undefined)[] {
  const out: (NamedKey | undefined)[] = Array(count).fill(undefined);
  keys.forEach((key, k) => out.fill(key, key.first, Math.min(keys[k + 1]?.first ?? count, changes.find((c) => c > key.first) ?? count)));
  return out;
}
