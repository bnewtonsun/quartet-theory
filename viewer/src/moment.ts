/** What is sung at one moment, for lighting it in the drawn music and on the original page. */
import type { Reading } from "./contract.ts";
import type { Performance } from "./performance.ts";
import { type Note, type Score, verseAt } from "./score.ts";

/** A place in the printed music, and whether it is sung there for the first time, the second, and so on. */
export interface Place { measure: number; tick: number; time: number }
/** A syllable on the page: its note, and which of the lines of words under that note, from 0. */
export interface Word { noteId: string; line: number }

/** Where the music is after so many seconds. */
export function placeAt(performance: Performance, seconds: number): Place {
  const { spans } = performance, i = Math.max(0, spans.findLastIndex((s) => s.start <= seconds + 0.001)), span = spans[i];
  let lo = span.startTick, hi = span.endTick;
  for (let n = 0; n < 20; n++) { const mid = (lo + hi) / 2; if (performance.timeIn(i, mid) <= seconds + 0.02) lo = mid; else hi = mid; }
  return { measure: span.measure, tick: lo, time: spans.slice(0, i + 1).filter((s) => s.measure === span.measure).length };
}

/** The second at which a place is reached. Null when the measure is never sung. */
export function timeAt(performance: Performance, { measure, tick, time }: Place): number | null {
  const all = performance.spans.flatMap((s, i) => (s.measure === measure ? [i] : [])), span = all[time - 1] ?? all.at(-1);
  return span === undefined ? null : performance.timeIn(span, tick);
}

/** The syllables that are being sung. One that is stretched over several notes lasts until the singer takes the next one or rests. */
export function wordsAt(score: Score, { measure, tick, time }: Place): Word[] {
  const out: Word[] = [];
  for (const voice of score.voices) {
    const line = score.notes.filter((n) => n.voice === voice.id);
    let i = line.findLastIndex((n) => n.start <= tick + 0.5);
    const now = line[i];
    if (!now?.pitch || now.measure !== measure || now.start + now.length <= tick + 0.5) continue;
    for (; i >= 0; i--) {
      const n = line[i], word = lineOf(n, line, n.measure === measure ? time : 1);
      if (word !== null) {
        // Singers often share the words that are printed for one of them. Then the newer word counts.
        const newer = n !== now && score.notes.some((o) => o.voice !== n.voice && o.start > n.start && o.start <= tick + 0.5 && o.lyrics.some(Boolean));
        if (!newer) out.push({ noteId: n.id, line: word });
        break;
      }
      const before = line[i - 1];
      if (!before?.pitch || before.start + before.length < n.start - 0.5) break;
    }
  }
  return out;
}

function lineOf(note: Note, line: Note[], time: number): number | null {
  const verse = verseAt(line.filter((n) => n.measure === note.measure), time);
  return note.lyrics[verse - 1] ? note.lyrics.slice(0, verse - 1).filter(Boolean).length : null;
}

/** A stretch of a page, as fractions of it. */
export interface Stretch { page: number; left: number; top: number; width: number; height: number }

interface Row { page: number; top: number; bottom: number; onsets: { start: number; x: number; width: number }[] }

/** Finds a moment on the original pages. The reader says where each notehead is, and the words stand between or right below the staves. */
export function placesOnPages(score: Score, reading: Reading): (place: Place) => Stretch | null {
  const rows: Row[] = [], rowOf = new Map<number, Row>();
  let left = 0;
  score.measures.forEach((_, measure) => {
    const all = score.notes.flatMap((n) => { const r = n.measure === measure ? reading.notes[n.id] : undefined; return r?.box && r.page ? [{ start: n.start, page: r.page, box: r.box }] : []; });
    if (!all.length) return;
    const { page } = all[0], here = all.filter((n) => n.page === page), first = Math.min(...here.map((n) => n.box[0]));
    let row = rows.at(-1);
    // A new line of music starts where the notes jump back to the left.
    if (!row || row.page !== page || first < left + 0.01) rows.push(row = { page, top: 1, bottom: 0, onsets: [] });
    left = first;
    rowOf.set(measure, row);
    for (const { start, box: [x, y, w, h] } of here) {
      row.top = Math.min(row.top, y);
      row.bottom = Math.max(row.bottom, y + h);
      const same = row.onsets.find((o) => Math.abs(o.start - start) < 0.5);
      if (same) same.x = Math.min(same.x, x); else row.onsets.push({ start, x, width: w });
    }
  });
  for (const row of rows) {
    row.onsets.sort((a, b) => a.start - b.start);
    row.onsets = row.onsets.filter((o, i) => i === 0 || o.x > row.onsets[i - 1].x);
  }
  // Words are centered on their note, so a stretch begins a little before it.
  const edge = (row: Row, i: number): number => { const { x, width } = row.onsets[i], before = row.onsets[i - 1]; return x - Math.min(1.4 * width, before ? 0.4 * (x - before.x) : width); };
  return ({ measure, tick }) => {
    const row = rowOf.get(measure);
    if (!row) return null;
    const i = Math.max(row.onsets.findLastIndex((o) => o.start <= tick + 0.5), row.onsets.findIndex((o) => o.start >= score.measures[measure].start));
    if (i < 0) return null;
    const at = rows.indexOf(row), above = rows[at - 1]?.page === row.page ? rows[at - 1].bottom : 0, below = rows[at + 1]?.page === row.page ? rows[at + 1].top : 1;
    const from = Math.max(0, edge(row, i)), to = Math.min(1, row.onsets[i + 1] ? edge(row, i + 1) : row.onsets[i].x + 3.5 * row.onsets[i].width, from + 0.14);
    const top = Math.max(row.top - 0.02, (row.top + above) / 2), bottom = Math.min(row.bottom + 0.03, (row.bottom + below) / 2);
    return { page: row.page, left: from, top, width: to - from, height: bottom - top };
  };
}
