/** Turns the printed score into timed notes: repeats written out, ties joined, fermatas held. */
import { midiOf } from "./pitch.ts";
import { type Score, syllableAt } from "./score.ts";
import { type Bar, isCompound, loudness, mainSpeed, paces, playOrder, stress, touch } from "./signs.ts";

export interface SungNote {
  /** Every printed note that is tied into this one. */
  ids: string[];
  voice: string;
  midi: number;
  /** Seconds. */
  start: number;
  length: number;
  lyric: string;
  /** Decibels that printed marks add, from seconds since the note began. Left out when nothing is printed. */
  marked?: { at: number; db: number }[];
  /** The share of the length that sounds, for a staccato. */
  short?: number;
  /** The pitch that the end of the note slides to. */
  slideTo?: number;
  /** Small notes just before it. */
  grace?: number[];
}

export interface Span { measure: number; startTick: number; endTick: number; start: number; end: number }

export interface Performance {
  notes: SungNote[];
  /** Each measure as it is performed, with its place in the printed score and its time. */
  spans: Span[];
  duration: number;
  bpm: number;
  /** Seconds since the start for a moment inside a span, given in printed ticks. */
  timeIn(span: number, tick: number): number;
}

export const DEFAULT_BPM = 92;
const FERMATA = 1.8;

export const printedTempo = (score: Score): number => mainSpeed(score.measures, DEFAULT_BPM);

/** `bpm` is the main speed. `follow` says whether printed marks change it, and the loudness, on the way. */
export function perform(score: Score, bpm = printedTempo(score), follow = true): Performance {
  const order = playOrder(score.measures.map((m) => m.signs)), quarter = score.ticksPerQuarter;
  const base = printedTempo(score);
  const byMeasure = score.measures.map((_, i) => score.notes.filter((n) => n.measure === i));

  let sung = 0;
  const bars = order.map((measure): Bar => {
    const m = score.measures[measure], place = (ticks: number): number => (ticks - m.start) / quarter, at = sung;
    sung += m.length / quarter;
    return { at, size: m.length / quarter, cut: m.cut, compound: isCompound(m.meter), marks: follow ? m.marks : [], held: byMeasure[measure].filter((n) => n.fermata).map((n) => place(n.start + n.length)), onsets: byMeasure[measure].filter((n) => n.pitch).map((n) => place(n.start)) };
  });
  const speeds = bars.length ? paces(bars, base) : [];

  // Break time wherever a fermata begins or ends or the speed changes, then add up the pieces.
  const spans: Span[] = [];
  const pieces: { from: number; to: number; start: number; rate: number }[][] = [];
  let now = 0;
  order.forEach((measure, turn) => {
    const m = score.measures[measure], bar = bars[turn];
    const tick = (at: number): number => m.start + (at - bar.at) * quarter;
    const perTick = (from: number): number => 60 / ((speeds.findLast(([at]) => tick(at) <= from + 0.01)![1] * bpm) / base) / quarter;
    const held = byMeasure[measure].filter((n) => n.fermata).map((n) => [n.start, n.start + n.length]);
    const cuts = [...new Set([m.start, m.start + m.length, ...held.flat(), ...speeds.map(([at]) => Math.round(tick(at)))])].filter((x) => x >= m.start && x <= m.start + m.length).sort((a, b) => a - b);
    const mine = [];
    const begin = now;
    for (let i = 0; i + 1 < cuts.length; i++) {
      const rate = perTick(cuts[i]) * (held.some(([a, b]) => a <= cuts[i] && b >= cuts[i + 1]) ? FERMATA : 1);
      mine.push({ from: cuts[i], to: cuts[i + 1], start: now, rate });
      now += (cuts[i + 1] - cuts[i]) * rate;
    }
    pieces.push(mine);
    spans.push({ measure, startTick: m.start, endTick: m.start + m.length, start: begin, end: now });
  });
  const timeIn = (span: number, tick: number): number => {
    const mine = pieces[span];
    const p = mine.find((x) => tick <= x.to) ?? mine.at(-1)!;
    return p.start + (Math.max(tick, p.from) - p.from) * p.rate;
  };

  const loud = new Map(follow && bars.length ? [...new Set(score.voices.map((v) => v.part))].map((part) => [part, { levels: loudness(bars, part), hits: stress(bars, part) }]) : []);
  /** What is printed about the loudness, from the start of a note to its end. */
  const markedAt = (n: Score["notes"][number], span: number, start: number): SungNote["marked"] => {
    const course = loud.get(n.part), from = bars[span].at + (n.start - score.measures[n.measure].start) / quarter, to = from + n.length / quarter;
    if (!course) return undefined;
    const hit = Math.max(touch(n.touch).db, ...course.hits.filter(([at]) => Math.abs(at - from) < 1e-6).map(([, db]) => db));
    const first = course.levels.findLast(([at]) => at <= from + 1e-6)![1];
    const out = [{ at: 0, db: first + hit }, ...course.levels.filter(([at]) => at > from + 1e-6 && at < to - 1e-6).map(([at, db]) => ({ at: timeIn(span, n.start + (at - from) * quarter) - start, db: db + hit }))];
    return out.length > 1 || out[0].db ? out : undefined;
  };

  const notes: SungNote[] = [];
  const holding = new Map<string, SungNote>(), sliding = new Map<string, SungNote>();
  const times = new Map<number, number>();
  order.forEach((measure, span) => {
    const time = (times.get(measure) ?? 0) + 1;
    times.set(measure, time);
    for (const n of byMeasure[measure]) {
      if (!n.pitch) continue;
      const start = timeIn(span, n.start), end = timeIn(span, n.start + n.length), midi = midiOf(n.pitch);
      const before = holding.get(n.voice), from = sliding.get(n.voice);
      if (from && Math.abs(from.start + from.length - start) < 0.001) from.slideTo = midi;
      sliding.delete(n.voice);
      if (n.tieStop && before && before.midi === midi && Math.abs(before.start + before.length - start) < 0.001) {
        const more = markedAt(n, span, start), offset = start - before.start;
        if (more || before.marked) before.marked = [...(before.marked ?? [{ at: 0, db: 0 }]), ...(more ?? [{ at: 0, db: 0 }]).map((x) => ({ at: x.at + offset, db: x.db }))];
        before.length = end - before.start;
        before.ids.push(n.id);
      } else {
        const word = syllableAt(n, byMeasure[measure].filter((x) => x.voice === n.voice), time);
        notes.push({ ids: [n.id], voice: n.voice, midi, start, length: end - start, lyric: word ? word.text + (/begin|middle/.test(word.syllabic) ? "-" : "") : "" });
        const made = notes.at(-1)!, marked = markedAt(n, span, start), { short } = touch(n.touch);
        if (marked) made.marked = marked;
        if (follow && short < 1 && !n.tieStart) made.short = short;
        if (n.grace.length) made.grace = n.grace.map(midiOf);
      }
      if (n.slide) sliding.set(n.voice, holding.get(n.voice) && n.tieStop ? holding.get(n.voice)! : notes.at(-1)!);
      if (n.tieStart) holding.set(n.voice, before && n.tieStop && before.ids.at(-1) === n.id ? before : notes.at(-1)!);
      else holding.delete(n.voice);
    }
  });
  return { notes, spans, duration: now, bpm, timeIn };
}
