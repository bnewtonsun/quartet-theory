/** Whose words a singer sings who has none of their own in a measure. Mostly one line of words is printed for all four. */
import type { Edit } from "./contract.ts";
import { isApplied } from "./edits.ts";
import { decide } from "./review.ts";
import { type Note, type Score, syllableAt } from "./score.ts";
import { plainWord } from "./spelling.ts";

export interface Shared { voice: string; words: string }

const place = (voice: string): number => { const i = "LTRB".indexOf(voice); return i < 0 ? 9 : i; };
/** The two singers of one staff. */
const SAME_STAFF = ["TL", "LT", "RB", "BR"];

/** Null when the singer has words there, or when nobody has a word on one of the singer's notes. It chooses as `lenders_for` in `vocals/build_song.py` does. */
export function sharedWords(score: Score, measure: number, voice: string): Shared | null {
  const here = score.notes.filter((n) => n.measure === measure && n.pitch), lineOf = (v: string): Note[] => here.filter((n) => n.voice === v);
  if (lineOf(voice).some((n) => n.lyrics.some(Boolean))) return null;
  const starts = [...new Set(lineOf(voice).filter((n) => !n.tieStop).map((n) => n.start))].sort((a, b) => a - b);
  /** What each of the others has, by the time of its note. */
  const printed = new Map(score.voices.filter((v) => v.id !== voice).sort((a, b) => place(a.id) - place(b.id)).map((v) => {
    const line = lineOf(v.id), words = new Map<number, { text: string; goesOn: boolean }>();
    for (const n of line) { const s = syllableAt(n, line, 1); if (s && s.text !== "_") words.set(n.start, { text: s.text, goesOn: /begin|middle/.test(s.syllabic) }); }
    return [v.id, words] as const;
  }));
  const order = [...printed.keys()].filter((v) => printed.get(v)!.size);
  const differ = (a: string, b: string): boolean => [...printed.get(a)!].some(([at, w]) => printed.get(b)!.has(at) && plainWord(printed.get(b)!.get(at)!.text) !== plainWord(w.text));
  let lenders = order;
  if (order.some((a) => order.some((b) => differ(a, b)))) {
    const fits = (v: string): number => [...printed.get(v)!.keys()].reduce((sum, at) => sum + (starts.includes(at) ? 1 : -1), 0);
    const agree = (v: string): number => order.filter((o) => !differ(v, o)).length, beside = (v: string): number => Number(SAME_STAFF.includes(voice + v));
    const [first] = [...order].sort((a, b) => fits(b) - fits(a) || agree(b) - agree(a) || beside(b) - beside(a));
    lenders = [first, ...order.filter((v) => v !== first && !differ(first, v))];
  }
  const sung = starts.flatMap((at) => { const from = lenders.find((v) => printed.get(v)!.has(at)); return from ? [{ from, ...printed.get(from)!.get(at)! }] : []; });
  return sung.length ? { voice: sung[0].from, words: sung.map((s) => s.text.replace(/[-–—]+$/, "") + (s.goesOn ? "-" : " ")).join("").trim() } : null;
}

const textAt = (note: Note | undefined, verse: number): string => note?.lyrics[verse - 1]?.text ?? "";
const wordsOf = (note: Note): number => note.lyrics.filter(Boolean).length;

/** One row of the words that all singers have in a measure: when it is sung, a word for each verse, and the notes that begin there. */
export interface Together { start: number; words: string[]; notes: Note[] }

/** The words of a measure as one line for all. Where singers differ, it takes the singer who has the most words there. */
export function togetherIn(score: Score, measure: number, verses: number): Together[] {
  const here = score.notes.filter((n) => n.measure === measure && n.pitch && (!n.tieStop || wordsOf(n))), voices = mostWords(score, here);
  return [...Map.groupBy(here, (n) => n.start)].sort(([a], [b]) => a - b).map(([start, notes]) => {
    notes.sort((a, b) => voices.indexOf(a.voice) - voices.indexOf(b.voice));
    return { start, notes, words: Array.from({ length: verses }, (_, i) => notes.map((n) => textAt(n, i + 1)).find(Boolean) ?? "") };
  });
}

/** The singers, the one with the most words first. Of equals, the lead comes first. */
function mostWords(score: Score, notes: Note[]): string[] {
  const count = (voice: string): number => notes.reduce((sum, n) => sum + (n.voice === voice ? wordsOf(n) : 0), 0);
  return score.voices.map((v) => v.id).sort((a, b) => count(b) - count(a) || place(a) - place(b));
}

/** Records one line of words for all singers. The first singer of each row has the words, and nobody else has any of their own there. */
export function singTogether(score: Score, edits: Edit[], rows: Together[]): Edit[] {
  let out = edits;
  for (const { words, notes: [first, ...others] } of rows) words.forEach((value, i) => {
    const verse = i + 1;
    if (textAt(first, verse) !== value) out = decide(score, out, first.id, { field: "lyric", value, verse });
    for (const n of others) if (textAt(n, verse)) out = decide(score, out, n.id, { field: "lyric", value: "", verse });
  });
  return out;
}

/** The notes of singers whose whole line somebody wrote although another singer has the same ones there, so that one line is enough for both.
 *  A line that is printed for a singer stays, also when a word of it was corrected. */
export function writtenTwice(score: Score, edits: Edit[]): Set<string> {
  const written = new Set(edits.filter((e) => e.field === "lyric" && e.op === "set" && e.after && isApplied(e)).map((e) => e.noteId));
  const out = new Set<string>(), touched = score.notes.filter((n) => written.has(n.id) && wordsOf(n));
  for (const measure of new Set(touched.map((n) => n.measure))) {
    let here = score.notes.filter((n) => n.measure === measure && n.pitch);
    // The lead keeps the words if everybody's were written.
    for (const voice of score.voices.map((v) => v.id).sort((a, b) => place(b) - place(a))) {
      const line = here.filter((n) => n.voice === voice && wordsOf(n));
      if (!line.length || !line.every((n) => written.has(n.id))) continue;
      const without = here.map((n) => (n.voice === voice ? { ...n, lyrics: [] } : n)), lender = sharedWords({ ...score, notes: without }, measure, voice)?.voice;
      const at = new Map(here.filter((n) => n.voice === lender && !n.tieStop).map((n) => [n.start, n]));
      const same = (n: Note): boolean => { const o = at.get(n.start); return Array.from({ length: Math.max(n.lyrics.length, o?.lyrics.length ?? 0) }, (_, i) => plainWord(textAt(n, i + 1)) === plainWord(textAt(o, i + 1))).every(Boolean); };
      if (!lender || !here.filter((n) => n.voice === voice && (!n.tieStop || wordsOf(n))).every(same)) continue;
      for (const n of line) out.add(n.id);
      here = without;
    }
  }
  return out;
}
