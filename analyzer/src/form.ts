/**
 * Suggests how a song divides into sections, and which of them come back.
 *
 * A section that returns with the same melody gets the same letter, which is the rule in Liz Garnett's "Song Maps"
 * (helpingyouharmonise.com). The length of four or eight measures is the usual one in the song forms that Sweet Adelines
 * International's Judging Category Description Book names, such as AABA and ABAC. This is a first suggestion for the singers,
 * who know the song better, so nothing depends on it.
 */

/** One measure as it is sung. A measure that is sung three times comes three times. */
export interface SungMeasure {
  id: string;
  /** In quarter notes. */
  length: number;
  /** The melody at every half of a quarter note, as MIDI numbers, or null in a rest. */
  melody: (number | null)[];
  words: string;
  /** A printed heading such as "Chorus" at its start. */
  heading?: string;
}
export interface Section {
  /** The first measure, counted from 0 in the order of singing. */
  from: number;
  letter: string;
  /** Empty when the page and the words do not tell. */
  name: string;
}

/** A melody that comes back is rarely the same to the last note. These were tried on songs whose form is well known. */
const ALIKE = 0.6, BEGINS_ALIKE = 0.7;
/** Up to this many measures stay one section, and up to the next number they are divided into sections of four. */
const WHOLE = 12, SHORT = 20;

const HEADING = /^\W*(intro(?:duction)?|verse|chorus|refrain|bridge|interlude|reprise|tag|coda|patter)\b\W*(\d*)/i;
export function headingOf(words: string): string {
  const m = HEADING.exec(words);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}${m[2] ? ` ${m[2]}` : ""}` : "";
}

/** How much of two melodies is the same, from 0 to 1. One of them may be higher than the other throughout, as after a key change. */
function alike(a: SungMeasure[], b: SungMeasure[]): number {
  const pairs = a.flatMap((m, i) => m.melody.map((x, k) => [x, b[i]?.melody[k] ?? null] as const)).filter(([x, y]) => x !== null || y !== null);
  if (pairs.length < 4) return 0;
  const apart = new Map<number, number>();
  for (const [x, y] of pairs) if (x !== null && y !== null) apart.set(y - x, (apart.get(y - x) ?? 0) + 1);
  return Math.max(0, ...apart.values()) / pairs.length;
}
function returns(a: SungMeasure[], b: SungMeasure[]): number {
  const n = Math.min(a.length, b.length), half = Math.ceil(n / 2);
  if (n < 3 || Math.max(a.length, b.length) > n * 1.6) return 0;
  const all = alike(a.slice(0, n), b.slice(0, n)), start = n >= 6 ? alike(a.slice(0, half), b.slice(0, half)) : 0;
  return all >= ALIKE || start >= BEGINS_ALIKE ? Math.max(all, start) : 0;
}

/** Where one stretch of the song divides into sections of four or eight measures: where the most of it comes back. */
function divide(song: SungMeasure[], from: number, to: number): number[] {
  const n = to - from;
  if (n <= WHOLE) return [from];
  const size = n <= SHORT ? 4 : 8;
  let best = { starts: [from], score: -1 };
  for (let skip = 0; skip < size; skip++) {
    const starts: number[] = [];
    for (let i = from + skip; i + size <= to; i += size) starts.push(i);
    let score = 0;
    starts.forEach((s, i) => { score += Math.max(0, ...starts.slice(0, i).map((e) => {
      const [a, b] = [song.slice(e, e + size), song.slice(s, s + size)], all = alike(a, b);
      // One that only begins alike counts less, since a wrong division finds such halves too.
      return all >= ALIKE ? all : returns(a, b) / 2;
    })); });
    if (score > best.score + 0.05) best = { starts, score };
  }
  const { starts } = best, last = starts.at(-1)! + size;
  // One measure too few or too many belongs to its neighbor. More of them are a section of their own, such as an introduction or a tag.
  if (starts[0] - from >= 2) starts.unshift(from); else starts[0] = from;
  if (to - last >= size / 2) starts.push(last);
  return starts;
}

const plain = (words: string): string => words.toLowerCase().replace(/[^\p{L}]+/gu, " ").trim();
/** Where a song that is sung more than once goes from words that change each time to words that stay, or back. */
function chorusStarts(song: SungMeasure[]): number[] {
  const turns = new Map<string, Set<string>>(), times = new Map<string, number>();
  for (const m of song) { turns.set(m.id, (turns.get(m.id) ?? new Set()).add(plain(m.words))); times.set(m.id, (times.get(m.id) ?? 0) + 1); }
  // A measure without words goes with the one before it.
  let last: boolean | null = null;
  const stays = song.map((m) => { if (times.get(m.id)! < 2) last = null; else if (plain(m.words)) last = turns.get(m.id)!.size === 1; return last; });
  const four = (from: number): boolean => stays[from] !== undefined && stays[from] !== null && [1, 2, 3].every((k) => stays[from + k] === stays[from]);
  return song.flatMap((_, i) => (i >= 4 && four(i) && four(i - 4) && stays[i] !== stays[i - 1] ? [i] : []));
}

export function songForm(song: SungMeasure[]): Section[] {
  if (!song.length) return [];
  const first = new Map<string, number>();
  song.forEach((m, i) => { if (!first.has(m.id)) first.set(m.id, i); });
  // The page itself says where these begin: a heading, a repeat, and a new time signature that stays.
  const usual = (i: number): number => song[i]?.length ?? 0, hard = [0];
  song.forEach((m, i) => {
    if (!i) return;
    const back = first.get(m.id)! < i && first.get(song[i - 1].id)! > first.get(m.id)!;
    const meter = i > 3 && i + 4 <= song.length && [1, 2, 3].every((k) => usual(i + k) === usual(i)) && [1, 2, 3].every((k) => usual(i - k) !== usual(i));
    if (back || meter || headingOf(m.heading ?? "")) hard.push(i);
  });
  for (const i of chorusStarts(song)) if (!hard.includes(i)) hard.push(i);
  hard.sort((a, b) => a - b);
  const starts = hard.flatMap((from, i) => divide(song, from, hard[i + 1] ?? song.length)).filter((s, i, all) => !i || s - all[i - 1] >= 2);
  const parts = starts.map((from, i) => ({ from, bars: song.slice(from, starts[i + 1] ?? song.length), letter: "", name: headingOf(song[from].heading ?? "") }));
  let used = 0;
  parts.forEach((p, i) => {
    const before = parts.slice(0, i).map((e) => ({ e, score: returns(e.bars, p.bars) })).sort((a, b) => b.score - a.score)[0];
    p.letter = before?.score ? before.e.letter : String.fromCharCode(65 + Math.min(25, used++));
  });
  // The same measures sung again with other words are verses. What then keeps its words is a chorus.
  const words = (p: (typeof parts)[number]): string => plain(p.bars.slice(0, -1).map((b) => b.words).join(" "));
  const turns = parts.map((p) => parts.filter((q) => q.bars[0].id === p.bars[0].id));
  const kind = turns.map((all, i) => (all.length < 2 || all.some((q) => words(q).split(" ").length < 3) ? "" : all.every((q) => words(q) === words(parts[i])) ? "Chorus" : "Verse"));
  parts.forEach((p, i) => {
    if (kind[i] === "Verse" && (!p.name || p.name === "Verse")) p.name = `Verse ${turns[i].indexOf(p) + 1}`;
    else if (kind[i] === "Chorus" && !p.name && kind.includes("Verse")) p.name = "Chorus";
  });
  return parts.map(({ from, letter, name }) => ({ from, letter, name }));
}
