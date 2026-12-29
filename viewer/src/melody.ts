/** Who has the melody, as the analysis says, and a person's correction of it. */
import type { Edit, MelodyTurn } from "./contract.ts";
import { quarters } from "./pitch.ts";
import { inQuarters, nextId } from "./review.ts";
import { type Note, type Score, syllableAt } from "./score.ts";

/** A stretch in which one singer has the melody, in ticks from the start of the piece as printed. */
export interface Passage { from: number; to: number; voice: string; turn: MelodyTurn }

const endOf = (score: Score): number => { const m = score.measures.at(-1); return m ? m.start + m.length : 0; };

export function passagesOf(score: Score, turns: MelodyTurn[] = []): Passage[] {
  const starts = new Map(score.measures.map((m) => [m.id, m.start]));
  const all = turns.flatMap((turn) => { const m = starts.get(turn.measureId); return m === undefined ? [] : [{ from: m + Math.round(quarters(turn.offset) * score.ticksPerQuarter), voice: turn.voice, turn }]; });
  return all.map((p, i) => ({ ...p, to: all[i + 1]?.from ?? endOf(score) }));
}
export const passageAt = (passages: Passage[], tick: number): Passage | undefined => passages.findLast((p) => p.from <= tick);

/** The notes that the melody goes through, in the order of the page. Where a part divides, one note stands for it. */
export function melodyNotes(score: Score, passages: Passage[]): Note[] {
  const at = new Map<number, Note>();
  for (const n of score.notes) if (n.pitch && !at.has(n.start) && passageAt(passages, n.start)?.voice === n.voice) at.set(n.start, n);
  return [...at.values()].sort((a, b) => a.start - b.start);
}

/** Where the words that a singer sings from here come to an end. The words may be printed for somebody else who sings with them. */
export function endOfWords(score: Score, voice: string, from: number): number {
  const line = score.notes.filter((n) => n.voice === voice && n.start >= from).sort((a, b) => a.start - b.start);
  const wordOn = (n: Note): string => [voice, ...score.voices.map((v) => v.id)].map((v) => {
    const theirs = score.notes.filter((x) => x.voice === v && x.measure === n.measure), here = theirs.find((x) => x.start === n.start);
    return here ? syllableAt(here, theirs, 1)?.text ?? "" : "";
  }).find(Boolean) ?? "";
  const quarter = score.ticksPerQuarter;
  let ended = false, end = from;
  for (const n of line) {
    const word = n.pitch && !n.tieStop ? wordOn(n) : "";
    // The last syllable can go on over several notes.
    if (ended && (!n.pitch || word)) return end;
    if (!n.pitch && end > from && n.length >= quarter) return end;
    if (n.pitch) end = n.start + n.length;
    if (/[,.;?!:]["”’')]*$/.test(word) && end - from >= 2 * quarter) ended = true;
  }
  return end > from ? end : endOf(score);
}

/** Records that a singer has the melody from one place to another. */
export function decideMelody(score: Score, edits: Edit[], from: number, to: number, voice: string, before?: string): Edit[] {
  const m = score.measures.findLast((x) => x.start <= from) ?? score.measures[0];
  return [...edits, { id: nextId(edits), op: "set", field: "melody", at: { measureId: m.id, offset: inQuarters(score, from - m.start) }, duration: inQuarters(score, to - from), ...(before ? { before } : {}), after: voice, by: { kind: "person" } }];
}
