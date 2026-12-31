/** Sung tracks that vocals/ has added to a project: where every note is in the audio, and what a click plays. */
import { sha256 } from "./contract.ts";
import { type Balanced, meanLevel } from "./balance.ts";
import type { Performance, Span, SungNote } from "./performance.ts";
import { midiOf, parsePitch, quarters } from "./pitch.ts";
import type { Score } from "./score.ts";
import type { HeldNote } from "./slow.ts";

const FOLDER = "vocals/tracks/";
/** How long before its beat a syllable may begin when the song file does not say. */
const ONSET = 0.1;

interface SongNote { noteIds: string[]; at: string; duration: string; pitch: string; word?: string; extends?: true; phonemes?: { symbol: string; start?: number }[]; loudness?: number; balance?: number; gap?: number }
interface SongFile { scoreSha256: string; order: { measureId: string; at: string }[]; tempo: { at: string; bpm: number }[]; parts: { voice: string; level?: number; notes: SongNote[] }[] }
interface TracksFile { songSha256: string; parts: Record<string, { file: string; songStart: number; db: number; pan: number }> }

export interface Track { voice: string; bytes: Uint8Array; songStart: number; db: number; pan: number; /** What takes the balance out of the singing again. */ even: Course; /** When each sound of each note begins, for singing at another speed. */ notes: HeldNote[] }
/** Changes of volume: seconds in the song, and decibels from there on. */
export type Course = { at: number; level: number }[];
/** A stretch of one singer's track, in seconds of the song. */
export interface Clip { voice: string; from: number; to: number }

export interface Tracks {
  tracks: Track[];
  /** The corrected score that was sung. */
  scoreSha256: string;
  /** The word that was sung on each note, by note id. A word of two syllables stands at both, and different verses have a slash between them. */
  words: Record<string, string>;
  /** `speed` is 1 for the song as it was sung, and 0.5 for half as fast. */
  perform(score: Score, speed?: number): Performance;
  /** What turns the balance in the singing into the one that is wanted now, for each singer. Null when nothing differs.
   *  Both lists come from what `perform` gives. `usual` has the levels before a person changed any. */
  toBalance(now: Balanced[], usual: Balanced[]): Map<string, Course> | null;
  /** The second at which a singer begins the note that is on the beat at `seconds`, its first consonant included. */
  entry(voice: string, seconds: number): number;
  /** How many half steps the singing is above the score. A transposed song keeps the singing that it had. */
  above(score: Score): number;
  /** What a click on a note plays: the time through nearest to `position`, or null for a note that was not sung. */
  syllable(noteId: string, position: number): Clip | null;
}

