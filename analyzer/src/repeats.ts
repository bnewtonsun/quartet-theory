/**
 * Compares measures that repeat. When two match note for note except that one voice has a sharp, flat or natural that
 * the other lacks, one of them may be a misprint or a misread accidental. Harmony alone often cannot see this, because
 * both versions can make a sensible chord.
 */
import { chordInKey, fit, type Reading, WEIGHTS } from "./harmony.ts";
import type { Score, ScoreNote } from "./musicxml.ts";
import { midi, mod12, pitchName } from "./pitch.ts";
import type { Slice } from "./slices.ts";
import { type Label, QUALITIES } from "./vocabulary.ts";

export interface Mismatch {
  noteId: string;
  suggested: string;
  /** The measure that has the other accidental. */
  like: string;
}

/** Enough notes that a match is no accident. */
const MIN_NOTES = 12;
const LABELS: Label[] = QUALITIES.flatMap((quality) => Array.from({ length: 12 }, (_, root) => ({ root, quality })));

export function findMismatches(score: Score, slices: Slice[], readings: Reading[]): Mismatch[] {
  const measures = score.measures.map((_, m) => {
    const lines = new Map<string, ScoreNote[]>();
    for (const n of score.notes) if (n.measure === m) lines.set(n.voice, [...(lines.get(n.voice) ?? []), n]);
    for (const line of lines.values()) line.sort((a, b) => a.start - b.start);
    return lines;
  });
  const staffPlace = (n: ScoreNote): string => n.pitch.step + n.pitch.octave;
  const shape = measures.map((lines) => [...lines].sort(([a], [b]) => (a < b ? -1 : 1)).map(([v, line]) => `${v}:${line.map(staffPlace).join(" ")}`).join("|"));

  /** How well chords explain a measure, with some notes swapped for others. */
  const quality = (m: number, swap: Map<ScoreNote, ScoreNote>): number => {
    let total = 0;
    slices.forEach((s, i) => {
      if (s.measure !== m) return;
      const notes = s.notes.map((n) => {
        const other = swap.get(n.note);
        return other ? { ...n, note: { ...n.note, pitch: other.pitch }, midi: midi(other.pitch), pc: mod12(midi(other.pitch)) } : n;
      });
      const changed = { ...s, notes, pcs: new Set(notes.map((n) => n.pc)), bass: notes.reduce((a, b) => (b.midi < a.midi ? b : a)) };
      total += s.beats * Math.max(-4, ...LABELS.map((l) => { const f = fit(l, changed); return f === -Infinity ? f : f + WEIGHTS.chordInKey * chordInKey(l, readings[i].key); }));
    });
    return total;
  };

  const found = new Map<string, Mismatch>();
  for (let a = 0; a < measures.length; a++)
    for (let b = a + 1; b < measures.length; b++) {
      if (shape[a] !== shape[b] || score.measures[a].fifths !== score.measures[b].fifths) continue;
      const pairs = [...measures[a]].flatMap(([v, line]) => line.map((n, i) => [n, measures[b].get(v)![i]] as const));
      const differ = pairs.filter(([x, y]) => x.pitch.alter !== y.pitch.alter);
      if (pairs.length < MIN_NOTES || !differ.length || new Set(differ.map(([x]) => x.voice)).size > 1 || new Set(differ.map(([x]) => staffPlace(x))).size > 1) continue;
      // Of the two, doubt the one that would make better chords with the other's notes.
      const gainA = quality(a, new Map(differ)) - quality(a, new Map());
      const gainB = quality(b, new Map(differ.map(([x, y]) => [y, x]))) - quality(b, new Map());
      if (Math.max(gainA, gainB) <= 0) continue;
      for (const [x, y] of differ) {
        const [doubt, model, where] = gainA > gainB ? [x, y, b] : [y, x, a];
        if (!found.has(doubt.id)) found.set(doubt.id, { noteId: doubt.id, suggested: pitchName(model.pitch), like: score.measures[where].number });
      }
    }
  return [...found.values()];
}
