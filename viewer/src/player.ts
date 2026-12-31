/** Plays sampled instruments through Web Audio. */
import { phrase, type Sung } from "./phrase.ts";
import { type Piece, SEAM, Stretched } from "./stretch.ts";
import type { Clip, Course, Track } from "./tracks.ts";
import trims from "../assets/sounds/trim.json";

export interface Tone {
  voice: string;
  midi: number;
  start: number;
  length: number;
  /** Decibels compared with the loudest note. */
  level?: number;
  /** New levels while the note is held: seconds since it began, and decibels. */
  swells?: { at: number; level: number }[];
  /** The pitch that the end slides to. */
  slideTo?: number;
}

export const INSTRUMENTS = [["voices", "Voices"], ["piano", "Piano"], ["organ", "Organ"]] as const;
export type Instrument = (typeof INSTRUMENTS)[number][0];

const FILES = import.meta.glob("../assets/sounds/*/*.mp3", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const LOW = 36, HIGH = 84, SPACING = 3;
const nearestSample = (midi: number): number => Math.min(HIGH, Math.max(LOW, LOW + SPACING * Math.round((midi - LOW) / SPACING)));
/** Seconds of sound handed to the audio system in advance. Timers slow down in a background tab, so this is generous. */
const AHEAD = 1.6;
const RELEASE: Record<Instrument, number> = { voices: 0.22, piano: 0.25, organ: 0.08 };
/** How long the first note of a phrase takes to reach full strength. */
const ATTACK: Record<Instrument, number> = { voices: 0.11, piano: 0.004, organ: 0.03 };
/** How long two notes of a phrase overlap, centered a little after the beat so that the change is heard on time. */
const MELT = 0.11, EARLY = 0.04;
/** How long a held note takes to reach a new level. */
const GLIDE = 0.25;
const gainOf = (decibels: number): number => 10 ** (decibels / 20);
const RISE = Float32Array.from({ length: 33 }, (_, i) => Math.sin((i / 32) * (Math.PI / 2)));


interface Voice { track: Track; buffer: AudioBuffer; /** Made when another speed is asked for. */ slower?: Stretched }
/** Seconds of slowed singing that have to be there before it starts, and how far ahead the rest is made. */
const FIRST = 2.5, EARLIER = 25;

/** How one time through a loop joins the next. `onward` begins exactly where the last sound ends, and `early` tells that many seconds before the end that it is time to go on. */
interface Joins { onward?: boolean; early?: number }

/** The changes of volume for one track. */
type Change = (track: Track) => Course | undefined;

export class Player {
  private context: AudioContext | null = null;
  private output!: AudioNode;
  /** The tracks have been mixed already, so they only need protection from clipping. */
  private safety!: AudioNode;
  private readonly samples = new Map<string, Promise<AudioBuffer>>();
  private readonly lines = new Map<string, { gain: GainNode; pan: StereoPannerNode }>();
  private readonly levels = new Map<string, number>();
  private readonly sounding = new Set<AudioBufferSourceNode>();
  private readonly shapes = new WeakMap<AudioBufferSourceNode, GainNode>();
  private turn = 0;
  /** When what plays now is over, on the clock of the audio system. */
  private over = 0;
  private sung: Voice[] = [];
  instrument: Instrument = "voices";

  /** Browsers allow sound only after a click, so this runs on the first one. */
  private ready(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext();
      const limiter = this.context.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.connect(this.context.destination);
      this.output = limiter;
      const safety = this.context.createDynamicsCompressor();
      [safety.threshold.value, safety.knee.value, safety.ratio.value, safety.attack.value] = [-1, 0, 20, 0.001];
      safety.connect(this.context.destination);
      this.safety = safety;
    }
    void this.context.resume();
    return this.context;
  }

  /** 0 silences a part. It takes effect at once, also while playing. */
  setLevel(voice: string, level: number): void {
    this.levels.set(voice, level);
    if (this.context) for (const key of [voice, `${voice}/sung`]) this.lines.get(key)?.gain.gain.setTargetAtTime(level, this.context.currentTime, 0.02);
  }

  /** A sung track has a line of its own, because it comes with its own volume and place. */
  private line(voice: string, track?: Track): AudioNode {
    const key = track ? `${voice}/sung` : voice;
    let line = this.lines.get(key);
    if (!line) {
      line = { gain: this.context!.createGain(), pan: this.context!.createStereoPanner() };
      line.gain.gain.value = this.levels.get(voice) ?? 1;
      line.pan.pan.value = ({ B: -0.4, R: -0.15, L: 0, T: 0.4 } as Record<string, number>)[voice] ?? 0;
      if (track) {
        const volume = this.context!.createGain();
        volume.gain.value = gainOf(track.db);
        line.pan.pan.value = track.pan;
        line.gain.connect(volume).connect(line.pan).connect(this.safety);
      } else line.gain.connect(line.pan).connect(this.output);
      this.lines.set(key, line);
    }
    return line.gain;
  }

  private sample(instrument: Instrument, midi: number): Promise<AudioBuffer> {
    return this.load(FILES[`../assets/sounds/${instrument}/${midi}.mp3`], (sound) => (instrument === "piano" ? sound : seamless(this.context!, sound)));
  }

  private load(url: string, shape: (sound: AudioBuffer) => AudioBuffer): Promise<AudioBuffer> {
    let found = this.samples.get(url);
    if (!found) {
      found = (async () => {
        const answer = await fetch(url);
        if (!answer.ok) throw new Error("A sound could not be loaded.");
        return shape(await this.context!.decodeAudioData(await answer.arrayBuffer()));
      })();
      found.catch(() => this.samples.delete(url));
      this.samples.set(url, found);
    }
    return found;
  }

  /** Plays a recording of a pitch pipe, for `seconds` at most. Resolves true at its end, or false when stopped. */
  async blow({ sound, rate, seconds = 5 }: { sound: string; rate: number; seconds?: number }): Promise<boolean> {
    this.stop();
    const mine = this.turn, context = this.ready(), buffer = await this.load(sound, (x) => x);
    if (mine !== this.turn) return false;
    const source = context.createBufferSource(), shape = context.createGain(), length = Math.min(seconds, buffer.duration / rate), start = context.currentTime;
    const samples = buffer.getChannelData(0);
    let peak = 0, power = 0;
    for (const x of samples) { peak = Math.max(peak, Math.abs(x)); power += x * x; }
    // Recordings differ in strength, also from one note to the next.
    const full = Math.min(0.16 / Math.sqrt(power / samples.length || 1), 0.9 / (peak || 1));
    source.buffer = buffer;
    source.playbackRate.value = rate;
    shape.gain.setValueAtTime(full, start);
    shape.gain.setValueAtTime(full, start + Math.max(0, length - 0.15));
    shape.gain.linearRampToValueAtTime(0, start + length);
    source.connect(shape).connect(this.line("pipe"));
    source.start(start);
    source.stop(start + length);
    this.sounding.add(source);
    source.onended = () => { this.sounding.delete(source); shape.disconnect(); };
    return this.watch({ mine, origin: start, from: 0, end: length });
  }

  private async strike(tone: Sung, when: number): Promise<void> {
    const mine = this.turn, instrument = this.instrument;
    const nearest = nearestSample(tone.midi);
    const buffer = await this.sample(instrument, nearest);
    const context = this.context!;
    if (mine !== this.turn) return;
    const late = Math.max(0, context.currentTime - when);
    if (late > tone.length) return;
    const source = context.createBufferSource(), shape = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = 2 ** ((tone.midi - nearest) / 12);
    if (tone.slideTo !== undefined) {
      const over = Math.min(0.45, tone.length / 2), end = when + tone.length;
      source.playbackRate.setValueAtTime(source.playbackRate.value, Math.max(context.currentTime, end - over));
      source.playbackRate.exponentialRampToValueAtTime(2 ** ((tone.slideTo - nearest) / 12), end);
    }
    const holds = instrument !== "piano", joined = holds && tone.fromBefore, joins = holds && tone.intoNext, full = 0.5;
    if (holds) { source.loop = true; source.loopStart = LOOP_START; source.loopEnd = buffer.duration; }
    const start = Math.max(context.currentTime, when + late - (joined ? EARLY : 0)), end = Math.max(start + 0.05, when + tone.length);
    const rise = Math.min(joined ? MELT : ATTACK[instrument], (end - start) / 2);
    const fallAt = Math.max(start + rise, joins ? end - EARLY : end - 0.03), fall = joins ? MELT : RELEASE[instrument] + 0.03;
    // Both halves follow a sine, so that two different notes keep the same strength together while one replaces the other.
    shape.gain.setValueAtTime(0, start);
    shape.gain.setValueCurveAtTime(RISE.map((x) => x * full), start, rise);
    shape.gain.setValueCurveAtTime(RISE.map((_, i) => RISE[32 - i] * full), fallAt + 0.001, fall);
    // The recordings are not equally loud, so each is evened out before the chord's own balance is applied.
    const level = context.createGain(), trim = (trims[instrument] as Record<string, number>)[nearest] ?? 0;
    let now = gainOf(trim + (tone.level ?? 0));
    level.gain.setValueAtTime(now, start);
    let free = start;
    for (const s of tone.swells ?? []) {
      const at = Math.max(free, when + s.at - GLIDE / 2);
      free = at + GLIDE;
      level.gain.setValueAtTime(now, at);
      now = gainOf(trim + s.level);
      level.gain.linearRampToValueAtTime(now, free);
    }
    source.connect(shape).connect(level).connect(this.line(tone.voice));
    // A joined note begins in the held part of the recording, past the singers' own onset, and not always at the same place.
    if (joined) source.start(start, LOOP_START + ((tone.start * 0.37) % 1) * (buffer.duration - LOOP_START)); else source.start(start);
    source.stop(fallAt + fall + 0.05);
    this.sounding.add(source);
    this.shapes.set(source, shape);
    source.onended = () => { this.sounding.delete(source); level.disconnect(); };
  }

  /** Loads every sample these tones need, so that the first chord is not late. */
  async prepare(tones: Tone[]): Promise<void> {
    this.ready();
    const needed = new Set(tones.map((t) => nearestSample(t.midi)));
    await Promise.all([...needed].map((m) => this.sample(this.instrument, m)));
  }

  /** Plays the tones from `from` seconds on. `onTime` runs on every frame. Resolves true at the end, or false when stopped. */
  async play(tones: Tone[], { from = 0, until, onTime, onward, early }: { from?: number; until?: number; onTime?: (seconds: number) => void } & Joins = {}): Promise<boolean> {
    if (!onward) this.stop();
    const mine = this.turn;
    const context = this.ready();
    const queue = phrase(tones).filter((t) => t.start + t.length > from + 0.01 && (until === undefined || t.start < until - 0.01)).map((t) => (until !== undefined && t.start + t.length > until ? { ...t, length: until - t.start } : t)).sort((a, b) => a.start - b.start);
    await this.prepare(queue);
    if (mine !== this.turn) return false;
    const origin = this.begins(from, onward) - from;
    const end = until ?? Math.max(from, ...queue.map((t) => t.start + t.length));
    let next = 0;
    const feed = (): void => {
      while (next < queue.length && origin + queue[next].start < context.currentTime + AHEAD) {
        const t = queue[next++], cut = Math.max(0, from - t.start);
        void this.strike({ ...t, ...later(t, cut), length: t.length - cut, fromBefore: t.fromBefore && !cut }, origin + t.start + cut);
      }
    };
    return this.watch({ mine, origin, from, end, onTime, feed, early });
  }

  /** When a sound that starts at `from` can begin. Parts that enter `before` it need that much time as well. */
  private begins(from: number, onward = false, before = from): number {
    const soonest = this.context!.currentTime + from - before;
    return onward ? Math.max(this.over, soonest + 0.02) : soonest + 0.08;
  }

  /** Adds notes to what already sounds, and holds them until something stops or releases them. False when stopped before they began. */
  async join(tones: Pick<Tone, "voice" | "midi" | "level">[]): Promise<boolean> {
    const mine = this.turn, context = this.ready(), held = phrase(tones.map((t) => ({ ...t, start: 0, length: 3600 })));
    await this.prepare(held);
    if (mine !== this.turn) return false;
    const when = context.currentTime + 0.03;
    await Promise.all(held.map((t) => this.strike(t, when)));
    return mine === this.turn;
  }

  /** Lets everything that sounds fade away quickly. */
  release(): void {
    this.turn++;
    if (!this.context) return;
    const now = this.context.currentTime;
    for (const source of this.sounding) {
      const gain = this.shapes.get(source)?.gain;
      gain?.cancelAndHoldAtTime(now);
      gain?.setTargetAtTime(0, now, 0.07);
      try { source.stop(now + 0.5); } catch { /* It had not started yet. */ }
    }
  }

  /** Reports the time until the end is reached, or until something else plays. */
  private watch({ mine, origin, from, end, onTime, feed, early = 0 }: { mine: number; origin: number; from: number; end: number; onTime?: (seconds: number) => void; feed?: () => void; early?: number }): Promise<boolean> {
    const context = this.context!;
    this.over = origin + end;
    // The time through a loop that was before this one still reports until it is over.
    const starts = context.currentTime - origin < from - 0.1 ? from : -Infinity;
    return new Promise((resolve) => {
      feed?.();
      const timer = setInterval(() => {
        if (mine !== this.turn) { clearInterval(timer); resolve(false); return; }
        feed?.();
        if (context.currentTime - origin >= end - early) { clearInterval(timer); if (!early) onTime?.(end); resolve(true); }
      }, 60);
      const frame = (): void => {
        const now = context.currentTime - origin;
        if (mine !== this.turn || now >= end) return;
        if (now >= starts) onTime?.(Math.max(from, now));
        requestAnimationFrame(frame);
      };
      if (onTime) requestAnimationFrame(frame);
    });
  }

  /** Decodes the tracks of a song. An empty list forgets them. */
  async loadTracks(tracks: Track[]): Promise<void> {
    if (tracks.length === this.sung.length && tracks.every((t, i) => t === this.sung[i].track)) return;
    this.sung = [];
    for (const [key, line] of this.lines) if (key.endsWith("/sung")) { line.pan.disconnect(); this.lines.delete(key); }
    if (!tracks.length) return;
    const context = this.ready();
    // Decoding takes over the bytes it is given, and the project still needs them for saving.
    this.sung = await Promise.all(tracks.map(async (track) => ({ track, buffer: await context.decodeAudioData(track.bytes.slice().buffer as ArrayBuffer) })));
  }

  /** The way of one track to the speakers from `when` on, for `from` to `to` seconds of the song at a speed. `change` gives the changes of volume that a singer's track gets. */
  private way(track: Track, when: number, from: number, to: number, change?: Change, speed = 1): GainNode {
    const context = this.context!, shape = context.createGain(), fade = Math.min(0.02, (to - from) / 3), end = when + to - from;
    shape.gain.setValueAtTime(0, when);
    shape.gain.linearRampToValueAtTime(1, when + fade);
    shape.gain.setValueAtTime(1, end - fade);
    shape.gain.linearRampToValueAtTime(0, end);
    let last: AudioNode = shape;
    const changes = change?.(track);
    if (changes?.length) {
      const level = context.createGain(), course = changes.map((e) => ({ ...e, at: e.at / speed }));
      let now = gainOf(course.findLast((e) => e.at <= from + GLIDE)?.level ?? course[0]?.level ?? 0), free = when;
      level.gain.setValueAtTime(now, when);
      for (const e of course) {
        const next = gainOf(e.level), at = Math.max(free, when + e.at - from - GLIDE / 2);
        if (e.at <= from + GLIDE || e.at >= to || next === now) continue;
        level.gain.setValueAtTime(now, at);
        level.gain.linearRampToValueAtTime(next, at + GLIDE);
        [now, free] = [next, at + GLIDE];
      }
      last = shape.connect(level);
    }
    last.connect(this.line(track.voice, track));
    setTimeout(() => last.disconnect(), (end - context.currentTime + 1) * 1000);
    return shape;
  }

  private sing({ track, buffer }: Voice, when: number, from: number, to: number, change?: Change): void {
    const source = this.context!.createBufferSource();
    source.buffer = buffer;
    source.connect(this.way(track, when, from, to, change));
    source.start(when, Math.max(0, track.songStart + from), to - from + 0.05);
    this.sounding.add(source);
    source.onended = () => this.sounding.delete(source);
  }

  /** Puts one piece of slowed singing at its time. It fades in and out where it overlaps with its neighbors. */
  private lay(piece: Piece, way: GainNode, origin: number, from: number, to: number): void {
    const context = this.context!, start = Math.max(origin + Math.max(piece.from, from), context.currentTime), skip = start - origin - piece.from, end = origin + Math.min(piece.to, to);
    if (end - start < 0.01) return;
    const source = context.createBufferSource(), seam = context.createGain();
    source.buffer = piece.sound;
    // Two pieces of the same voice are not quite in step, so their strengths are added and not their waves.
    if (skip <= 0) seam.gain.setValueCurveAtTime(RISE, start, SEAM); else seam.gain.setValueAtTime(1, start);
    if (origin + piece.to - SEAM > start + SEAM) seam.gain.setValueCurveAtTime(RISE.map((_, i) => RISE[32 - i]), origin + piece.to - SEAM, SEAM);
    source.connect(seam).connect(way);
    source.start(start, Math.max(0, skip), end - start + 0.02);
    this.sounding.add(source);
    source.onended = () => { this.sounding.delete(source); seam.disconnect(); };
  }

  /**
   * Plays all the tracks on one clock, in seconds of the song at `speed`, where 1 is as it was sung. `edges` gives the second at which
   * each singer begins and ends, for a section that is cut out of the song. `change` gives the changes of volume that a singer's track gets.
   */
  async playTracks({ from = 0, until, speed = 1, edges, change, onTime, onward, early }: { from?: number; until: number; speed?: number; edges?: (voice: string) => [number, number]; change?: Change; onTime?: (seconds: number) => void } & Joins): Promise<boolean> {
    if (!onward) this.stop();
    const mine = this.turn, context = this.ready(), turns = this.sung.map((voice) => { const [a, b] = edges?.(voice.track.voice) ?? [from, until + 0.6]; return { voice, a: Math.max(0, a), b }; });
    const begin = Math.min(from, ...turns.map((t) => t.a));
    if (speed === 1) {
      const origin = this.begins(from, onward, begin) - from;
      for (const { voice, a, b } of turns) this.sing(voice, origin + a, a, b, change);
      return this.watch({ mine, origin, from, end: until, onTime, early });
    }
    const waiting = turns.map((t) => ({ ...t, pieces: (t.voice.slower ??= new Stretched(context, t.voice.track, t.voice.buffer)).at(speed).filter((p) => p.to > t.a && p.from < t.b) }));
    const near = (to: number): Piece[] => waiting.flatMap((t) => t.pieces.filter((p) => p.from < to)).sort((a, b) => a.from - b.from);
    try { await Promise.all(near(begin + FIRST).map((p) => p.make())); } catch (error) { if (mine === this.turn) throw error; }
    if (mine !== this.turn) return false;
    const origin = this.begins(from, onward, begin) - from, ways = waiting.map(({ voice, a, b }) => this.way(voice.track, origin + a, a, b, change, speed));
    const feed = (): void => {
      const now = context.currentTime - origin;
      for (const p of near(now + EARLIER)) p.make().catch(() => { /* It is tried again. */ });
      waiting.forEach((t, i) => { while (t.pieces[0]?.sound && t.pieces[0].from < now + AHEAD) this.lay(t.pieces.shift()!, ways[i], origin, t.a, t.b); });
    };
    return this.watch({ mine, origin, from, end: until, onTime, feed, early });
  }

  /** Slows down the singing from a place on before it is needed there. */
  warm(from: number, speed: number): void {
    if (speed === 1 || !this.context) return;
    for (const v of this.sung) for (const p of (v.slower ??= new Stretched(this.context, v.track, v.buffer)).at(speed)) if (p.to > from - 0.5 && p.from < from + FIRST) p.make().catch(() => { /* It is tried again. */ });
  }

  /** Plays parts of the tracks. Each clip starts `after` seconds from now. */
  async playClips(clips: (Clip & { after?: number })[], change?: Change): Promise<boolean> {
    this.stop();
    const mine = this.turn, context = this.ready(), when = context.currentTime + 0.05;
    for (const c of clips) for (const s of this.sung) if (s.track.voice === c.voice && c.to > c.from) this.sing(s, when + (c.after ?? 0), c.from, c.to, change);
    return this.watch({ mine, origin: when, from: 0, end: Math.max(0, ...clips.map((c) => (c.after ?? 0) + c.to - c.from)) });
  }

  stop(): void {
    this.turn++;
    Stretched.drop();
    for (const s of this.sounding) try { s.stop(); } catch { /* It had not started yet. */ }
    this.sounding.clear();
  }
}

/** The levels of a tone that is picked up part of the way through. */
function later(t: Tone, cut: number): Pick<Tone, "level" | "swells"> {
  if (!cut || !t.swells) return { level: t.level, swells: t.swells };
  return { level: t.swells.findLast((s) => s.at <= cut)?.level ?? t.level, swells: t.swells.filter((s) => s.at > cut).map((s) => ({ ...s, at: s.at - cut })) };
}

const LOOP_START = 0.9, CROSSFADE = 0.5;

/** Blends the end of a sustained sample into its middle, so that it can be held for any length. */
function seamless(context: AudioContext, sound: AudioBuffer): AudioBuffer {
  const rate = sound.sampleRate, end = Math.floor((sound.duration - 0.15) * rate), fade = Math.floor(CROSSFADE * rate), start = Math.floor(LOOP_START * rate);
  const out = context.createBuffer(1, end, rate);
  const from = sound.getChannelData(0), to = out.getChannelData(0);
  to.set(from.subarray(0, end));
  for (let i = 0; i < fade; i++) {
    const x = (i / fade) * (Math.PI / 2);
    to[end - fade + i] = from[end - fade + i] * Math.cos(x) + from[start - fade + i] * Math.sin(x);
  }
  return out;
}
