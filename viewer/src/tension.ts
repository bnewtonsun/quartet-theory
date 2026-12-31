/** The second line of the song map: how dissonant the chords are, one after another. No screen here. */
import type { Performance } from "./performance.ts";
import { midiOf } from "./pitch.ts";
import { POINTS } from "./plan.ts";
import type { Score } from "./score.ts";

/** What sounds from one change of a note to the next. Places are counted as in the plan. */
export interface Sounding {
  at: number;
  length: number;
  /** From 0, consonant, to 1, dissonant. Null while nothing sounds together. */
  value: number | null;
  /** One of its notes may be misread. */
  doubtful: boolean;
}

export function soundings(score: Score, performance: Performance, doubtful: Set<string>, rate: (notes: number[]) => number | null): Sounding[] {
  const quarter = score.ticksPerQuarter, out: Sounding[] = [];
  let at = 0;
  for (const span of performance.spans) {
    const m = score.measures[span.measure], end = m.start + m.length, all = score.notes.filter((n) => n.measure === span.measure && n.pitch && n.length > 0);
    const cuts = [...new Set([m.start, end, ...all.flatMap((n) => [n.start, n.start + n.length])])].filter((t) => t >= m.start && t <= end).sort((a, b) => a - b);
    cuts.slice(1).forEach((to, i) => {
      const from = cuts[i], here = all.filter((n) => n.start <= from && n.start + n.length > from);
      out.push({ at: at + (from - m.start) / quarter, length: (to - from) / quarter, value: rate(here.map((n) => midiOf(n.pitch!))), doubtful: here.some((n) => doubtful.has(n.id)) });
    });
    at += m.length / quarter;
  }
  return out;
}

export interface TensionPoint { at: number; value: number }
/**
 * The line in pieces, so that breaks and doubtful places show. Each value is the mean of what sounds around it, `reach` quarter notes to
 * either side: seen from afar, single chords would only make the line shake.
 */
export function tensionLine(all: Sounding[], reach: number): { points: TensionPoint[]; doubtful: boolean }[] {
  const samples: { value: number | null; doubtful: boolean }[] = [];
  for (const s of all) for (let i = Math.ceil(s.at * POINTS - 1e-6); i < (s.at + s.length) * POINTS - 1e-6; i++) samples[i] = s;
  const whole = Array.from(samples, (s) => s ?? { value: null, doubtful: false }), r = Math.max(1, reach * POINTS), span = Math.ceil(2.5 * r), weights = Array.from({ length: span + 1 }, (_, k) => Math.exp(-0.5 * (k / r) ** 2));
  // A breath does not break the line, but a longer silence or a voice alone does.
  const silent = whole.map(() => false);
  for (let i = 0; i < whole.length; i++) if (whole[i].value === null) {
    let to = i;
    while (to < whole.length && whole[to].value === null) to++;
    if (to - i >= 2 * POINTS || i === 0 || to === whole.length) silent.fill(true, i, to);
    i = to;
  }
  const pieces: { points: TensionPoint[]; doubtful: boolean }[] = [];
  let open = false;
  for (let i = 0; i < whole.length; i++) {
    if (silent[i]) { open = false; continue; }
    let sum = 0, weight = 0;
    for (const way of [-1, 1]) for (let k = way < 0 ? 0 : 1; k <= span; k++) {
      const j = i + way * k;
      if (j < 0 || j >= whole.length || silent[j]) break;
      const v = whole[j].value;
      if (v !== null) { sum += weights[k] * v; weight += weights[k]; }
    }
    if (!weight) { open = false; continue; }
    const point = { at: i / POINTS, value: sum / weight }, last = pieces.at(-1);
    if (open && last!.doubtful === whole[i].doubtful) last!.points.push(point);
    else { if (open) last!.points.push(point); pieces.push({ points: [point], doubtful: whole[i].doubtful }); }
    open = true;
  }
  return pieces;
}
