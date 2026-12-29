/** The plan that singers make together for one song: the line of the story, its sections, and what they wrote. No screen here. */
import { midiOf } from "./pitch.ts";
import type { Performance } from "./performance.ts";
import { type Note, type Score, type Syllable, syllableAt } from "./score.ts";

/** What a note is about: the story that the singers tell, or how they sing it. */
export type Kind = "story" | "singing";
export interface PlanNote { id: string; at: number; kind: Kind; text: string }
export interface PlanSection {
  at: number;
  /** Sections with the same letter have the same melody. */
  letter: string;
  name: string;
  /** What happens in the story here. */
  happens?: string;
  /** What is new when this section comes back. */
  change?: string;
}
/** Every place (`at`) is counted in quarter notes from the start of the song as it is sung, so a second verse has places of its own. */
export interface Plan {
  /** The measures in the order of singing, which the places depend on. */
  measures: { id: string; length: number }[];
  /** What leads the song: its story or its beat. */
  leads?: "story" | "beat";
  story?: string;
  sections: PlanSection[];
  /** The height of the line from 0 to 1 at every quarter of a beat. Null where nothing is drawn. */
  line: (number | null)[];
  notes: PlanNote[];
  /** The high point of the song. */
  peak?: number;
  /** Where each phrase begins that has the hook. */
  hooks: number[];
}
/** Where a project keeps it, as contract/schemas/plan.schema.json describes. */
export const PLAN = "viewer/plan.json";
const VERSION = "0.28";
/** Points of the line in one quarter note. */
export const POINTS = 4;

export interface MelodyNote { at: number; length: number; midi: number; /** Steps of the staff above C0. */ step: number; word: string }
export interface MelodyBar { id: string; at: number; length: number; number: string; heading: string }
export interface Phrase { from: number; to: number; words: string }
/** The melody of a song in the order of singing. */
export interface Melody { bars: MelodyBar[]; notes: MelodyNote[]; phrases: Phrase[]; length: number }

const wordOf = (word: Syllable): string => word.text + (/begin|middle/.test(word.syllabic) ? "-" : "");

/** `singer` is the voice that has the melody, or says who has it at a moment of the printed score. */
export function melodyOf(score: Score, performance: Performance, singer: string | ((tick: number) => string | undefined)): Melody {
  const has = (n: Note): boolean => n.voice === (typeof singer === "string" ? singer : singer(n.start)), sungBy = new Map<MelodyNote, string>();
  const quarter = score.ticksPerQuarter, bars: MelodyBar[] = [], notes: MelodyNote[] = [], times = new Map<number, number>();
  /** The words of another singer, by when they are sung. */
  const wordsOf = (other: string): Map<number, string> => {
    const out = new Map<number, string>(), turns = new Map<number, number>();
    performance.spans.forEach((span, i) => {
      const m = score.measures[span.measure], time = (turns.get(span.measure) ?? 0) + 1, line = score.notes.filter((n) => n.measure === span.measure && n.voice === other);
      turns.set(span.measure, time);
      for (const n of line) { const word = syllableAt(n, line, time); if (word) out.set(Math.round((bars[i].at + (n.start - m.start) / quarter) * 8), wordOf(word)); }
    });
    return out;
  };
  let at = 0, tied = null as MelodyNote | null;
  for (const span of performance.spans) {
    const m = score.measures[span.measure], time = (times.get(span.measure) ?? 0) + 1;
    times.set(span.measure, time);
    bars.push({ id: m.id, at, length: m.length / quarter, number: m.pickup ? "" : m.number, heading: m.marks.map((k) => k.text).find((t) => /^\W*(intro|verse|chorus|refrain|bridge|interlude|reprise|tag|coda|patter)/i.test(t)) ?? "" });
    const there = score.notes.filter((n) => n.measure === span.measure), lines = Map.groupBy(there, (n) => n.voice);
    for (const n of there.filter(has).sort((a, b) => a.start - b.start)) {
      const line = lines.get(n.voice)!;
      if (!n.pitch) { tied = null; continue; }
      const start = at + (n.start - m.start) / quarter, length = n.length / quarter, midi = midiOf(n.pitch);
      if (n.tieStop && tied?.midi === midi && Math.abs(tied.at + tied.length - start) < 0.01) tied.length += length;
      else {
        const word = syllableAt(n, line, time);
        notes.push(tied = { at: start, length, midi, step: n.pitch.octave * 7 + "CDEFGAB".indexOf(n.pitch.step), word: word ? wordOf(word) : "" });
        sungBy.set(tied, n.voice);
      }
      if (!n.tieStart) tied = null;
    }
    at += m.length / quarter;
  }
  // Words are often printed only for one singer, and the others share them.
  for (const [voice, theirs] of Map.groupBy(notes, (n) => sungBy.get(n)!)) {
    if (theirs.filter((n) => n.word).length >= theirs.length / 5) continue;
    const other = score.voices.filter((v) => v.id !== voice).map((v) => wordsOf(v.id)).sort((a, b) => b.size - a.size)[0];
    if (other) for (const n of theirs) n.word ||= other.get(Math.round(n.at * 8)) ?? "";
  }
  return { bars, notes, phrases: phrasesOf(notes, at), length: at };
}

