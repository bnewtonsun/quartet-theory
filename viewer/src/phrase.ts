import type { Tone } from "./player.ts";

/** Notes closer together than this belong to one phrase. */
const BREATH = 0.08;

/** A tone with what surrounds it. Inside a phrase, one note melts into the next instead of being struck again. */
export interface Sung extends Tone { fromBefore: boolean; intoNext: boolean }

/** Marks which notes are sung without a break from the one before or into the one after. */
export function phrase(tones: Tone[]): Sung[] {
  return tones.map((t) => {
    const mates = tones.filter((o) => o !== t && o.voice === t.voice);
    return { ...t, fromBefore: mates.some((o) => o.start < t.start - 0.01 && Math.abs(o.start + o.length - t.start) < BREATH), intoNext: mates.some((o) => o.start > t.start + 0.01 && Math.abs(t.start + t.length - o.start) < BREATH) };
  });
}
