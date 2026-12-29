/**
 * Says who has the melody at each moment.
 *
 * In barbershop the lead usually has it. It moves to another singer where one of these says so, the first one counting most:
 * a person, a dashed line on the page (Barbershop Harmony Society notation manual, B.11), or the notes and words. Those show
 * only the plain cases, where another part moves alone or sings the words while the lead rests, holds a note or sings "doo".
 * Where all four sing the same words together, they do not tell, and the melody stays with the lead. See README.md.
 */
import { type Edit, holds, placeOf } from "./corrections.ts";
import { quarters, type Score, type ScoreNote, type VoiceName } from "./musicxml.ts";

/** A dashed line on the page: the melody goes from one note to the other. */
export interface MelodyLine { from: string; to: string }
export interface MelodyTurn {
  measureId: string;
  offset: string;
  voice: string;
  source: "usual" | "printed" | "heard" | "person";
  /** The edit in corrections.json that said so. */
  fromCorrection?: string;
}
interface Turn { start: number; voice: string; source: MelodyTurn["source"]; editId?: string }

/** Points for each beat, tried on about 40 songs. */
const LEAD = 1, REST = 3, NEUTRAL = 2.5, ALONE = 2, HELD = 1.2, CHANGE = 4, CHANGE_BACK = 2;
/** A handover whose line back was not found lasts to the end of the words, or to the end of a song that is this close. */
const TAG = 8;

