/**
 * How loud each singer's note should be, compared with the loudest note of the chord.
 *
 * The order comes from the Barbershop Harmony Society's judging guide and its manual for directors: see README.md. They
 * say which notes lead and which stay under, but give no amounts, so every number here is this project's own estimate.
 */
import { degreeName } from "./explain.ts";

/** Decibels. */
export const LEVELS = {
  /** Roots, or the notes of the perfect fifth in a chord whose own fifth is flat. */
  firm: 0,
  fifth: -1,
  /** Thirds, sixths, sevenths, ninths, and notes outside the chord. */
  soft: -3,
  melody: 2,
  /** The lowest harmony note, which the rest of the chord stands on. */
  lowest: 1,
  aboveMelody: -2,
};

/** A chord without a perfect fifth on its root leads with the fifth it does have, or with nothing. */
const EVEN = ["diminished-seventh", "diminished", "augmented"];
const FIRM: Record<string, string[]> = { "half-diminished-seventh": ["b3", "b7"] };

export interface Sung {
  /** "lead", "bass" and so on, as in the voice table. */
  voice: string;
  degree: string;
  midi: number;
}

function toneLevel(degree: string, quality: string): number {
  if (degree === "non-chord") return quality === "none" ? LEVELS.firm : LEVELS.soft;
  if (EVEN.includes(quality) || (FIRM[quality] ?? ["1"]).includes(degree)) return LEVELS.firm;
  return degree === "5" ? LEVELS.fifth : LEVELS.soft;
}

/** One level per singer, in the same order. The loudest is 0. `singer` is the voice that has the melody. */
export function balance(sung: Sung[], quality: string, singer = "lead"): number[] {
  const melody = sung.find((s) => s.voice === singer);
  const harmony = sung.filter((s) => s !== melody);
  const lowest = harmony.length ? Math.min(...harmony.map((s) => s.midi)) : 0;
  const raw = new Map(harmony.map((s) => [s, toneLevel(s.degree, quality)
    + (melody && s.midi > melody.midi ? LEVELS.aboveMelody : s.midi === lowest ? LEVELS.lowest : 0)]));
  // The melody is never under a harmony note, even when it sings one of the softer tones.
  if (melody) raw.set(melody, Math.max(toneLevel(melody.degree, quality) + LEVELS.melody, ...raw.values()));
  const top = Math.max(...raw.values());
  return sung.map((s) => Math.round((raw.get(s)! - top) * 10) / 10 + 0);
}

const list = (items: string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")}${items.length > 2 ? "," : ""} and ${items.at(-1)}`);

/** Why, in a sentence or two that can be read aloud. */
export function explainBalance(sung: Sung[], quality: string, singer = "lead"): string {
  const melody = sung.find((s) => s.voice === singer);
  const harmony = sung.filter((s) => s !== melody);
  if (!harmony.length) return `The ${list(sung.map((s) => s.voice))} sings alone.`;
  const part = (s: Sung): string => (s.degree === "non-chord" ? `the ${s.voice}'s note` : `the ${s.voice}'s ${degreeName(s.degree)}`);
  const above = (s: Sung): boolean => melody !== undefined && s.midi > melody.midi;
  if (quality === "none" || EVEN.includes(quality)) {
    const high = harmony.filter(above);
    const even = quality === "none" ? "Balance the notes evenly" : "The notes of this chord weigh the same, so balance them evenly";
    return `${even}${melody ? `, with the ${singer}'s melody clear` : ""}.${high.length ? ` Sing ${list(high.map(part))} more lightly, above the melody.` : ""}`;
  }
  const firm = harmony.filter((s) => !above(s) && toneLevel(s.degree, quality) > LEVELS.soft);
  const light = harmony.filter((s) => !firm.includes(s));
  const lead = [melody ? `the ${singer}'s melody clear` : "", firm.length ? `${list(firm.map(part))} firm` : ""].filter(Boolean).join(", and ");
  return [lead && `Keep ${lead}.`, light.length && `Sing ${list(light.map(part))} more lightly.`].filter(Boolean).join(" ");
}
