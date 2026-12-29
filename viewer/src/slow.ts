/**
 * Where everything in a sung track goes when the song is played at another speed. The beats fall exactly where the new speed
 * puts them. Between two beats only the longest vowel gets longer or shorter, and the consonants keep their length, as when
 * a person sings the song slowly.
 */
const VOWELS = new Set("aa ae ah ao aw ax ay eh er ey ih iy ow oy uh uw".split(" "));
/** Seconds at the beginning and the end of a vowel that keep their length too, so that a note starts and turns as it did. */
const START = 0.05, TURN = 0.03;
/** A shorter vowel than this shares the change with the rest of its note. */
const LEAST = 0.12;

export interface HeldNote { start: number; end: number; /** Each sound, and the second of the song at which it begins. */ sounds: { symbol: string; at: number }[] }
/** Pairs of seconds, both rising: in the song as it was sung, and at the new speed. */
export type Course = [number, number][];

/** `speed` is 0.5 for half as fast. The course covers the song from `from` to `to` seconds. */
export function courseOf(notes: HeldNote[], speed: number, from: number, to: number): Course {
  const sounds = notes.flatMap((n) => n.sounds).sort((a, b) => a.at - b.at), course: Course = [[from, from / speed]];
  const add = (at: number, then: number): void => { const [a, b] = course.at(-1)!; if (at > a + 1e-4 && then > b + 1e-4) course.push([at, then]); };
  for (const { start, end } of [...notes].sort((a, b) => a.start - b.start)) {
    add(start, start / speed);
    const before = sounds.findLast((s) => s.at <= start + 1e-6), inside = sounds.filter((s) => s.at > start + 1e-6 && s.at < end - 1e-6);
    const pieces = [{ symbol: before?.symbol ?? "", at: start }, ...inside].map((s, i, all) => ({ symbol: s.symbol, from: s.at, to: all[i + 1]?.at ?? end }));
    const vowels = pieces.filter((p) => VOWELS.has(p.symbol)).sort((a, b) => b.to - b.from - (a.to - a.from));
    if (vowels.length) {
      const a = vowels[0].from + Math.min(START, (vowels[0].to - vowels[0].from) / 5), b = vowels[0].to === end ? end - TURN : vowels[0].to;
      if (b - a > LEAST && (end - start) / speed > (a - start) + (end - b) + (b - a) / 3) { add(a, start / speed + a - start); add(b, end / speed - (end - b)); }
    }
    add(end, end / speed);
  }
  const last = course.at(-1)!;
  if (to > last[0]) add(to, Math.max(to / speed, last[1] + 0.001));
  return course;
}

/** The second at the new speed for one in the song as it was sung, or the other way around with `back`. */
export function along(course: Course, at: number, back = false): number {
  const x = back ? 1 : 0, y = 1 - x;
  let i = course.findIndex((p) => p[x] >= at);
  i = i < 0 ? course.length - 1 : Math.max(1, i);
  const a = course[i - 1], b = course[i];
  return a[y] + ((at - a[x]) * (b[y] - a[y])) / (b[x] - a[x]);
}

/** Places to divide a recording, in samples: near every `every` seconds, where it is quietest, so that nobody hears the seam. */
export function cutsOf(sound: Float32Array, rate: number, every = 9, around = 2.5): number[] {
  const step = Math.round(rate * 0.01), wide = 4, cuts = [0];
  const power = (from: number): number => { let sum = 0; for (let i = from; i < from + wide * step && i < sound.length; i += 2) sum += sound[i] * sound[i]; return sum; };
  for (;;) {
    const goal = cuts.at(-1)! + every * rate;
    if (goal + (around + 1) * rate > sound.length) break;
    let best = goal, least = Infinity;
    for (let at = Math.round(goal - around * rate); at < goal + around * rate; at += step) { const p = power(at); if (p < least) [best, least] = [at + (wide * step) / 2, p]; }
    cuts.push(Math.round(best));
  }
  return [...cuts, sound.length];
}
