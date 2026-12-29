/** Spells each root and says what the chord does in its key. */
import { type Region, USUAL, usualFifths } from "./keys.ts";
import { accidentals, fifthsToPc, mod12, pcToFifths, pitchFifths } from "./pitch.ts";
import type { Slice } from "./slices.ts";
import { type Label, QUALITIES, toneAt } from "./vocabulary.ts";

export interface Role {
  function: string;
  /** Falls a fifth to a chord other than the tonic. */
  target: number | null;
  tritoneSubstitute: boolean;
}

const STEP_NAMES: Record<number, string> = {
  "-6": "bV", "-5": "bII", "-4": "bVI", "-3": "bIII", "-2": "bVII", "-1": "IV", 0: "I", 1: "V", 2: "II", 3: "VI", 4: "III", 5: "VII",
  6: "#IV", 7: "#I", 8: "#V", 9: "#II", 10: "#VI",
};
/** The chord that belongs to each step of the key. */
const MAJOR_STEPS: Record<number, string> = { 0: "I", 2: "ii", 4: "iii", 5: "IV", 7: "V", 9: "vi" };
const MINOR_STEPS: Record<number, string> = { 0: "i", 3: "III", 5: "iv", 7: "V", 8: "VI", 10: "VII" };

const leansDown = (l: Label): boolean => l.quality.family === "dominant" || l.quality.family === "augmented";

/** Every tone can be written with at most two sharps or flats. */
export const writable = (root: number, l: Label): boolean =>
  Math.abs(accidentals(root)) <= 1 && l.quality.tones.every((t) => Math.abs(accidentals(root + t.fifths)) <= 2);

/**
 * Chooses the root's name: the arranger's own spelling when every note agrees with it, then the spelling that shows
 * where the chord is going, then the usual one for the key.
 */
export function spellRoot(label: Label, s: Slice, next: Label | null, region: Region): number {
  const votes = s.notes.flatMap((n) => { const t = toneAt(label, n.pc); return t ? [pitchFifths(n.note.pitch) - t.fifths] : []; });
  const usual = usualFifths(label.root, region);
  const choices: number[] = [];
  if (new Set(votes).size === 1 && new Set(s.notes.map((n) => n.pc)).size >= 3) choices.push(votes[0]);
  if (next) {
    const target = usualFifths(next.root, region);
    const up = mod12(next.root - label.root);
    // Too far from the key, this would give names such as Fb in G major.
    if (up === 11 && leansDown(label) && target - 5 - region.fifths >= -7) choices.push(target - 5);
    if (up === 1 && label.quality.family.startsWith("diminished")) choices.push(target + 5);
    if (up === 5 && leansDown(label)) choices.push(target + 1);
  }
  choices.push(usual);
  const near = pcToFifths(label.root, 0);
  choices.push(near, near - 12, near + 12);
  return choices.find((f) => fifthsToPc(f) === label.root && writable(f, label)) ?? near;
}

export function findRole(label: Label, fifths: number, next: Label | null, region: Region): Role {
  const step = mod12(label.root - region.tonic);
  const { family, id } = label.quality;
  const steps = region.minor ? MINOR_STEPS : MAJOR_STEPS;
  const seven = SUFFIX[id] ?? "";
  const numeral = STEP_NAMES[fifths - region.fifths] ?? STEP_NAMES[USUAL[step]];
  const role = (name: string, target: number | null = null, tritoneSubstitute = false): Role => ({ function: name, target, tritoneSubstitute });
  const up = next ? mod12(next.root - label.root) : -1;
  const goal = next ? mod12(next.root - region.tonic) : -1;
  const goalName = steps[goal] ?? (next ? STEP_NAMES[USUAL[goal]] : "");
  if (family === "dominant") {
    if (step === 7) return role(`V${seven}`);
    // A slide into a chord that belongs to the key, or into the next seventh of a chain, does the work of a falling fifth.
    if (up === 11 && !next!.quality.family.includes("diminished") && (goal in steps || next!.quality.family === "dominant")) return role(goal === 0 ? `subV${seven}` : `subV${seven}/${goalName}`, next!.root, true);
    if (up === 5) return role(`V${seven}/${goalName}`, next!.root);
    return role(numeral + seven);
  }
  if (family === "major") {
    const own = steps[step] === numeral;
    if (!own && up === 5) return role(`V${seven}/${goalName}`, next!.root);
    return role(numeral + seven);
  }
  if (family === "diminished-seventh" || family === "diminished" || family === "half-diminished") {
    const sign = family === "half-diminished" ? "ø7" : family === "diminished" ? "°" : "°7";
    if (step === 11) return role(`vii${sign}`);
    if (up === 1 && !(family === "half-diminished" && step === 2)) return role(`vii${sign}/${goalName}`, next!.root);
    return role(numeral.toLowerCase().replace(/^b/, "b") + sign);
  }
  if (family === "augmented") return up === 5 && goal !== 0 ? role(`V+/${goalName}`, next!.root) : role(`${numeral}+`);
  if (family === "minor") return role(numeral.toLowerCase() + seven);
  return role(numeral + seven);
}

const SUFFIX: Record<string, string> = Object.fromEntries(QUALITIES.map((q) => [q.id, q.suffix]));
Object.assign(SUFFIX, { minor: "", "minor-sixth": "6", "minor-seventh": "7", augmented: "+" });
