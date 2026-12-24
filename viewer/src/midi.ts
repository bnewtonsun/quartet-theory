/** Writes a standard MIDI file with one named track for each singer. */
import type { VoiceName } from "./contract.ts";
import type { Balanced } from "./balance.ts";
import type { Performance } from "./performance.ts";

const PER_QUARTER = 480;
const CHOIR = 52;

function varLength(n: number): number[] {
  const out = [n & 127];
  while ((n >>= 7)) out.unshift((n & 127) | 128);
  return out;
}
const word = (n: number, bytes: number): number[] => Array.from({ length: bytes }, (_, i) => (n >> (8 * (bytes - 1 - i))) & 255);
const meta = (type: number, data: number[]): number[] => [255, type, ...varLength(data.length), ...data];
const utf8 = (s: string): number[] => [...new TextEncoder().encode(s)];

function track(events: { at: number; rank: number; data: number[] }[]): number[] {
  let last = 0;
  const body = events.sort((a, b) => a.at - b.at || a.rank - b.rank).flatMap((e) => { const d = e.at - last; last = e.at; return [...varLength(d), ...e.data]; });
  body.push(0, ...meta(47, []));
  return [...utf8("MTrk"), ...word(body.length, 4), ...body];
}

/** Most MIDI players follow the General MIDI advice: loudness in decibels is 40 times the logarithm of the velocity. */
const velocity = (level: number): number => Math.max(1, Math.round(88 * 10 ** (level / 40)));

export function writeMidi(performance: Omit<Performance, "notes"> & { notes: Balanced[] }, voices: VoiceName[]): Uint8Array<ArrayBuffer> {
  const at = (seconds: number): number => Math.round((seconds * performance.bpm * PER_QUARTER) / 60);
  const tracks = [track([{ at: 0, rank: 0, data: meta(81, word(Math.round(60e6 / performance.bpm), 3)) }])];
  voices.forEach((v, i) => {
    const channel = i % 16 < 9 ? i % 16 : (i + 1) % 16;
    const events = [{ at: 0, rank: 0, data: meta(3, utf8(v.name)) }, { at: 0, rank: 0, data: [0xc0 | channel, CHOIR] }];
    for (const n of performance.notes.filter((x) => x.voice === v.id)) {
      if (n.lyric) events.push({ at: at(n.start), rank: 2, data: meta(5, utf8(n.lyric)) });
      events.push({ at: at(n.start), rank: 3, data: [0x90 | channel, n.midi, velocity(n.level ?? 0)] }, { at: at(n.start + n.length), rank: 1, data: [0x80 | channel, n.midi, 0] });
    }
    tracks.push(track(events));
  });
  return new Uint8Array([...utf8("MThd"), ...word(6, 4), ...word(1, 2), ...word(tracks.length, 2), ...word(PER_QUARTER, 2), ...tracks.flat()]);
}
