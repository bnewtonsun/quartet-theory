/** Plain-language descriptions, written to be read aloud as well as shown. */
import type { Region } from "./keys.ts";
import type { Role } from "./function.ts";
import { fifthsName, mod12, spokenName } from "./pitch.ts";
import type { NonChordKind } from "./slices.ts";
import type { Label } from "./vocabulary.ts";

const DEGREES: Record<string, string> = {
  "1": "root", "2": "second", b3: "flat third", "3": "third", "4": "fourth", b5: "flat fifth", "5": "fifth", "#5": "raised fifth",
  "6": "sixth", bb7: "double-flat seventh", b7: "flat seventh", "7": "seventh", b9: "flat ninth", "9": "ninth", "#9": "raised ninth", "13": "thirteenth",
};
const OUTSIDE: Record<NonChordKind, string> = {
  passing: "a passing note", neighbor: "a neighbor note that steps away and back", suspension: "a note held over from before",
  anticipation: "an early arrival of the next note", pedal: "a held note under changing chords", other: "a note outside the chord",
};

export interface Part {
  voice: string;
  degree: string;
  nonChordKind?: NonChordKind;
  printed: string;
  spelled: string;
}

export const degreeName = (degree: string): string => DEGREES[degree] ?? degree;

const bare = (pitch: string): string => pitch.slice(0, -1);
const join = (items: string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")}${items.length > 2 ? "," : ""} and ${items.at(-1)}`);
const article = (words: string): string => (/^[aeiou]/i.test(words) ? "an" : "a");
const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

export function explain(label: Label, fifths: number, role: Role, parts: Part[], missing: string[], next: { label: Label; fifths: number } | null, region: Region): string {
  const { spoken, recipe, family } = label.quality;
  const root = spokenName(fifthsName(fifths));
  const out = [`${root} ${spoken}: ${recipe}.`];

  const inside = parts.filter((p) => p.degree !== "non-chord");
  if (inside.length) out.push(`${capital(join(inside.map((p, i) => `${p.voice} ${i ? "" : "has "}the ${degreeName(p.degree)}`)))}.`);
  for (const p of parts) {
    if (p.degree === "non-chord") out.push(`${capital(p.voice)} has ${OUTSIDE[p.nonChordKind ?? "other"]}, ${spokenName(bare(p.printed))}.`);
    else if (p.printed !== p.spelled) out.push(`The ${p.voice}'s printed ${spokenName(bare(p.printed))} acts as ${spokenName(bare(p.spelled))}.`);
  }
  if (missing.length) out.push(`Nobody sings the ${join(missing.map(degreeName))}.`);

  const step = mod12(label.root - region.tonic);
  const key = `${spokenName(fifthsName(region.fifths))} ${region.mode}`;
  const to = next ? `${spokenName(fifthsName(next.fifths))} ${next.label.quality.spoken}` : "";
  const up = next ? mod12(next.label.root - label.root) : -1;
  if (step === 0 && family === (region.minor ? "minor" : "major")) out.push(`This is the home chord of ${key}.`);
  else if (role.tritoneSubstitute) out.push(`It stands in for the seventh chord a tritone away and slides down a half step to the ${to}.`);
  else if (up === 5 && family === "dominant") out.push(`It pulls down a fifth to the ${to}${step === 7 && mod12(next!.label.root - region.tonic) === 0 ? ", the home chord" : ""}.`);
  else if (up === 1 && family.includes("diminished")) out.push(`It leads up a half step to the ${to}.`);
  else if (step === 7 && family === "dominant") out.push(`It is the seventh chord that points home in ${key}.`);
  else if (next && up !== 0) out.push(`It moves to the ${to}.`);
  return out.join(" ");
}

export function explainNothing(parts: { voice: string; printed: string }[], byHand = false): string {
  const names = [...new Set(parts.map((p) => bare(p.printed)))];
  const who = capital(join(parts.map((p) => p.voice)));
  if (byHand) return `${who} ${parts.length > 1 ? "sing" : "sings"} ${join(names.map(spokenName))}, marked as no chord.`;
  return names.length === 1
    ? `${who} ${parts.length > 1 ? "sing" : "sings"} ${spokenName(names[0])} with no other notes, so there is no chord to name.`
    : `${who} sing ${join(names.map(spokenName))}, which is not enough to name one chord.`;
}

export function whyOther(other: Label, chosen: Label): string {
  const pcs = (l: Label): string => l.quality.tones.map((t) => mod12(l.root + t.semitones)).sort((a, b) => a - b).join();
  if (pcs(other) === pcs(chosen)) return `The same notes, counted from a different root.`;
  if (other.root === chosen.root) return `The same root, heard as ${article(other.quality.spoken)} ${other.quality.spoken}.`;
  return `Another chord that fits most of these notes.`;
}

