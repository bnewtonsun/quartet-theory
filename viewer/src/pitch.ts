/** Pitch names, lengths and how both are said aloud. */

export interface Pitch { step: string; alter: number; octave: number }

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ALTERS: Record<string, number> = { "": 0, "#": 1, "##": 2, b: -1, bb: -2 };

export function parsePitch(name: string): Pitch {
  const m = /^([A-G])(#{0,2}|b{0,2})(\d)$/.exec(name);
  if (!m) throw new Error(`"${name}" is not a pitch.`);
  return { step: m[1], alter: ALTERS[m[2]], octave: Number(m[3]) };
}

export const pitchName = (p: Pitch): string => p.step + ({ [-2]: "bb", [-1]: "b", 0: "", 1: "#", 2: "##" } as Record<number, string>)[p.alter] + p.octave;
export const midiOf = (p: Pitch): number => 12 * (p.octave + 1) + SEMITONES[p.step] + p.alter;

/** How far the key signature moves a letter, such as -1 for B in F major. */
export function keyAlter(step: string, fifths: number): number {
  const place = "FCGDAEB".indexOf(step);
  return fifths > 0 ? Number(place < fifths) : -Number(6 - place < -fifths);
}

/** The next line or space up or down, with the key signature's accidental. */
export function stepBy(p: Pitch, steps: number, fifths: number): Pitch {
  const letters = "CDEFGAB";
  const at = letters.indexOf(p.step) + 7 * p.octave + steps;
  const step = letters[((at % 7) + 7) % 7];
  return { step, alter: keyAlter(step, fifths), octave: Math.floor(at / 7) };
}

/** Real flat and sharp signs, for the screen. */
export const pretty = (name: string): string => name.replace(/(?<=[A-G])bb/g, "♭♭").replace(/(?<=[A-G])b/g, "♭").replace(/b(?=b?\d)/g, "♭").replace(/#/g, "♯");

const ACCIDENTALS: Record<string, string> = { b: " flat", bb: " double flat", "#": " sharp", "##": " double sharp" };
/** "Bb" or "Bb3" as words. "A" gets a full stop so that no voice reads it as an article. */
export const spokenPitch = (name: string): string => name.replace(/\d$/, "").replace(/^([A-G])(b{1,2}|#{1,2})?$/, (_, l: string, a?: string) => (a ? l + ACCIDENTALS[a] : l === "A" ? "A." : l));

const DEGREES: Record<string, string> = {
  "1": "root", "2": "second", b3: "flat third", "3": "third", "4": "fourth", b5: "flat fifth", "5": "fifth", "#5": "raised fifth", "6": "sixth",
  bb7: "double-flat seventh", b7: "flat seventh", "7": "seventh", b9: "flat ninth", "9": "ninth", "#9": "raised ninth", "11": "eleventh", "13": "thirteenth",
};
export const degreeName = (degree: string): string => DEGREES[degree] ?? degree;

const LENGTHS: [number, string, string, number, boolean][] = [];
for (const [quarters, type, words] of [[4, "whole", "whole note"], [2, "half", "half note"], [1, "quarter", "quarter note"], [0.5, "eighth", "eighth note"], [0.25, "16th", "sixteenth note"], [0.125, "32nd", "thirty-second note"]] as [number, string, string][]) {
  LENGTHS.push([quarters, type, words, 0, false], [quarters * 1.5, type, `dotted ${words}`, 1, false], [quarters * 1.75, type, `double-dotted ${words}`, 2, false], [(quarters * 2) / 3, type, `triplet ${words}`, 0, true]);
}

/** Turns "3/2" into 1.5. */
export const quarters = (length: string): number => { const [a, b = "1"] = length.split("/"); return Number(a) / Number(b); };

/** How a length in quarter notes is written, or null when it needs more than one note. */
export function written(q: number): { type: string; dots: number; triplet: boolean; words: string } | null {
  const hit = LENGTHS.find(([x]) => Math.abs(x - q) < 1e-6);
  return hit ? { type: hit[1], words: hit[2], dots: hit[3], triplet: hit[4] } : null;
}

/** Lengths a person can choose from, longest first. */
export const COMMON_LENGTHS = ["4", "3", "2", "3/2", "4/3", "1", "3/4", "2/3", "1/2", "1/3", "1/4"];

export const lengthName = (length: string): string => written(quarters(length))?.words ?? `${length} quarter notes`;
