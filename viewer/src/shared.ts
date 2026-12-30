/** Whose words a singer sings who has none of their own in a measure. Mostly one line of words is printed for all four. */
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
