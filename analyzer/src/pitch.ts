/** Note names, and their places on the line of fifths (… Bb -2, F -1, C 0, G 1 …). */

export interface Pitch {
  step: string;
  alter: number;
  octave: number;
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LINE = "FCGDAEB";

export const mod12 = (n: number): number => ((n % 12) + 12) % 12;

export const midi = (p: Pitch): number => SEMITONES[p.step] + p.alter + 12 * (p.octave + 1);

export const pitchFifths = (p: Pitch): number => LINE.indexOf(p.step) - 1 + 7 * p.alter;

const accidental = (alter: number): string => (alter < 0 ? "b".repeat(-alter) : "#".repeat(alter));

export const pitchName = (p: Pitch): string => p.step + accidental(p.alter) + p.octave;

/** Sharps (positive) or flats (negative) needed to write a place on the line of fifths. */
export const accidentals = (fifths: number): number => Math.floor((fifths + 1) / 7);

/** Note name for a place on the line of fifths, such as -6 for Gb. */
export function fifthsName(fifths: number): string {
  return LINE[(((fifths + 1) % 7) + 7) % 7] + accidental(accidentals(fifths));
}

export const fifthsToPc = (fifths: number): number => mod12(fifths * 7);

/** The place on the line of fifths for a pitch class that lies closest to `near`. */
export function pcToFifths(pc: number, near: number): number {
  const base = mod12(pc * 7);
  return base + 12 * Math.round((near - base) / 12);
}

/** The same sound as `p`, written with the name at `fifths`. */
export function respell(p: Pitch, fifths: number): Pitch {
  const alter = accidentals(fifths);
  const step = fifthsName(fifths)[0];
  const octave = (midi(p) - SEMITONES[step] - alter) / 12 - 1;
  if (!Number.isInteger(octave)) throw new Error(`${pitchName(p)} cannot be written as ${fifthsName(fifths)}`);
  return { step, alter, octave };
}

/** A name to read aloud, such as "B-flat". */
export function spokenName(name: string): string {
  const sign: Record<string, string> = { "": "", b: "-flat", bb: "-double-flat", "#": "-sharp", "##": "-double-sharp" };
  return name[0] + sign[name.slice(1)];
}

/** Reads a name such as "Bb3", as `pitchName` writes it. */
export function parsePitch(name: string): Pitch {
  const m = /^([A-G])(#*|b*)(\d+)$/.exec(name);
  if (!m) throw new Error(`"${name}" is not a pitch.`);
  return { step: m[1], alter: m[2].startsWith("b") ? -m[2].length : m[2].length, octave: Number(m[3]) };
}
