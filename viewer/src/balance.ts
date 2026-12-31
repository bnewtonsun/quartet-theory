/** Turns the level that the analyzer gives each note of a chord into something to see and to hear. */
import type { Chord } from "./contract.ts";
import type { Performance, SungNote } from "./performance.ts";
import { quarters } from "./pitch.ts";
import type { Score } from "./score.ts";

/** A change of level inside a held note: seconds since the note began, and decibels. */
export interface Swell { at: number; level: number }

/** Notes this far below the loudest one are drawn as the quietest. */
const FLOOR = -7;

/** 1 for the loudest note of a chord, down to 0 for the quietest that can be told apart. */
export const strength = (level: number): number => 1 - Math.min(1, Math.max(0, level / FLOOR));

/** From pale to deep, so that the order also shows without color. */
export function shade(level: number): string {
  const s = strength(level), mix = (pale: number, deep: number): number => Math.round(pale + (deep - pale) * s);
  return `rgb(${mix(226, 124)}, ${mix(241, 196)}, ${mix(232, 150)})`;
}

export const levelName = (level: number): string => (level > -0.5 ? "loudest" : level > -2.5 ? "a little softer" : level > -5 ? "softer" : "much softer");

export const hasLevels = (chords: Chord[]): boolean => chords.some((c) => c.members.some((m) => m.level !== undefined));

/** The level at which each printed note begins. */
export function levelsOf(chords: Chord[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of chords) for (const m of c.members) if (m.level !== undefined && !out.has(m.noteId)) out.set(m.noteId, m.level);
  return out;
}

export interface Balanced extends SungNote { level?: number; swells?: Swell[] }

/** The level of a note over its whole length. A singing voice gets only one for each note. */
export function meanLevel(n: Balanced): number | undefined {
  if (n.level === undefined) return undefined;
  const steps = [{ at: 0, level: n.level }, ...(n.swells ?? [])];
  return n.length > 0 ? steps.reduce((sum, s, i) => sum + s.level * ((steps[i + 1]?.at ?? n.length) - s.at), 0) / n.length : n.level;
}

/** How long a small note before the beat lasts, in seconds. */
const GRACE = 0.11;

/** What the instruments play: printed loudness on top of the balance of the chord, short notes shortened, and small notes added. */
export function shaped(notes: Balanced[]): Balanced[] {
  const out = notes.map((n): Balanced => {
    if (!n.marked && !n.short) return { ...n };
    const chord = [{ at: 0, level: n.level ?? 0 }, ...(n.swells ?? [])], marked = n.marked ?? [{ at: 0, db: 0 }];
    const last = <T extends { at: number }>(list: T[], at: number): T => list.findLast((x) => x.at <= at + 1e-6)!;
    const all = [...new Set([...chord, ...marked].map((x) => x.at))].sort((a, b) => a - b).map((at) => ({ at, level: last(chord, at).level + last(marked, at).db }));
    return { ...n, level: all[0].level, swells: all.slice(1), length: n.length * (n.short ?? 1) };
  });
  // The loudest moment stays where the sound cannot distort, and the others keep their distance from it.
  const top = Math.max(0, ...out.flatMap((n) => [n.level ?? 0, ...(n.swells ?? []).map((s) => s.level)]));
  if (top) for (const n of out) { n.level = (n.level ?? 0) - top; n.swells = n.swells?.map((s) => ({ ...s, level: s.level - top })); }
  for (const n of [...out]) {
    if (!n.grace?.length) continue;
    const before = out.find((o) => o !== n && o.voice === n.voice && Math.abs(o.start + o.length - n.start) < 0.01), room = before ? before.length / 2 : n.start;
    const each = Math.min(GRACE, room / n.grace.length), begin = n.start - each * n.grace.length;
    if (each <= 0.02) continue;
    if (before) before.length = begin - before.start;
    out.push(...n.grace.map((midi, i): Balanced => ({ ids: [], voice: n.voice, midi, start: begin + i * each, length: each, lyric: "", level: n.level })));
  }
  return out;
}

/** Gives every sung note its level, and a new one wherever the chord changes while the note is held. */
export function balance(performance: Performance, score: Score, chords: Chord[]): Balanced[] {
  const place = new Map(score.measures.map((m, i) => [m.id, i]));
  const byMeasure = Map.groupBy(chords, (c) => place.get(c.measureId) ?? -1);
  const byNote = new Map<string, Balanced[]>();
  const out = performance.notes.map((n): Balanced => ({ ...n }));
  for (const n of out) for (const id of n.ids) byNote.set(id, [...(byNote.get(id) ?? []), n]);
  performance.spans.forEach((span, i) => {
    for (const c of byMeasure.get(span.measure) ?? []) {
      const time = performance.timeIn(i, span.startTick + quarters(c.offset) * score.ticksPerQuarter);
      for (const m of c.members) {
        if (m.level === undefined) continue;
        // A repeated measure is sung more than once, so the time picks the right one.
        const n = byNote.get(m.noteId)?.find((x) => time > x.start - 0.01 && time < x.start + x.length - 0.01);
        if (!n) continue;
        const last = n.swells?.at(-1)?.level ?? n.level;
        if (last === undefined) n.level = m.level;
        else if (last !== m.level) (n.swells ??= []).push({ at: time - n.start, level: m.level });
      }
    }
  });
  return out;
}
