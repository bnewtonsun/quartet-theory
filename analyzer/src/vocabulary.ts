/**
 * The chords the analyzer can name.
 *
 * The list is the Barbershop Harmony Society's chord vocabulary (Contest and Judging Handbook, Music category), plus
 * suspended, thirteenth and a few more chords, which newer arrangements use. They come last, and their low `prior` keeps
 * them for the moments that no usual chord explains. `prior` follows the handbook's order of consonance,
 * so that when two names fit equally well the more usual barbershop chord wins.
 */

export interface Tone {
  degree: string;
  /** Semitones above the root. */
  semitones: number;
  /** Steps on the line of fifths above the root, which gives the spelling. */
  fifths: number;
}

/** How a chord behaves in a key, whatever is added to it. */
export type Family = "major" | "dominant" | "minor" | "half-diminished" | "diminished" | "diminished-seventh" | "augmented" | "open";

export interface Quality {
  id: string;
  suffix: string;
  family: Family;
  tones: Tone[];
  prior: number;
  /** What leaving out a tone costs. A tone that is not listed must be present. */
  mayOmit: Record<string, number>;
  spoken: string;
  recipe: string;
}

const TONES: Record<string, [number, number]> = {
  "1": [0, 0], "2": [2, 2], b3: [3, -3], "3": [4, 4], "4": [5, -1], b5: [6, -6], "5": [7, 1], "#5": [8, 8],
  "6": [9, 3], bb7: [9, -9], b7: [10, -2], "7": [11, 5], b9: [1, -5], "9": [2, 2], "#9": [3, 9], "13": [9, 3],
};

function quality(id: string, suffix: string, family: Family, degrees: string, prior: number, mayOmit: Record<string, number>, spoken: string, recipe: string): Quality {
  const tones = degrees.split(" ").map((degree) => ({ degree, semitones: TONES[degree][0], fifths: TONES[degree][1] }));
  return { id, suffix, family, tones, prior, mayOmit, spoken, recipe };
}

/** Low enough that notes passing by are not taken for one of these chords. */
const RARE = -3.2;

export const QUALITIES: Quality[] = [
  quality("major", "", "major", "1 3 5", 0, { "5": 0.5, "1": 2.5, "3": 2.2 }, "major chord", "root, third and fifth"),
  quality("dominant-seventh", "7", "dominant", "1 3 5 b7", 0, { "5": 0.4, "1": 2.2, "3": 1.8 }, "barbershop seventh", "a major chord plus a flat seventh"),
  quality("dominant-ninth", "9", "dominant", "1 3 5 b7 9", -0.2, { "1": 0.1, "5": 0.4 }, "barbershop ninth", "a barbershop seventh plus the ninth"),
  quality("minor-sixth", "m6", "minor", "1 b3 5 6", -0.75, { "1": 1.2 }, "minor sixth", "a minor chord plus the sixth"),
  quality("half-diminished-seventh", "m7b5", "half-diminished", "1 b3 b5 b7", -0.6, {}, "half-diminished seventh", "a diminished chord plus a flat seventh"),
  quality("minor", "m", "minor", "1 b3 5", -0.15, { "5": 0.5 }, "minor chord", "root, flat third and fifth"),
  quality("added-ninth", "add9", "major", "1 3 5 9", -0.9, {}, "major chord with an added ninth", "a major chord plus the ninth"),
  quality("minor-seventh", "m7", "minor", "1 b3 5 b7", -0.45, { "5": 0.5 }, "minor seventh", "a minor chord plus a flat seventh"),
  quality("major-sixth", "6", "major", "1 3 5 6", -0.75, { "5": 0.1 }, "major sixth", "a major chord plus the sixth"),
  quality("diminished-seventh", "dim7", "diminished-seventh", "1 b3 b5 bb7", -0.5, {}, "diminished seventh", "a stack of three small thirds"),
  quality("major-seventh", "maj7", "major", "1 3 5 7", -0.8, { "5": 0.8 }, "major seventh", "a major chord plus the seventh just below the octave"),
  quality("augmented", "aug", "augmented", "1 3 #5", -0.8, {}, "augmented chord", "a major chord with a raised fifth"),
  quality("diminished", "dim", "diminished", "1 b3 b5", -0.6, {}, "diminished chord", "a minor chord with a lowered fifth"),
  quality("augmented-seventh", "aug7", "dominant", "1 3 #5 b7", -1, {}, "augmented seventh", "a barbershop seventh with a raised fifth"),
  quality("seventh-flat-five", "7b5", "dominant", "1 3 b5 b7", -1.3, {}, "seventh with a flat fifth", "a barbershop seventh with a lowered fifth"),
  quality("dominant-thirteenth", "13", "dominant", "1 3 5 b7 13", -1.5, { "5": 0 }, "thirteenth", "a barbershop seventh plus the sixth an octave up"),
  quality("suspended-fourth", "sus4", "open", "1 4 5", -2.6, {}, "suspended fourth", "a chord with the fourth in place of the third"),
  quality("seventh-suspended-fourth", "7sus4", "dominant", "1 4 5 b7", -2.6, {}, "seventh with a suspended fourth", "a barbershop seventh with the fourth in place of the third"),
  // It has the notes of a suspended fourth on its fifth, which is the name the analyzer gives. A person can choose this one.
  quality("suspended-second", "sus2", "open", "1 2 5", -5, {}, "suspended second", "a chord with the second in place of the third"),
  quality("six-nine", "69", "major", "1 3 5 6 9", RARE, { "5": 0 }, "major sixth with a ninth", "a major chord plus the sixth and the ninth"),
  quality("major-ninth", "maj9", "major", "1 3 5 7 9", RARE, { "5": 0 }, "major ninth", "a major seventh plus the ninth"),
  quality("minor-ninth", "m9", "minor", "1 b3 5 b7 9", RARE, { "5": 0 }, "minor ninth", "a minor seventh plus the ninth"),
  quality("minor-added-ninth", "madd9", "minor", "1 b3 5 9", RARE, {}, "minor chord with an added ninth", "a minor chord plus the ninth"),
  quality("minor-major-seventh", "mmaj7", "minor", "1 b3 5 7", RARE, {}, "minor chord with a major seventh", "a minor chord plus the seventh just below the octave"),
  quality("seventh-flat-nine", "7b9", "dominant", "1 3 5 b7 b9", RARE, { "5": 0 }, "seventh with a flat ninth", "a barbershop seventh plus the ninth a half step lower"),
  quality("seventh-sharp-nine", "7#9", "dominant", "1 3 5 b7 #9", RARE, { "5": 0 }, "seventh with a raised ninth", "a barbershop seventh plus the ninth a half step higher"),
];

/** The name of a moment without a chord. */
export const NO_CHORD = "N.C.";

/** Every ending a chord name can have, for lists to choose from. The root goes in front, as in "Bb" + "7". */
export const CHORD_TYPES: { suffix: string; spoken: string; recipe: string }[] =
  QUALITIES.map(({ suffix, spoken, recipe }) => ({ suffix, spoken, recipe }));

export interface Label {
  root: number;
  quality: Quality;
}

export const sameLabel = (a: Label | null, b: Label | null): boolean => (a && b ? a.root === b.root && a.quality === b.quality : a === b);

export const toneAt = (label: Label, pc: number): Tone | undefined => label.quality.tones.find((t) => (label.root + t.semitones) % 12 === pc);
