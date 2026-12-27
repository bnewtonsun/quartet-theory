/** Cuts the score at every moment a note starts or stops, and works out how each note behaves in its own line. */
import { midi, mod12 } from "./pitch.ts";
import type { Score, ScoreNote } from "./musicxml.ts";

export type NonChordKind = "passing" | "neighbor" | "suspension" | "anticipation" | "pedal" | "other";

/** One sung note, with tied notes joined together. */
interface Sung {
  start: number;
  end: number;
  midi: number;
}

export interface SliceNote {
  note: ScoreNote;
  pc: number;
  midi: number;
  /** What the note would be if it is not part of the chord, going by the notes on either side of it. */
  ornament: NonChordKind;
  /** The singer's next note is one step lower. */
  falls: boolean;
  /** Joined length, in beats. */
  sungBeats: number;
}

export interface Slice {
  start: number;
  end: number;
  measure: number;
  beats: number;
  onBeat: boolean;
  onDownbeat: boolean;
  notes: SliceNote[];
  bass: SliceNote;
  pcs: Set<number>;
  /** The music pauses or a sentence ends here. */
  endsPhrase: boolean;
}

const isStep = (a: number, b: number): boolean => Math.abs(a - b) >= 1 && Math.abs(a - b) <= 2;

export function cutSlices(score: Score): Slice[] {
  const lines = new Map<string, ScoreNote[]>();
  for (const n of score.notes) lines.set(n.voice, [...(lines.get(n.voice) ?? []), n]);

  const sungOf = new Map<ScoreNote, { sung: Sung; before?: Sung; after?: Sung }>();
  for (const line of lines.values()) {
    line.sort((a, b) => a.start - b.start);
    const joined: { sung: Sung; notes: ScoreNote[] }[] = [];
    for (const n of line) {
      const last = joined.at(-1);
      if (n.tiedFromPrevious && last && last.sung.end === n.start && last.sung.midi === midi(n.pitch)) {
        last.sung.end = n.end;
        last.notes.push(n);
      } else joined.push({ sung: { start: n.start, end: n.end, midi: midi(n.pitch) }, notes: [n] });
    }
    joined.forEach(({ sung, notes }, i) => {
      const before = joined[i - 1]?.sung, after = joined[i + 1]?.sung;
      for (const n of notes) sungOf.set(n, { sung, before: before?.end === sung.start ? before : undefined, after: after?.start === sung.end ? after : undefined });
    });
  }

  const slices: Slice[] = [];
  score.measures.forEach((m, measure) => {
    const here = score.notes.filter((n) => n.measure === measure && n.end > n.start);
    const cuts = [...new Set(here.flatMap((n) => [n.start, n.end]))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [start, end] = [cuts[i], cuts[i + 1]];
      const sounding = here.filter((n) => n.start <= start && n.end > start);
      if (!sounding.length) continue;
      const offset = start - m.start;
      const notes = sounding.map((note): SliceNote => {
        const { sung, before, after } = sungOf.get(note)!;
        const beats = (sung.end - sung.start) / m.beat;
        return { note, pc: mod12(sung.midi), midi: sung.midi, ornament: ornament(sung, before, after, start, beats), falls: after !== undefined && isStep(sung.midi, after.midi) && after.midi < sung.midi, sungBeats: beats };
      });
      // A pickup measure counts its beats back from the barline.
      const short = measure === 0 && score.measures[1] && m.length < score.measures[1].length ? score.measures[1].length - m.length : 0;
      const bass = notes.reduce((a, b) => (b.midi < a.midi ? b : a));
      const stopsHere = sounding.filter((n) => n.end === end);
      slices.push({
        start, end, measure, notes, bass, beats: (end - start) / m.beat,
        onBeat: (offset + short) % m.beat === 0, onDownbeat: offset + short === 0,
        pcs: new Set(notes.map((n) => n.pc)),
        endsPhrase: stopsHere.some((n) => n.fermata || n.endsPhrase) && stopsHere.length === sounding.length,
      });
    }
  });
  slices.forEach((s, i) => { if (!slices[i + 1] || slices[i + 1].start > s.end) s.endsPhrase = true; });
  return slices;
}

function ornament(sung: Sung, before: Sung | undefined, after: Sung | undefined, now: number, beats: number): NonChordKind {
  if (before && after && isStep(before.midi, sung.midi) && isStep(sung.midi, after.midi)) {
    if (before.midi === after.midi) return "neighbor";
    if (Math.sign(sung.midi - before.midi) === Math.sign(after.midi - sung.midi)) return "passing";
  }
  if (after && isStep(sung.midi, after.midi) && (sung.start < now || before?.midi === sung.midi)) return "suspension";
  if (after && after.midi === sung.midi && beats < 1) return "anticipation";
  if (beats >= 3 && sung.start < now) return "pedal";
  return "other";
}