const SYLLABLE = /^(d+o+[tn]?|dm+|dum|b[ou]+m|bm|m+|ba+h?|oo+h?|a+h|u+h|loo|doop|oop|oon|hm+|bom|din|dn|ding|dong)$/;
const isNeutral = (word: string): boolean => SYLLABLE.test(word.toLowerCase().replace(/[^a-z']/g, ""));

/** One sung note, with its ties joined. `neutral` is null where no words tell. */
interface Sung { start: number; end: number; word: string; neutral: boolean | null }

function linesOf(score: Score, ids: string[]): Sung[][] {
  const q = score.ticksPerQuarter;
  const lines = ids.map((id) => {
    const out: (Sung & { midi: string })[] = [];
    for (const n of score.notes.filter((x) => x.voice === id).sort((a, b) => a.start - b.start)) {
      const last = out.at(-1), midi = `${n.pitch.step}${n.pitch.alter}${n.pitch.octave}`;
      if (last && n.start === last.start) continue; // a divided part
      if (n.tiedFromPrevious && last?.midi === midi && last.end === n.start) last.end = n.end;
      else out.push({ start: n.start, end: n.end, word: n.word, neutral: null, midi });
    }
    return out;
  });
  // Words that are printed once belong to everyone who sings with them.
  lines.forEach((line, v) => {
    let state: boolean | null = null;
    for (const n of line) {
      const word = n.word || [1, 0, 2, 3].filter((u) => u !== v).map((u) => lines[u].find((m) => m.start === n.start && m.word && Math.abs(m.end - n.end) <= q)?.word).find(Boolean);
      if (word) state = isNeutral(word);
      n.neutral = state;
    }
  });
  return lines;
}

/** How well each of tenor, lead, baritone and bass fits as the melody in every beat. */
function points(lines: Sung[][], beat: number, beats: number): number[][] {
  const starts = lines.map((line) => new Set(line.map((n) => n.start)));
  return Array.from({ length: beats }, (_, b) => {
    const from = b * beat, to = from + beat;
    const began = lines.map((line) => line.filter((n) => n.start >= from && n.start < to));
    const now = lines.map((line) => line.reduce<Sung | null>((best, n) => {
      const share = (x: Sung): number => Math.min(x.end, to) - Math.max(x.start, from);
      return share(n) > 0 && (!best || share(n) >= share(best)) ? n : best;
    }, null));
    if (!now.some(Boolean)) return [0, 0, 0, 0];
    return lines.map((_, v) => {
      let sum = v === 1 ? LEAD : 0;
      const note = now[v];
      if (!note) return sum - REST;
      if (note.neutral) sum -= NEUTRAL;
      const alone = began[v].some((n) => starts.every((s, u) => u === v || !s.has(n.start)));
      if (alone && !note.neutral) sum += ALONE;
      const others = [0, 1, 2, 3].filter((u) => u !== v && began[u].some((n) => !starts[v].has(n.start)));
      if (!began[v].length && from - note.start >= 2 * beat && others.length === 1 && !began[others[0]][0].neutral) sum -= HELD;
      return sum;
    });
  });
}

/** The likeliest way through the song: 0 to 3 for each beat. Every change has to be worth it. */
function track(all: number[][]): number[] {
  if (!all.length) return [];
  const cost = (from: number, to: number): number => (from === to ? 0 : to === 1 ? CHANGE_BACK : CHANGE);
  let sums = all[0].map((p, v) => p - (v === 1 ? 0 : CHANGE));
  const back: number[][] = [];
  for (const p of all.slice(1)) {
    const from = p.map((_, v) => [0, 1, 2, 3].reduce((best, u) => (sums[u] - cost(u, v) > sums[best] - cost(best, v) ? u : best), 0));
    back.push(from);
    sums = p.map((x, v) => sums[from[v]] - cost(from[v], v) + x);
  }
  const way = [sums.indexOf(Math.max(...sums))];
  for (const from of back.reverse()) way.unshift(from[way[0]]);
  return way;
}

/** Puts a stretch over the turns that are already there. What was below it goes on after its end. */
function cover(turns: Turn[], start: number, end: number, on: Omit<Turn, "start">): Turn[] {
  if (end <= start) return turns;
  const below = turns.findLast((t) => t.start <= end);
  return [...turns.filter((t) => t.start < start), { ...on, start }, ...(below ? [{ ...below, start: end }] : []), ...turns.filter((t) => t.start > end)];
}

/** Where a handover ends that has no line back: with the singer's words, or with the song when that is near. */
function without(score: Score, to: ScoreNote, limit: number): number {
  const last = score.measures.at(-1)!;
  if (limit === last.start + last.length && score.measures.length - to.measure <= TAG) return limit;
  const line = score.notes.filter((n) => n.start >= to.start && n.start < limit);
  // The words can be printed for another singer who sings them at the same time.
  const stop = line.find((n) => n.endsPhrase && n.measure > to.measure) ?? line.find((n) => n.endsPhrase && n.start > to.start);
  return Math.min(limit, stop ? stop.end : score.measures[to.measure].start + 2 * score.measures[to.measure].length);
}

/**
 * The melody from the start of the song. Each turn holds until the next. Empty when the score has no lead and nobody has said
 * who has the melody.
 */
export function findMelody(score: Score, voices: VoiceName[], lines: MelodyLine[] = [], edits: Edit[] = []): { turns: MelodyTurn[]; at(tick: number): string | null } {
  const last = score.measures.at(-1)!, end = last.start + last.length, beat = score.ticksPerQuarter;
  const ids = ["tenor", "lead", "baritone", "bass"].map((name) => voices.find((v) => v.name.toLowerCase() === name)?.id);
  const lead = ids[1];
  const said = edits.filter((e) => e.field === "melody" && e.op === "set" && e.at && holds(e) && voices.some((v) => v.id === e.after));
  let turns: Turn[] = lead ? [{ start: 0, voice: lead, source: "usual" }] : [];
  if (lead && ids.every((id) => id !== undefined)) {
    const sung = linesOf(score, ids), way = track(points(sung, beat, Math.ceil(end / beat)));
    for (let b = 0; b < way.length;) {
      let stop = b;
      while (way[stop] === way[b]) stop++;
      // The turn begins with the singer's own note, which may come a little after the beat.
      const place = (i: number, v: number): number => (i >= way.length ? end : sung[v].find((n) => n.start >= i * beat && n.start < (i + 1) * beat)?.start ?? i * beat);
      if (way[b] !== 1) turns = cover(turns, b ? place(b, way[b]) : 0, stop < way.length ? place(stop, way[stop]) : end, { voice: ids[way[b]], source: "heard" });
      b = stop;
    }
  }
  const byId = new Map(score.notes.map((n) => [n.id, n]));
  const drawn = lines.flatMap(({ from, to }) => { const a = byId.get(from), b = byId.get(to); return a && b && a.start < b.start ? [{ a, b }] : []; }).sort((x, y) => x.b.start - y.b.start);
  drawn.forEach(({ a, b }, i) => {
    const next = drawn[i + 1], limit = next?.b.start ?? end;
    // Up to the first line, whoever it leaves has the melody, at least on that note.
    if (!i || drawn[i - 1].b.voice !== a.voice) turns = cover(turns, a.start, b.start, { voice: a.voice, source: "printed" });
    const stays = b.voice === lead ? b.end : next?.a.voice === b.voice ? limit : without(score, b, next ? next.a.start : end);
    turns = cover(turns, b.start, stays, { voice: b.voice, source: "printed" });
  });
  for (const e of said) {
    const { start, stop } = placeOf(e, score);
    if (!turns.length) turns = [{ start: 0, voice: e.after!, source: "usual" }];
    turns = cover(turns, start, Math.min(stop, end), { voice: e.after!, source: "person", editId: e.id });
  }
  const kept = turns.filter((t, i) => {
    const before = turns.slice(0, i).at(-1);
    return t.start < end && (!before || t.voice !== before.voice || t.editId !== before.editId);
  });
  return {
    turns: kept.map(({ start, voice, source, editId }) => {
      const m = score.measures.findLast((x) => x.start <= start)!;
      return { measureId: m.id, offset: quarters(Math.round(start - m.start), score.ticksPerQuarter), voice, source, ...(editId ? { fromCorrection: editId } : {}) };
    }),
    at: (tick) => kept.findLast((t) => t.start <= tick)?.voice ?? null,
  };
}
