/** Plays learning tracks: one recording, or several voices at once that each have a level of their own. */

/** One recording. With a `place` from -1 (left) to 1 (right) it counts as a single voice there. `from` is the second at which it begins to play. */
export interface Recording { id: string; bytes: ArrayBuffer; from?: number; place?: number; strength?: number }

interface Ready { id: string; buffer: AudioBuffer; from: number; level: GainNode }
const FADE = 0.015;

export class Deck {
  private context: AudioContext | null = null;
  private input!: GainNode;
  private sides!: GainNode[];
  private ready: Ready[] = [];
  private sources: AudioBufferSourceNode[] = [];
  private origin = 0;
  private at = 0;
  private timer = 0;
  private turn = 0;
  private balance = 0;
  private readonly levels = new Map<string, number>();
  private readonly onTime: () => void;
  private readonly onStop: () => void;
  length = 0;
  playing = false;

  /** `onTime` runs a few times a second while it plays, and `onStop` when it comes to the end. */
  constructor(onTime: () => void, onStop: () => void) { this.onTime = onTime; this.onStop = onStop; }

  /** Browsers allow sound only after a click, so this runs on the first one. */
  private open(): AudioContext {
    if (!this.context) {
      const c = this.context = new AudioContext(), safety = c.createDynamicsCompressor(), split = c.createChannelSplitter(2), join = c.createChannelMerger(2);
      // A recording in mono sounds on both sides, so that the balance works for it too.
      this.input = new GainNode(c, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" });
      [safety.threshold.value, safety.knee.value, safety.ratio.value, safety.attack.value] = [-1, 0, 20, 0.001];
      this.input.connect(safety).connect(split);
      this.sides = [0, 1].map((side) => { const g = c.createGain(); split.connect(g, side); g.connect(join, 0, side); return g; });
      join.connect(c.destination);
      this.setBalance(this.balance);
    }
    void this.context.resume();
    return this.context;
  }

  get position(): number { return this.playing ? Math.min(this.length, Math.max(this.at, this.context!.currentTime - this.origin)) : this.at; }

  /** Takes the place of what was loaded. False when something else was asked for in the meantime. The position stays when both are equally long. */
  async load(get: () => Promise<Recording[]>): Promise<boolean> {
    this.pause();
    const mine = ++this.turn, context = this.open(), recordings = await get(), ready: Ready[] = [];
    for (const r of recordings) { // one after the other, because each takes a lot of memory for a moment
      if (mine !== this.turn) return false;
      const whole = await context.decodeAudioData(r.bytes), level = context.createGain();
      level.gain.value = r.place === undefined ? 1 : this.levels.get(r.id) ?? 1;
      if (r.place === undefined) level.connect(this.input);
      else level.connect(new StereoPannerNode(context, { pan: r.place })).connect(new GainNode(context, { gain: r.strength ?? 1 })).connect(this.input);
      ready.push({ id: r.id, buffer: r.place === undefined ? whole : single(context, whole), from: r.from ?? 0, level });
    }
    if (mine !== this.turn) return false;
    for (const old of this.ready) old.level.disconnect();
    this.ready = ready;
    const length = Math.max(0, ...ready.map((r) => r.buffer.duration - r.from));
    if (Math.abs(length - this.length) > 1) this.at = 0;
    this.length = length;
    return true;
  }

  /** Forgets everything that was loaded. */
  clear(): void {
    this.pause();
    this.turn++;
    for (const old of this.ready) old.level.disconnect();
    [this.ready, this.length, this.at] = [[], 0, 0];
  }

  play(): void {
    if (this.playing || !this.ready.length) return;
    const context = this.open(), when = context.currentTime + 0.05;
    if (this.at >= this.length - 0.05) this.at = 0;
    this.origin = when - this.at;
    this.sources = this.ready.filter((r) => r.from + this.at < r.buffer.duration).map((r) => {
      const source = context.createBufferSource(), edge = context.createGain();
      source.buffer = r.buffer;
      edge.gain.setValueAtTime(0, when);
      edge.gain.linearRampToValueAtTime(1, when + FADE);
      source.connect(edge).connect(r.level);
      source.start(when, r.from + this.at);
      source.onended = () => edge.disconnect();
      return source;
    });
    this.playing = true;
    this.timer = window.setInterval(() => {
      if (this.position >= this.length) { this.pause(); this.at = 0; this.onStop(); } else this.onTime();
    }, 100);
  }

  pause(): void {
    if (!this.playing) return;
    this.at = this.position;
    this.playing = false;
    clearInterval(this.timer);
    for (const s of this.sources) s.stop();
    this.sources = [];
  }

  seek(seconds: number): void {
    const on = this.playing;
    this.pause();
    this.at = Math.min(this.length, Math.max(0, seconds));
    if (on) this.play();
  }

  /** -1 leaves only the left channel, 0 both, and 1 only the right one. */
  setBalance(to: number): void {
    this.balance = to;
    if (this.context) this.sides.forEach((g, side) => g.gain.setTargetAtTime(Math.min(1, side ? 1 + to : 1 - to), this.context!.currentTime, 0.02));
  }

  /** How loud a voice is, from 0 to 1. It takes effect at once. */
  setLevel(id: string, level: number): void {
    this.levels.set(id, level);
    if (this.context) for (const r of this.ready) if (r.id === id) r.level.gain.setTargetAtTime(level, this.context.currentTime, 0.02);
  }
}

/** One channel instead of two, which takes half the memory. */
function single(context: AudioContext, sound: AudioBuffer): AudioBuffer {
  if (sound.numberOfChannels === 1) return sound;
  const out = context.createBuffer(1, sound.length, sound.sampleRate), to = out.getChannelData(0), [a, b] = [sound.getChannelData(0), sound.getChannelData(1)];
  for (let i = 0; i < to.length; i++) to[i] = (a[i] + b[i]) / 2;
  return out;
}
