/**
 * How loud each singer's note should be, compared with the loudest note of the chord.
 *
 * The order comes from the Barbershop Harmony Society's judging guide and its manual for directors: see README.md. They
 * say which notes lead and which stay under, but give no amounts, so every number here is this project's own estimate.
 */
import { degreeName } from "./explain.ts";
import { midi, parsePitch } from "./pitch.ts";
import { type Family, QUALITIES } from "./vocabulary.ts";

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

const bounded = (level: number): number => Math.max(-24, Math.min(0, Math.round(level * 10) / 10)) + 0;

function usualLevel(degree: string, quality: string): number {
  if (degree === "non-chord") return quality === "none" ? LEVELS.firm : LEVELS.soft;
  if (EVEN.includes(quality) || (FIRM[quality] ?? ["1"]).includes(degree)) return LEVELS.firm;
  return degree === "5" ? LEVELS.fifth : LEVELS.soft;
}

/** What a person wants for one kind of chord in place of the rule above. */
export interface Rule {
  /** Decibels for each number of the chord, such as "1" or "b7". 0 is full volume, and nothing is above it. */
  tones: Record<string, number>;
  /** Whether the melody, the lowest note and the notes above the melody still get their own treatment. */
  singers: boolean;
}

/** One level per singer, in the same order. The loudest is 0, unless a person's `rule` is softer. `singer` is the voice that has the melody. */
export function balance(sung: Sung[], quality: string, singer = "lead", rule?: Rule): number[] {
  const peak = rule ? Math.max(...Object.values(rule.tones)) : 0;
  // A note outside the chord is as far under it as in the usual rule.
  const toneLevel = (degree: string): number => (rule ? rule.tones[degree] ?? peak + LEVELS.soft : usualLevel(degree, quality));
  if (rule && !rule.singers) return sung.map((s) => bounded(toneLevel(s.degree)));
  const melody = sung.find((s) => s.voice === singer);
  const harmony = sung.filter((s) => s !== melody);
  const lowest = harmony.length ? Math.min(...harmony.map((s) => s.midi)) : 0;
  const raw = new Map(harmony.map((s) => [s, toneLevel(s.degree)
    + (melody && s.midi > melody.midi ? LEVELS.aboveMelody : s.midi === lowest ? LEVELS.lowest : 0)]));
  // The melody is never under a harmony note, even when it sings one of the softer tones.
  if (melody) raw.set(melody, Math.max(toneLevel(melody.degree) + LEVELS.melody, ...raw.values()));
  const top = Math.max(...raw.values()) - peak;
  return sung.map((s) => bounded(raw.get(s)! - top));
}

const GROUPS: Record<Family, string> = {
  major: "Major chords", dominant: "Barbershop sevenths and their relatives", minor: "Minor chords", "half-diminished": "Diminished chords", diminished: "Diminished chords",
  "diminished-seventh": "Diminished chords", augmented: "Other chords", open: "Other chords",
};

/** A kind of chord in words, and how loud each of its notes is before the singers are looked at. `semitones` counts from the root. */
export interface ChordKind { id: string; name: string; group: string; tones: { degree: string; semitones: number; level: number }[] }

/** Every kind of chord that the analyzer names, one group after another. */
export const KINDS_OF_CHORD: ChordKind[] = [...new Set(Object.values(GROUPS))].flatMap((group) => QUALITIES.filter((q) => GROUPS[q.family] === group).sort((a, b) => a.tones.length - b.tones.length).map((q) => (
  { id: q.id, name: q.spoken, group, tones: q.tones.map(({ degree, semitones }) => ({ degree, semitones, level: usualLevel(degree, q.id) })) })));

/** The levels of a chord in an analysis by a person's rule, in the order of its members. `melody` is the id of the voice that has it. */
export const levelsBy = (chord: { quality: string; members: { voice: string; degree: string; printed: string }[] }, rule: Rule, melody?: string): number[] =>
  balance(chord.members.map((m) => ({ voice: m.voice, degree: m.degree, midi: midi(parsePitch(m.printed)) })), chord.quality, melody ?? "", rule);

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
  const firm = harmony.filter((s) => !above(s) && usualLevel(s.degree, quality) > LEVELS.soft);
  const light = harmony.filter((s) => !firm.includes(s));
  const lead = [melody ? `the ${singer}'s melody clear` : "", firm.length ? `${list(firm.map(part))} firm` : ""].filter(Boolean).join(", and ");
  return [lead && `Keep ${lead}.`, light.length && `Sing ${list(light.map(part))} more lightly.`].filter(Boolean).join(" ");
}