/** Null when the project has no sung tracks. Throws when it has some that cannot be used. */
export async function openTracks(files: Record<string, Uint8Array>): Promise<Tracks | null> {
  const list = files[`${FOLDER}tracks.json`], sung = files[`${FOLDER}song.json`];
  if (!list || !sung) return null;
  const read = <T>(bytes: Uint8Array): T => JSON.parse(new TextDecoder().decode(bytes)) as T;
  const { songSha256, parts } = read<TracksFile>(list), song = read<SongFile>(sung);
  if (songSha256 !== (await sha256(sung))) throw new Error("The sung tracks and their song file do not belong together.");
  if (!song.order.length || !song.tempo.length) throw new Error("The song file of the sung tracks is not complete.");

  // The time at which each tempo begins, so that any place in the song can be turned into seconds.
  const tempo: { at: number; bpm: number; seconds: number }[] = [];
  for (const t of song.tempo) {
    const at = quarters(t.at), last = tempo.at(-1);
    tempo.push({ at, bpm: t.bpm, seconds: last ? last.seconds + ((at - last.at) * 60) / last.bpm : 0 });
  }
  const seconds = (at: number): number => { const t = tempo.findLast((x) => x.at <= at + 1e-9) ?? tempo[0]; return t.seconds + ((at - t.at) * 60) / t.bpm; };

  interface Timed { note: SongNote; start: number; end: number }
  const timed = new Map(song.parts.map((p) => [p.voice, p.notes.map((note): Timed => ({ note, start: seconds(quarters(note.at)), end: seconds(quarters(note.at) + quarters(note.duration)) }))]));
  const onset = (n: Timed): number => (n.note.extends ? n.start : n.start + (n.note.phonemes?.[0]?.start ?? -ONSET));
  const where = new Map<string, { voice: string; index: number }[]>();
  for (const [voice, notes] of timed) notes.forEach((n, index) => { for (const id of n.note.noteIds) where.set(id, [...(where.get(id) ?? []), { voice, index }]); });

  const held = ({ note, start, end }: Timed): HeldNote => ({ start, end: end - (note.gap ?? 0), sounds: (note.phonemes ?? []).map((p) => ({ symbol: p.symbol, at: start + (p.start ?? 0) })) });
  const loud = new Map(song.parts.map((p) => [p.voice, p.level ?? 0]));
  const tracks = Object.entries(parts).flatMap(([voice, p]): Track[] => {
    const bytes = files[FOLDER + p.file];
    return bytes ? [{ voice, bytes, songStart: p.songStart, db: p.db, pan: p.pan, even: (timed.get(voice) ?? []).map((n) => ({ at: n.start, level: -(n.note.loudness ?? 0) - (loud.get(voice) ?? 0) })), notes: (timed.get(voice) ?? []).map(held) }] : [];
  });
  if (!tracks.length) throw new Error("The audio of the sung tracks is missing.");
  const words = new Map<string, Set<string>>();
  for (const n of song.parts.flatMap((p) => p.notes)) if (n.word && !n.extends && n.noteIds.length) words.set(n.noteIds[0], (words.get(n.noteIds[0]) ?? new Set()).add(n.word));
  return {
    tracks, scoreSha256: song.scoreSha256, words: Object.fromEntries([...words].map(([id, all]) => [id, [...all].join("/")])),

    above(score) {
      const now = new Map(score.notes.map((n) => [n.id, n.pitch])), found = new Map<number, number>();
      // A corrected note differs too, so the most common difference counts.
      for (const n of song.parts.flatMap((p) => p.notes)) { const p = now.get(n.noteIds[0]); if (p) { const by = midiOf(parsePitch(n.pitch)) - midiOf(p); found.set(by, (found.get(by) ?? 0) + 1); } }
      return [...found].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    },

    toBalance(now, usual) {
      const out = new Map<string, Course>();
      let i = 0, differs = false;
      for (const [voice, all] of timed) out.set(voice, all.map((n) => {
        const wanted = meanLevel(now[i]), had = n.note.balance ?? meanLevel(usual[i]);
        i++;
        const by = wanted === undefined || had === undefined ? 0 : wanted - had, level = Math.abs(by) < 0.15 ? 0 : by;
        differs ||= level !== 0;
        return { at: n.start, level };
      }));
      return differs ? out : null;
    },

    entry(voice, at) {
      const n = timed.get(voice)?.find((x) => Math.abs(x.start - at) < 0.02);
      return n ? onset(n) : at;
    },

    perform(score, speed = 1) {
      const known = new Set(score.notes.map((n) => n.id)), starts: number[] = [], spans: Span[] = [];
      song.order.forEach((o, i) => {
        const measure = score.measures.findIndex((m) => m.id === o.measureId);
        if (measure < 0) return;
        const m = score.measures[measure], at = quarters(o.at), next = song.order[i + 1];
        starts.push(at);
        spans.push({ measure, startTick: m.start, endTick: m.start + m.length, start: seconds(at) / speed, end: seconds(next ? quarters(next.at) : at + m.length / score.ticksPerQuarter) / speed });
      });
      if (!spans.length) throw new Error("The sung tracks belong to other music.");
      const notes = [...timed].flatMap(([voice, all]) => all.map((n): SungNote => ({
        ids: n.note.noteIds.filter((id) => known.has(id)), voice, midi: midiOf(parsePitch(n.note.pitch)), start: n.start / speed, length: (n.end - n.start) / speed, lyric: n.note.word ?? "",
      })));
      return { notes, spans, duration: spans.at(-1)!.end, bpm: song.tempo[0].bpm * speed, timeIn: (span, tick) => seconds(starts[span] + (tick - spans[span].startTick) / score.ticksPerQuarter) / speed };
    },

    syllable(noteId, position) {
      const all = where.get(noteId);
      if (!all) return null;
      const { voice, index } = all.findLast((x) => onset(timed.get(x.voice)![x.index]) <= position + 0.01) ?? all[0], notes = timed.get(voice)!;
      let last = index;
      while (!notes[last].note.gap && notes[last + 1]?.note.extends) last++;
      const end = notes[last].end - (notes[last].note.gap ?? 0), next = notes[last + 1];
      return { voice, from: Math.max(0, onset(notes[index])), to: next ? Math.min(end, onset(next)) : end };
    },
  };
}