/** A line of the words begins with a capital letter after a comma, a stop, a rest or a long note. Without such signs, a long rest divides the melody. */
export function phrasesOf(notes: MelodyNote[], length: number): Phrase[] {
  const out: MelodyNote[][] = [];
  let word = "", sincePunctuation = false;
  notes.forEach((n, i) => {
    const before = notes[i - 1], rest = before ? n.at - before.at - before.length : 0, now = out.at(-1);
    // "I" is always a capital, so it only counts after a rest.
    const capital = (rest > 0.4 || !/^I(['’]\p{L}+)?\W*$/u.test(n.word)) && /^["“‘'(]*\p{Lu}/u.test(n.word) && !/-$/.test(word);
    if (!now || (now.length > 2 && ((capital && (sincePunctuation || rest > 0.4 || before!.length >= 2)) || rest >= 2 || (rest >= 1 && /[.;?!:]["”’']*$/.test(word))))) out.push([n]); else now.push(n);
    if (n.word) { word = n.word; sincePunctuation = /[,.;?!:]["”’')]*$/.test(word); }
  });
  return out.map((p, i) => ({ from: p[0].at, to: out[i + 1]?.[0].at ?? length, words: joined(p) })).filter((p) => p.words || out.length < 200);
}
// A repeat can leave a word after its first syllable. The capital letter of the next verse shows it.
export const joined = (notes: MelodyNote[]): string => notes.map((n) => n.word && (n.word.endsWith("-") ? n.word.slice(0, -1) : `${n.word} `)).join("").replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").trim();
/** The words from one place to another. */
export const wordsIn = (song: Melody, from: number, to: number): string => joined(song.notes.filter((n) => n.at >= from - 0.01 && n.at < to - 0.01));

/** One measure as it is sung, for the analyzer's `songForm`: the melody at every half of a quarter note, and null in a rest. */
export interface SungMeasure { id: string; length: number; melody: (number | null)[]; words: string; heading?: string }
export const sungMeasures = (song: Melody): SungMeasure[] => song.bars.map((b) => ({
  id: b.id, length: b.length, words: wordsIn(song, b.at, b.at + b.length), ...(b.heading ? { heading: b.heading } : {}),
  melody: Array.from({ length: Math.round(b.length * 2) }, (_, i) => song.notes.find((n) => n.at <= b.at + i / 2 + 0.01 && n.at + n.length > b.at + i / 2 + 0.01)?.midi ?? null),
}));

/** A section mostly begins at a measure, but its first words can come a little earlier. */
export function startOf(song: Melody, bar: number): number {
  const b = song.bars[bar], near = song.phrases.filter((p) => p.from > 0 && Math.abs(p.from - b.at) <= Math.min(2, b.length / 2));
  return near.sort((x, y) => Math.abs(x.from - b.at) - Math.abs(y.from - b.at))[0]?.from ?? b.at;
}

export function blank(song: Melody, form: { from: number; letter: string; name: string }[]): Plan {
  const sections = form.map((s, i) => ({ at: i ? startOf(song, s.from) : 0, letter: s.letter, name: s.name }));
  return { measures: song.bars.map(({ id, length }) => ({ id, length })), sections: sections.length ? sections : [{ at: 0, letter: "A", name: "" }], line: Array<null>(points(song)).fill(null), notes: [], hooks: [] };
}
export const points = (song: { length: number }): number => Math.round(song.length * POINTS) + 1;

const round = (x: number): number => Math.round(x * 1000) / 1000;
/** The line between two places becomes a straight stroke, as the finger moved. */
export function stroke(line: (number | null)[], from: [number, number], to: [number, number]): void {
  const [a, b] = from[0] <= to[0] ? [from, to] : [to, from], first = Math.max(0, Math.round(a[0] * POINTS)), last = Math.min(line.length - 1, Math.round(b[0] * POINTS));
  for (let i = first; i <= last; i++) {
    const share = last === first ? 1 : (i - first) / (last - first);
    line[i] = round(Math.min(1, Math.max(0, first === last ? to[1] : a[1] + (b[1] - a[1]) * share)));
  }
}
/** Takes the shaking of a hand out of a stroke, and lets it flow into what was drawn beside it. `reach` is in quarter notes. */
export function smooth(line: (number | null)[], from: number, to: number, reach: number): void {
  const r = Math.max(1, reach * POINTS), first = Math.max(0, Math.round(from * POINTS - 2 * r)), last = Math.min(line.length - 1, Math.round(to * POINTS + 2 * r)), old = [...line];
  for (let i = first; i <= last; i++) {
    if (old[i] === null) continue;
    let sum = 0, weight = 0;
    // Only what is joined to this point counts, so a line keeps its ends.
    for (const way of [-1, 1]) for (let k = way < 0 ? 0 : 1; k <= 2 * r; k++) {
      const x = old[i + way * k];
      if (x === null || x === undefined) break;
      const w = Math.exp(-0.5 * (k / r) ** 2);
      sum += w * x; weight += w;
    }
    line[i] = round(sum / weight);
  }
}
export function heightAt(line: (number | null)[], at: number): number | null {
  const i = Math.floor(at * POINTS), a = line[i] ?? null, b = line[i + 1] ?? null, share = at * POINTS - i;
  return a === null ? b : b === null ? a : a + (b - a) * share;
}

export function readPlan(bytes: Uint8Array | undefined, song: Melody): Plan | null {
  if (!bytes) return null;
  try {
    const { contractVersion: _, ...plan } = JSON.parse(new TextDecoder().decode(bytes)) as Plan & { contractVersion: string };
    if (!Array.isArray(plan.measures) || !Array.isArray(plan.line) || !Array.isArray(plan.notes) || !Array.isArray(plan.hooks) || !plan.sections?.length) throw new Error("incomplete");
    return moved(plan, song);
  } catch { console.error("The song map in this project is damaged and was left out."); return null; }
}
export const writePlan = (plan: Plan): Uint8Array => new TextEncoder().encode(`${JSON.stringify({ contractVersion: VERSION, ...plan })}\n`);

/** Puts a plan on the song as it is now. A correction can change the length of a measure, or how often it is sung. */
export function moved(plan: Plan, song: Melody): Plan {
  const now = song.bars.map(({ id, length }) => ({ id, length }));
  if (JSON.stringify(now) === JSON.stringify(plan.measures)) return plan;
  const places = (bars: { id: string; length: number }[]): Map<string, { at: number; length: number }> => {
    const times = new Map<string, number>(), out = new Map<string, { at: number; length: number }>();
    let at = 0;
    for (const b of bars) { const n = times.get(b.id) ?? 0; times.set(b.id, n + 1); out.set(`${b.id} ${n}`, { at, length: b.length }); at += b.length; }
    return out;
  };
  const was = [...places(plan.measures)], is = places(now);
  /** Null when the measure is gone. */
  const move = (at: number): number | null => {
    const [key, old] = was.findLast(([, b]) => b.at <= at + 1e-6) ?? was[0] ?? [], there = key ? is.get(key) : undefined;
    return old && there ? there.at + Math.min(at - old.at, there.length - 0.01) : null;
  };
  // What was written is never lost: it goes to the nearest measure before it that is still there.
  const keep = (at: number): number => { for (let x = at; x >= 0; x -= 0.5) { const y = move(x); if (y !== null) return y; } return 0; };
  const line = Array<number | null>(points(song)).fill(null);
  for (const [key, there] of is) {
    const old = was.find(([k]) => k === key)?.[1];
    if (old) for (let i = Math.ceil(there.at * POINTS); i <= (there.at + there.length) * POINTS && i < line.length; i++) line[i] = heightAt(plan.line, old.at + ((i / POINTS - there.at) / there.length) * old.length);
  }
  const sections: PlanSection[] = [];
  for (const s of plan.sections) { const at = sections.length ? keep(s.at) : 0; if (!sections.length || at > sections.at(-1)!.at) sections.push({ ...s, at }); else for (const k of ["happens", "change"] as const) if (s[k]) sections.at(-1)![k] = [sections.at(-1)![k], s[k]].filter(Boolean).join(" "); }
  return { ...plan, measures: now, sections, line, notes: plan.notes.map((n) => ({ ...n, at: keep(n.at) })), hooks: [...new Set(plan.hooks.flatMap((x) => move(x) ?? []))], ...(plan.peak === undefined ? {} : { peak: keep(plan.peak) }) };
}
