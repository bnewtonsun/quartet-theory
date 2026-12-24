/**
 * Looks for notes that may have been read wrongly: ones where the smallest slip, a line or space on the staff or a
 * missed accidental, would turn an unlikely chord into a likely one. It only reports them.
 */
import { chordInKey, fit, type Reading, WEIGHTS } from "./harmony.ts";
import type { Score, ScoreNote } from "./musicxml.ts";
import { midi, mod12, type Pitch, pitchFifths, pitchName } from "./pitch.ts";
import type { Slice } from "./slices.ts";
import { type Label, QUALITIES } from "./vocabulary.ts";

export interface Suspect {
  noteId: string;
  suggested: string;
  gain: number;
}

/** Chosen by changing notes on purpose in three transcribed barbershop songs. See eval/find_mistakes.ts. */
const SUSPECT_GAIN = 1.6;

const LABELS: Label[] = QUALITIES.flatMap((quality) => Array.from({ length: 12 }, (_, root) => ({ root, quality })));

/** Pitches one slip away from this one. */
export function slips(p: Pitch, signature: number): Pitch[] {
  const steps = "CDEFGAB";
  const at = steps.indexOf(p.step) + 7 * p.octave;
  const moved = [at - 1, at + 1].map((x): Pitch => {
    const plain = { step: steps[x % 7], alter: 0, octave: Math.floor(x / 7) };
    // The key signature decides whether the neighboring line or space is sharp or flat.
    const place = pitchFifths(plain);
    const alter = signature > 0 && place < signature - 1 ? 1 : signature < 0 && place > 5 + signature ? -1 : 0;
    return { ...plain, alter };
  });
  return [...moved, { ...p, alter: p.alter - 1 }, { ...p, alter: p.alter + 1 }].filter((q) => Math.abs(q.alter) <= 1);
}

export function findSuspects(score: Score, slices: Slice[], readings: Reading[]): Suspect[] {
  const best = (s: Slice, i: number): number => {
    const { key } = readings[i];
    const around = [readings[i - 1]?.label, readings[i + 1]?.label];
    let top = -Infinity;
    for (const label of LABELS) {
      const own = fit(label, s);
      if (own === -Infinity) continue;
      const joins = around.some((l) => l && l.root === label.root) ? WEIGHTS.sameRoot : 0;
      top = Math.max(top, own + joins + WEIGHTS.chordInKey * chordInKey(label, key));
    }
    return Math.max(top, -4);
  };

  const slicesOf = new Map<ScoreNote, number[]>();
  slices.forEach((s, i) => s.notes.forEach((n) => slicesOf.set(n.note, [...(slicesOf.get(n.note) ?? []), i])));
  const now = slices.map(best);
  const found: (Suspect & { slices: number[] })[] = [];
  for (const [note, where] of slicesOf) {
    // With fewer than four parts there is too little evidence.
    if (!where.every((i) => slices[i].notes.length >= 4)) continue;
    for (const pitch of slips(note.pitch, score.measures[note.measure].fifths)) {
      const height = midi(pitch);
      let gain = 0, beats = 0;
      for (const i of where) {
        const s = slices[i];
        const notes = s.notes.map((n) => (n.note === note ? { ...n, note: { ...note, pitch }, midi: height, pc: mod12(height) } : n));
        const changed: Slice = { ...s, notes, pcs: new Set(notes.map((n) => n.pc)), bass: notes.reduce((a, b) => (b.midi < a.midi ? b : a)) };
        gain += (best(changed, i) - now[i]) * s.beats;
        beats += s.beats;
      }
      gain /= beats;
      if (gain >= SUSPECT_GAIN) found.push({ noteId: note.id, suggested: pitchName(pitch), gain, slices: where });
    }
  }
  // One wrong note can make its neighbors look wrong too, so keep only the best explanation for each moment.
  const taken = new Set<number>();
  return found.sort((a, b) => b.gain - a.gain).filter((f) => {
    if (f.slices.some((i) => taken.has(i))) return false;
    f.slices.forEach((i) => taken.add(i));
    return true;
  }).map(({ noteId, suggested, gain }) => ({ noteId, suggested, gain }));
}

