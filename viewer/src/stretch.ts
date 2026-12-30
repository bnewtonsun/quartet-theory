/** The sung tracks at another speed, made piece by piece just before they are needed. */
import { along, type Course, courseOf, cutsOf } from "./slow.ts";
import type { Order, Result } from "./stretch.worker.ts";
import type { Track } from "./tracks.ts";

/** Seconds that are slowed down around a piece and thrown away, because the beginning and end of a recording come out rougher. */
const AROUND = 0.4;
/** Two pieces overlap for this long, in seconds at the new speed. */
export const SEAM = 0.03;

/** One piece of a track: when it sounds, in seconds of the song at the new speed. */
export interface Piece { from: number; to: number; sound: AudioBuffer | null; make(): Promise<void> }

/** Shares the work among several processors. */
class Crew {
  private readonly idle: Worker[] = [];
  private size = 0;
  private readonly most = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  private queue: { order: Order; done: (r: Result) => void }[] = [];
  private count = 0;

  give(order: Omit<Order, "id">): Promise<Float32Array> {
    return new Promise((resolve, reject) => {
      this.queue.push({ order: { ...order, id: ++this.count }, done: (r) => (r.sound ? resolve(r.sound) : reject(new Error(r.trouble ?? "The singing could not be slowed down."))) });
      this.next();
    });
  }

  /** Work that nobody has begun is dropped. */
  clear(): void {
    const left = this.queue;
    this.queue = [];
    for (const { order, done } of left) done({ id: order.id, trouble: "It is no longer needed." });
  }

  private next(): void {
    if (!this.queue.length || (!this.idle.length && this.size >= this.most)) return;
    const worker = this.idle.pop() ?? (this.size++, new Worker(new URL("./stretch.worker.ts", import.meta.url), { type: "module" })), { order, done } = this.queue.shift()!;
    worker.onmessage = ({ data }: MessageEvent<Result>) => { this.idle.push(worker); done(data); this.next(); };
    worker.onerror = () => { worker.terminate(); this.size--; done({ id: order.id, trouble: "The singing could not be slowed down." }); this.next(); };
    worker.postMessage(order, [order.sound.buffer]);
  }
}

const crew = new Crew();

export class Stretched {
  private readonly cuts: number[];
  private readonly kept = new Map<number, Piece[]>();
  private readonly context: BaseAudioContext;
  private readonly track: Track;
  private readonly buffer: AudioBuffer;

  constructor(context: BaseAudioContext, track: Track, buffer: AudioBuffer) {
    [this.context, this.track, this.buffer] = [context, track, buffer];
    this.cuts = cutsOf(buffer.getChannelData(0), buffer.sampleRate);
  }

  /** Drops the work that is still waiting, for all tracks. */
  static drop(): void { crew.clear(); }

  /** All pieces at a speed. The last few speeds are remembered, for a loop that gets faster. */
  at(speed: number): Piece[] {
    let pieces = this.kept.get(speed);
    this.kept.delete(speed);
    if (!pieces) {
      const course = courseOf(this.track.notes, speed, -this.track.songStart, this.buffer.duration - this.track.songStart);
      pieces = this.cuts.slice(1).map((_, i) => this.piece(course, i));
    }
    this.kept.set(speed, pieces);
    if (this.kept.size > 3) this.kept.delete(this.kept.keys().next().value!);
    return pieces;
  }

  private piece(course: Course, i: number): Piece {
    const { sampleRate: rate, length } = this.buffer, { songStart } = this.track, first = i === 0, last = i === this.cuts.length - 2;
    const then = (sample: number): number => along(course, sample / rate - songStart);
    const from = then(this.cuts[i]) - (first ? 0 : SEAM / 2), to = then(this.cuts[i + 1]) + (last ? 0 : SEAM / 2);
    let work: Promise<void> | null = null;
    const piece: Piece = { from, to, sound: null, make: () => (work ??= make().catch((e: unknown) => { work = null; throw e; })) };
    const make = async (): Promise<void> => {
      const begin = Math.max(0, Math.round(this.cuts[i] - AROUND * rate)), end = Math.min(length, Math.round(this.cuts[i + 1] + AROUND * rate));
      const origin = then(begin), marks = course.map(([at, new_]) => [Math.round((at + songStart) * rate) - begin, Math.round((new_ - origin) * rate)]).filter(([a, b]) => a > 0 && b > 0 && a < end - begin);
      const all = await crew.give({ sound: this.buffer.getChannelData(0).slice(begin, end), rate, from: marks.map((m) => m[0]), to: marks.map((m) => m[1]), length: Math.round((then(end) - origin) * rate) });
      const start = Math.max(0, Math.round((from - origin) * rate)), part = all.subarray(start, start + Math.max(1, Math.round((to - from) * rate)));
      const sound = this.context.createBuffer(1, part.length, rate);
      sound.copyToChannel(part as Float32Array<ArrayBuffer>, 0);
      piece.sound = sound;
    };
    return piece;
  }
}
