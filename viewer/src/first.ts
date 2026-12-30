/** The "First pitch" tab: ways to find the first note from the pitch pipe, and to practice them. The host works out the music. */
import { h, icon } from "./dom.ts";
import { type PipeModel, pipeNoteFor, pipeNotes, pipePicture, PIPES, recordingFor } from "./pipe.ts";
import { midiOf, parsePitch, pretty } from "./pitch.ts";
import type { Tone } from "./player.ts";

export interface FirstKey { tonic: string; mode: string }
export interface FirstLeap { from: string; to: string; direction: "up" | "down" | "same"; semitones: number; interval: string }
export interface FirstRoute extends FirstLeap { walk: { pitch: string; syllable: string }[] }
export interface FirstBuild { chordId: string; name: string; measureId: string; steps: FirstStep[] }
export interface FirstStep { voice: string; noteId: string; pitch: string; degree: string; how: string; way: FirstRoute }
/** What the analyzer finds out about the beginning of a song. */
export interface FirstPitch {
  key: FirstKey;
  first: FirstBuild;
  singers: { voice: string; first: string; noteId: string; enters: "with" | "before" | "after"; routes: FirstRoute[] }[];
  home: (FirstBuild & { back: { chordId: string; name: string; pitches: Record<string, string>; noteIds: Record<string, string>; syllables: Record<string, string>; moves: Record<string, FirstLeap> }[] }) | null;
}

export interface FirstHost {
  nameOf(voice: string): string;
  measureName(measureId: string): string;
  /** The beginning of the open song, with another key note if a person chose one. */
  find(key?: FirstKey): FirstPitch | null;
  /** Plays, and gives true when nothing cut it short. `onTime` runs on every frame. */
  play(tones: Tone[], onTime?: (seconds: number) => void): Promise<boolean>;
  /** Blows the pitch pipe, and gives true when nothing cut it short. */
  blow(recording: { sound: string; rate: number; seconds?: number }): Promise<boolean>;
  /** Adds notes to those that are held already. All ring on until `release` or another sound. */
  join(tones: Pick<Tone, "voice" | "midi">[]): Promise<boolean>;
  release(): void;
  /** Whether the notes of the chosen instrument die away by themselves, as on a piano. */
  fades(): boolean;
  /** Lights the notes that sound now in the music, and outlines the one a singer is to find. */
  light(noteIds: string[], wanted?: string): void;
  /** A number that changes whenever something starts or stops sounding. */
  soundTurn(): number;
  redraw(): void;
}

type Way = "straight" | "build" | "home";
const WAYS: [Way, string][] = [["straight", "Straight to your note"], ["build", "Build the chord"], ["home", "Back up from home"]];
const KEYS = ["C", "Db", "D", "Eb", "E", "F", "F#", "Gb", "G", "Ab", "A", "Bb", "B"];

/** Well-known tunes that begin with an interval, by half steps. */
const TUNES: Record<"up" | "down", Record<number, string>> = {
  up: { 2: "“Frère Jacques”", 3: "“Greensleeves”", 4: "“When the Saints”, on “Oh, when”", 5: "“Here Comes the Bride”", 7: "“Twinkle, Twinkle”, from the first word to the second", 9: "“My Bonnie”", 12: "“Over the Rainbow”, on “somewhere”" },
  down: { 2: "“Mary Had a Little Lamb”", 4: "“Swing Low”", 5: "“Eine kleine Nachtmusik”", 9: "“Nobody Knows the Trouble I've Seen”" },
};

const read = (name: string): string | null => { try { return localStorage.getItem(`barbershop.${name}`); } catch { return null; } };
const write = (name: string, value: string): void => { try { localStorage.setItem(`barbershop.${name}`, value); } catch { /* It lasts for this visit only. */ } };
const midi = (pitch: string): number => midiOf(parsePitch(pitch));
const bare = (pitch: string): string => pretty(pitch.replace(/\d$/, ""));
const keyName = (k: FirstKey): string => `${pretty(k.tonic)} ${k.mode}`;

/** Seconds for each note of a scale on the way to a note. */
const STEP = 0.6;

interface Beat { tones: Tone[]; length: number; light?: string; /** What to light in the music. */ notes?: string[]; wanted?: string }

/** How long the app stays silent while a singer hears a note inwardly. 0 waits for the singer. */
const PAUSES: [number, string][] = [[3, "3 seconds"], [5, "5 seconds"], [10, "10 seconds"], [0, "until I go on"]];

export class FirstPitchTab {
  private readonly host: FirstHost;
  // Kept under a new name since 0.27, so that everybody starts from E to E again.
  private pipe: PipeModel = read("pipeModel") === "A" ? "A" : "E";
  private voice = read("firstVoice") ?? "L";
  private way: Way = WAYS.find(([w]) => w === read("firstWay"))?.[0] ?? "straight";
  /** The singers who walk the scale to their note, as do re mi. The others take the interval in one jump. */
  private readonly walkers = new Set((read("firstWalkers") ?? "").split(" ").filter(Boolean));
  private key: FirstKey | undefined;
  /** Which of the two ways from the key note is shown: 0 is the nearer one. */
  private route = 0;
  private without = false;
  private simple = false;
  private body: HTMLElement | null = null;
  private turn = 0;
  private pause = PAUSES.find(([s]) => String(s) === read("firstPause"))?.[0] ?? 5;
  /** Goes up with every practice run. `goOn` ends its silent moment early. */
  private runs = 0;
  /** The host's sound number while a bell chord is held, so that nobody else's sound is faded. */
  private held: number | null = null;
  private goOn: (() => void) | null = null;
  private readonly words = h("p", { role: "status" });
  private readonly bar = h("progress", { max: 1, "aria-hidden": "true" });
  private readonly cue = h("div", { class: "cue", hidden: true }, this.words, this.bar, h("div", { class: "row" },
    h("button", { class: "strong", id: "first-go-on", onclick: () => this.goOn?.() }, "I have it"), h("button", { class: "plain", onclick: () => { this.stop(); this.host.redraw(); } }, "Stop")));

  constructor(host: FirstHost) { this.host = host; }

  /** The part whose note is looked for. */
  get singer(): string { return this.voice; }
  /** With a part, the tab shows only the direct way to its first note. Null brings everything back. */
  simplify(voice: string | null): void {
    this.stop();
    this.simple = voice !== null;
    this.route = 0;
    if (voice === null) return;
    this.key = undefined;
    this.voice = voice;
    write("firstVoice", voice);
  }
  private get open(): Way { return this.simple ? "straight" : this.way; }

  /** Forgets what belonged to the song before. */
  opened(): void { this.stop(); this.key = undefined; this.route = 0; }

  /** The song was transposed, so a key that a person chose moves along. */
  moved(semitones: number): void {
    this.stop();
    this.route = 0;
    if (!this.key) return;
    const to = (midi(`${this.key.tonic}4`) + semitones + 24) % 12;
    this.key = { ...this.key, tonic: KEYS.find((k) => midi(`${k}4`) % 12 === to) ?? this.key.tonic };
  }

  /** Ends a practice run, also in a silent moment. */
  stop(): void {
    if (this.held !== null && this.held === this.host.soundTurn()) this.host.release();
    this.held = null;
    this.turn++; this.runs++; this.goOn = null; this.cue.hidden = true; this.light(null);
  }

  /** The measure up to which the music matters for the chosen way. */
  reach(): string | null {
    const found = this.host.find(this.key);
    return found && (this.open === "home" && found.home ? found.home : found.first).measureId;
  }

  /** The key note of the song, or the one a person chose here, and its recording. It is a note of the E-to-E pipe,
   *  because the A-to-A pipe has notes that are only made from another one. */
  keyNote(): { name: string; sound: string } | null {
    const key = this.host.find(this.key)?.key;
    if (!key) return null;
    const found = recordingFor(pipeNoteFor(pipeNotes("E"), midi(`${key.tonic}4`) % 12));
    return found?.rate === 1 ? { name: pretty(key.tonic), sound: found.sound } : null;
  }

  // ---- Sound

  private light(id: string | null, notes: string[] = [], wanted?: string): void {
    this.host.light(notes, wanted);
    this.body?.querySelectorAll(".sounding").forEach((el) => el.classList.remove("sounding"));
    for (const one of id?.split(" ") ?? []) this.body?.querySelectorAll(`[data-light~="${one}"]`).forEach((el) => el.classList.add("sounding"));
  }

  private async blow(note: number, seconds?: number): Promise<boolean> {
    const mine = ++this.turn;
    this.light(`pipe-${note}`);
    const found = recordingFor(note), done = found !== null && await this.host.blow({ ...found, seconds });
    if (mine === this.turn) this.light(null);
    return done && mine === this.turn;
  }

  /** Plays one beat after another, and lights what each belongs to. */
  private async perform(beats: Beat[]): Promise<boolean> {
    const mine = ++this.turn, starts: number[] = [], tones: Tone[] = [];
    let at = 0, shown = -1;
    for (const b of beats) { starts.push(at); tones.push(...b.tones.map((t) => ({ ...t, start: at + t.start }))); at += b.length; }
    this.light(null);
    const done = await this.host.play(tones, (seconds) => {
      if (mine !== this.turn) return;
      const i = starts.findLastIndex((s) => s <= seconds + 0.01);
      if (i === shown || i < 0) return;
      shown = i;
      this.light(beats[i].light ?? null, beats[i].notes, beats[i].wanted);
    });
    if (mine === this.turn) this.light(null);
    return done && mine === this.turn;
  }

  /** The names keep these tones apart from the mixer, so that a part that is switched off there can still be practiced. */
  private readonly tone = (voice: string, pitch: string, length: number, start = 0): Tone => ({ voice: `practice-${voice}`, midi: midi(pitch), start, length });
  private readonly sung = (voice: string): boolean => !(this.without && voice === this.voice);

  /** A note of the scale is lit on the pipe, because the music may not have it. */
  private readonly onPipe = (pitch: string): string => `pipe-${pipeNoteFor(pipeNotes(this.pipe), midi(pitch) % 12)}`;
  /** Everyone's notes, and the chosen singer's own as the one to find when it is left out. */
  private readonly lit = (all: { voice: string; noteId: string }[]): Pick<Beat, "notes" | "wanted"> => ({ notes: all.filter((s) => this.sung(s.voice)).map((s) => s.noteId), wanted: all.find((s) => !this.sung(s.voice))?.noteId });

  /** The scale up to the note before the last one, which the singer then holds. Empty for a singer who jumps. */
  private approach(voice: string, way: FirstRoute, tag: string): Beat[] {
    if (!this.walkers.has(voice)) return [];
    return way.walk.slice(0, -1).map((w, i) => ({ length: STEP, light: `${tag}-${voice} ${tag}-${voice}-${i} ${this.onPipe(w.pitch)}`, tones: this.sung(voice) ? [this.tone(voice, w.pitch, STEP - 0.05)] : [] }));
  }

  /** Everyone holds their note from their turn on, as in a bell chord. Those who walk the scale do so while the others hold. */
  private bell(b: FirstBuild, tag: string): Beat[] {
    const step = 1.1, hold = 2, beats: Beat[] = [], held: { at: number; voice: string; pitch: string; beat: Beat }[] = [];
    let at = 0;
    b.steps.forEach((s, i) => {
      const holding = this.lit(b.steps.slice(0, i)), before = this.approach(s.voice, s.way, tag).map((x) => ({ ...x, ...holding }));
      const beat: Beat = { ...this.lit(b.steps.slice(0, i + 1)), light: `${tag}-${s.voice} ${tag}-${s.voice}-${s.way.walk.length - 1}`, length: i === b.steps.length - 1 ? step + hold : step, tones: [] };
      at += before.length * STEP;
      held.push({ at, voice: s.voice, pitch: s.pitch, beat });
      beats.push(...before, beat);
      at += beat.length;
    });
    for (const n of held) if (this.sung(n.voice)) n.beat.tones.push(this.tone(n.voice, n.pitch, at - n.at - 0.1));
    return beats;
  }

  /**
   * One singer's way to a note, in the sound that is chosen for the whole app: along the scale, or as an arpeggio that
   * passes the notes of `chord` on the way and rings on. It is heard also when that singer is left out of the chord.
   */
  private alone(voice: string, way: FirstRoute, tag: string, noteId: string, scale: boolean, chord: Set<number>): Beat[] {
    const row = `${tag}-${voice}`, last = way.walk.length - 1, notes = way.walk.map((w, i) => ({ pitch: w.pitch, i }));
    const path = scale ? notes : notes.filter(({ pitch, i }) => i === 0 || i === last || chord.has(midi(pitch) % 12));
    // The note that the singer listens to can lie in another octave.
    if (!scale && way.from !== notes[0].pitch) path.unshift({ pitch: way.from, i: -1 });
    const step = scale ? STEP : 0.75, total = (path.length - 1) * step + 1.9;
    return path.map(({ pitch, i }, k) => {
      const end = k === path.length - 1, length = end ? 1.9 : step;
      return { length, notes: end ? [noteId] : [], wanted: end ? undefined : noteId, light: `${row} ${row}-${i}${end ? "" : ` ${this.onPipe(pitch)}`}`, tones: [this.tone(voice, pitch, (scale ? length : total - k * step) - 0.05)] };
    });
  }

  /** Both ways to hear how a singer gets to a note. The one that singer uses comes first. */
  private listen(voice: string, way: FirstRoute, tag: string, noteId: string, chord: Set<number>): HTMLElement {
    const one = way.from === way.to, who = this.host.nameOf(voice), ways = one ? [["Note", false] as const] : this.walkers.has(voice) ? [["Scale", true], ["Arpeggio", false]] as const : [["Arpeggio", false], ["Scale", true]] as const;
    return h("div", { class: "row listen" }, ...ways.map(([name, scale]) => h("button", { class: "small", "aria-label": `${name}, ${who}`, onclick: () => void this.perform(this.alone(voice, way, tag, noteId, scale, chord)) }, icon("play"), name)));
  }

  private together(b: FirstBuild, length = 2.4): Beat {
    return { ...this.lit(b.steps), length, tones: b.steps.filter((s) => this.sung(s.voice)).map((s) => this.tone(s.voice, s.pitch, length - 0.1)) };
  }

  // ---- Practice, with silence to hear each note inwardly before it sounds

  /**
   * Says what to do, and plays nothing new until the time is up or the singer goes on. The syllables of a scale light up
   * without a sound. `ringing` are the notes of a chord that is held meanwhile.
   */
  private silence(words: string, wanted: string | undefined, voice: string, way?: FirstRoute, tag = "mine", ringing: string[] = []): Promise<boolean> {
    const mine = ++this.turn, sound = this.host.soundTurn(), walk = way && this.walkers.has(voice) ? way.walk : [];
    const step = Math.min(0.9, Math.max(0.5, this.pause / (walk.length + 1) || 0.9)), length = this.pause && Math.max(this.pause, step * (walk.length + 1));
    this.words.textContent = words;
    this.cue.classList.add("waiting");
    this.light(null, ringing, wanted);
    return new Promise((resolve) => {
      const began = performance.now();
      let shown = -1;
      const end = (on: boolean): void => {
        clearInterval(timer);
        if (this.goOn === next) this.goOn = null;
        this.cue.classList.remove("waiting");
        resolve(on);
      };
      const next = (): void => end(true);
      const timer = setInterval(() => {
        const seconds = (performance.now() - began) / 1000, i = Math.min(walk.length - 1, Math.floor(seconds / step));
        if (mine !== this.turn || sound !== this.host.soundTurn()) { end(false); return; }
        if (length) this.bar.value = Math.min(1, seconds / length); else this.bar.removeAttribute("value");
        if (i !== shown) { shown = i; this.light(`${tag}-${voice} ${tag}-${voice}-${i} ${this.onPipe(walk[i].pitch)}`, ringing, wanted); }
        if (length && seconds >= length) end(true);
      }, 40);
      this.goOn = next;
    });
  }

  /** Runs the steps of a practice until one is cut short. */
  private async practice(steps: (() => Promise<boolean>)[]): Promise<void> {
    this.stop();
    const run = this.runs;
    this.cue.hidden = false;
    this.bar.value = 0;
    document.getElementById("first-go-on")?.focus({ preventScroll: true });
    this.cue.scrollIntoView({ block: "nearest" });
    for (const step of steps) if (run !== this.runs || !(await step())) break;
    if (run === this.runs) { const had = this.cue.contains(document.activeElement); this.stop(); if (had) document.getElementById("first-practice")?.focus({ preventScroll: true }); }
  }

  private readonly hear = (words: string, play: () => Promise<boolean>) => (): Promise<boolean> => { this.words.textContent = words; this.bar.value = 0; return play(); };
  private readonly hearKey = (key: FirstKey, note: number): (() => Promise<boolean>) => this.hear(`Listen to the key note, ${pretty(key.tonic)}.`, () => this.blow(note, 2.5));

  /**
   * A bell chord without gaps: every note rings on while the next singer hears theirs inwardly and joins. Only the first
   * singer has silence, after the key note. Whoever is left out sings to the notes that ring.
   */
  private practiceBuild(b: FirstBuild, tag: string): (() => Promise<boolean>)[] {
    const ask = (s: FirstStep): string => `${this.host.nameOf(s.voice)}, hear your note in your head. ${this.walkers.has(s.voice) ? `Go ${s.way.walk.map((w) => w.syllable).join(", ")}.` : s.how}`;
    const joins = b.steps.map((s, i) => async (): Promise<boolean> => {
      const heard = b.steps.slice(0, i + 1).filter((x) => this.sung(x.voice)), next = b.steps[i + 1];
      // On a piano the notes fade, so all are struck again with the new one, and every two seconds while they are held.
      const add = this.host.fades() ? heard : heard.filter((x) => x === s), run = this.runs;
      const strike = (): Promise<boolean> => this.host.join(add.map((x) => ({ voice: `practice-${x.voice}`, midi: midi(x.pitch) })));
      this.held = this.host.soundTurn();
      if (add.length && !(await strike())) return false;
      const again = this.host.fades() && add.length ? setInterval(() => { if (run === this.runs && this.held === this.host.soundTurn()) void strike(); }, 2000) : undefined;
      const ringing = heard.map((x) => x.noteId), now = this.sung(s.voice) ? `The ${this.host.nameOf(s.voice).toLowerCase()} sings ${bare(s.pitch)}.` : `Now sing your ${bare(s.pitch)}.`;
      const on = next ? await this.silence(`${now} ${ask(next)}`, next.noteId, next.voice, next.way, tag, ringing) : await this.silence(`${now} Listen until the chord locks.`, this.sung(s.voice) ? undefined : s.noteId, s.voice, undefined, tag, ringing);
      clearInterval(again);
      if (on && !next) { this.host.release(); this.held = null; }
      return on;
    });
    return [() => this.silence(ask(b.steps[0]), b.steps[0].noteId, b.steps[0].voice, b.steps[0].way, tag), ...joins];
  }

  private readonly atOnce = (first: FirstBuild): (() => Promise<boolean>) => this.hear(this.without ? "Now sing your note in the chord." : "Now everyone at once.", () => this.perform([this.together(first, 3.5)]));

  private practiceRow(steps: () => (() => Promise<boolean>)[], hint = "After the key note, the first singer has a moment of silence. Then every note rings on while the next singer gets ready and joins."): HTMLElement {
    const time = h("select", { id: "first-pause", onchange: () => { this.pause = Number(time.value); write("firstPause", time.value); } }, ...PAUSES.map(([s, name]) => h("option", { value: s, selected: s === this.pause }, name)));
    return h("div", { class: "practice" }, h("div", { class: "row" }, h("button", { class: "strong", id: "first-practice", onclick: () => void this.practice(steps()) }, icon("play"), "Practice"),
      h("label", { class: "field", for: "first-pause" }, "Time for each", time)), h("p", { class: "hint" }, hint), this.cue);
  }

  // ---- The tab

  view(): Node[] {
    const found = this.host.find(this.key);
    if (!found) return [h("p", { class: "hint" }, "There is nothing to sing in this song.")];
    const { key } = found, me = found.singers.find((s) => s.voice === this.voice) ?? found.singers[0];
    this.voice = me.voice;
    const notes = pipeNotes(this.pipe), note = pipeNoteFor(notes, midi(`${key.tonic}4`) % 12);

    const pipe = pipePicture({ model: this.pipe, notes, marked: note, blow: (m) => void this.blow(m) });
    const model = h("select", { id: "pipe-model", onchange: () => { this.pipe = model.value as PipeModel; write("pipeModel", this.pipe); this.host.redraw(); } }, ...PIPES.map(([id, name]) => h("option", { value: id, selected: id === this.pipe }, name)));

    const own = this.host.find()!.key, same = (a: FirstKey, b: FirstKey): boolean => a.tonic === b.tonic && a.mode === b.mode;
    const choices = [own, ...["major", "minor"].flatMap((mode) => KEYS.map((tonic) => ({ tonic, mode })))].filter((k, i) => !i || !same(k, own));
    const keyPick = h("select", { id: "first-key", onchange: () => { const k = choices[Number(keyPick.value)]; this.key = same(k, own) ? undefined : k; this.route = 0; this.host.redraw(); } },
      ...choices.map((k, i) => h("option", { value: i, selected: same(k, key) }, keyName(k))));

    const body = h("div", { class: "first" }, h("div", { class: "setup" }, h("h2", {}, "Find your first note"), pipe,
      !this.simple && h("div", { class: "row" }, h("label", { class: "field", for: "first-key" }, "Key", keyPick), h("label", { class: "field", for: "pipe-model" }, "Pipe", model)),
      !this.simple && this.parts(found.singers.map((s) => s.voice))),
      h("div", { class: "technique" }, !this.simple && this.ways(),
      h("div", { class: "way", id: "way-body", ...(this.simple ? {} : { role: "tabpanel", "aria-labelledby": `way-${this.way}` }) },
        ...(this.open === "build" ? this.buildView(found, note) : this.open === "home" ? this.homeView(found, note) : this.routeView(found, me, note)))));
    this.body = body;
    return [body];
  }

  /** The three techniques, as tabs inside this one. */
  private ways(): HTMLElement {
    const open = (way: Way): void => { this.turn++; this.way = way; write("firstWay", way); this.host.redraw(); document.getElementById(`way-${way}`)?.focus({ preventScroll: true }); };
    const turn = (e: KeyboardEvent): void => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const i = WAYS.findIndex(([w]) => w === this.way) + (e.key === "ArrowRight" ? 1 : WAYS.length - 1);
      open(WAYS[i % WAYS.length][0]);
    };
    return h("div", { class: "ways", role: "tablist", "aria-label": "Ways to find your first note" }, ...WAYS.map(([way, name]) =>
      h("button", { role: "tab", id: `way-${way}`, "aria-selected": String(way === this.way), "aria-controls": "way-body", tabindex: way === this.way ? 0 : -1, onclick: () => open(way), onkeydown: turn as EventListener }, name)));
  }

  private readonly short = (voice: string): string => this.host.nameOf(voice).replace(/^Baritone$/, "Bari");

  /** Whose note is looked for, and a check box under each part for the help that singer wants. */
  private parts(voices: string[]): HTMLElement {
    const box = (v: string): HTMLElement => {
      const tick = h("input", { type: "checkbox", id: `walks-${v}`, checked: this.walkers.has(v), onchange: () => {
        this.turn++;
        if (tick.checked) this.walkers.add(v); else this.walkers.delete(v);
        write("firstWalkers", [...this.walkers].join(" "));
        this.host.redraw();
        document.getElementById(`walks-${v}`)?.focus({ preventScroll: true });
      } });
      return h("label", { for: `walks-${v}` }, tick, this.short(v));
    };
    return h("div", { class: "pick" }, h("span", { id: "first-i-sing" }, "I sing"),
      h("div", { class: "modes parts-row", role: "group", "aria-labelledby": "first-i-sing" }, ...voices.map((v) =>
        h("button", { "data-voice": v, "aria-pressed": String(v === this.voice), onclick: () => { this.turn++; this.voice = v; this.route = 0; write("firstVoice", v); this.host.redraw(); } }, this.short(v)))),
      h("span", { id: "first-walkers" }, "Use do re mi to find the note"),
      h("div", { class: "parts-row walkers", role: "group", "aria-labelledby": "first-walkers", "aria-describedby": "first-walkers-hint" }, ...voices.map(box)),
      h("small", { class: "hint", id: "first-walkers-hint" }, "Parts without a check mark go by interval."));
  }

  private button(words: string, act: () => unknown, strong = false): HTMLElement { return h("button", { class: strong ? "strong" : "plain", onclick: () => void act() }, icon("play"), words); }

  private readonly keyButton = (key: FirstKey, note: number): HTMLElement => this.button(`Blow ${pretty(key.tonic)}`, () => this.blow(note));

  private all(first: FirstBuild): HTMLElement {
    const box = h("input", { type: "checkbox", id: "without-me", checked: this.without, onchange: () => { this.without = box.checked; } });
    return h("div", { class: "together" }, this.button(first.steps.length < 3 ? "Hear how the song starts" : "Hear the first chord", () => this.perform([this.together(first, 3)])),
      h("label", { for: "without-me" }, box, " Leave out my note, so that I can sing it"));
  }

  /** The scale to a singer's note. Each syllable can be heard. */
  private syllables(voice: string, way: FirstRoute, tag: string): HTMLElement {
    return h("div", { class: "walk", role: "group", "aria-label": `The scale to the ${this.host.nameOf(voice)}'s note` }, ...way.walk.map((w, i) => {
      const light = `${tag}-${voice}-${i}`;
      return h("button", { "data-light": light, onclick: () => void this.perform([{ length: 1.1, light: `${light} ${this.onPipe(w.pitch)}`, tones: [this.tone(voice, w.pitch, 1)] }]) }, h("strong", {}, w.syllable), h("small", {}, bare(w.pitch)));
    }));
  }

  /** From the key note straight to the singer's own note. Everyone does this alone, and then all sing at once. */
  private routeView(found: FirstPitch, me: FirstPitch["singers"][number], note: number): Node[] {
    const { voice } = me, r = me.routes[this.route] ?? me.routes[0], other = me.routes.find((x) => x !== r), scale = this.walkers.has(voice), tune = r.direction === "same" ? undefined : TUNES[r.direction][r.semitones];
    const name = pretty(found.key.tonic), when = me.enters === "before" ? " You start before the full chord." : me.enters === "after" ? " You come in after the others." : "";
    const place = (way: FirstRoute): string => (way.direction === "same" ? "the key note itself" : `${way.interval} ${way.direction === "up" ? "above" : "below"} the key note`);
    const think = r.direction === "same" ? "Hum the key note in your own range." : scale ? `Sing or think the scale ${r.direction} to your note.` : `In your head, go ${r.direction} ${r.interval}.${tune ? ` That is how ${tune} begins.` : ""}`;
    const tonic = midi(`${found.key.tonic}4`), triad = new Set([0, found.key.mode === "major" ? 4 : 3, 7].map((x) => (tonic + x) % 12));
    const others = found.singers.filter((s) => s !== me).map((s) => ({ voice: s.voice, noteId: s.noteId, pitch: s.first, how: `${place(s.routes[0])[0].toUpperCase()}${place(s.routes[0]).slice(1)}.`, way: s.routes[0] }));
    return [
      h("p", { class: "mine" }, `Your first note is ${bare(me.first)}, ${place(r)}.${when}`),
      ...(scale && r.walk.length > 1 ? [this.syllables(voice, r, "mine")] : []),
      ...(other ? [h("button", { class: "link", onclick: () => { this.turn++; this.route = me.routes.indexOf(other); this.host.redraw(); } }, other.direction === "same" ? `Hum the ${name} at your own note instead` : `Come from the ${name} ${other.direction === "up" ? "below" : "above"} instead`)] : []),
      this.practiceRow(() => [
        this.hearKey(found.key, note),
        () => this.silence(`Now hear your note in your head. ${r.direction === "same" ? "It is the key note, in your own range." : scale ? `Go ${r.walk.map((w) => w.syllable).join(", ")}.` : `Go ${r.direction} ${r.interval}.${tune ? ` That is how ${tune} begins.` : ""}`}`, me.noteId, voice, r),
        this.hear(`Here is your ${bare(me.first)}. Did you have it?`, () => this.perform([{ length: 2.6, light: `mine-${voice}-${r.walk.length - 1}`, notes: [me.noteId], tones: [this.tone(voice, me.first, 2)] }])),
        this.atOnce(found.first),
      ], "Hear your note in your head during the silence. Then the app plays it, so that you can check."),
      h("ol", { class: "steps" },
        h("li", {}, h("p", {}, `Hear the key note, and hum it where it is comfortable for you${r.direction === "same" ? "" : `, at ${pretty(r.from)}`}.`), this.keyButton(found.key, note)),
        h("li", {}, h("p", {}, think)),
        h("li", {}, h("p", {}, "Hum your note, then check it."), h("div", { class: "row" }, this.button("Hear my note", () => this.perform([{ length: 2.1, notes: [me.noteId], tones: [this.tone(voice, me.first, 2)] }])),
          r.direction !== "same" && this.listen(voice, r, "mine", me.noteId, triad))),
        h("li", {}, h("p", {}, "Sing it together."), this.all(found.first))),
      ...(others.length && !this.simple ? [h("h3", {}, "The other singers"), this.table(others, "straight", triad)] : []),
    ];
  }

  private table(steps: Omit<FirstStep, "degree">[], tag: string, chord = new Set(steps.map((s) => midi(s.pitch) % 12))): HTMLElement {
    return h("ol", { class: "build" }, ...steps.map((s) => h("li", { "data-light": `${tag}-${s.voice}`, class: s.voice === this.voice ? "me" : undefined },
      h("strong", {}, `${this.host.nameOf(s.voice)}: ${bare(s.pitch)}`), h("p", {}, s.how), this.walkers.has(s.voice) && this.syllables(s.voice, s.way, tag), this.listen(s.voice, s.way, tag, s.noteId, chord))));
  }

  /** The chord one singer at a time, as in a bell chord. */
  private buildView(found: FirstPitch, note: number): Node[] {
    const { first } = found, own = found.singers.find((s) => s.voice === this.voice)!, sings = first.steps.find((s) => s.voice === this.voice);
    return [
      h("p", { class: "mine" }, first.name === "N.C." ? "The song does not start on a full chord. Sing its notes one after another." : `The first chord is ${pretty(first.name)}. Each singer finds a note by listening to the others.`),
      h("div", { class: "row" }, this.keyButton(found.key, note), this.button("Hear it build", () => this.perform(this.bell(first, "first")))),
      this.practiceRow(() => [this.hearKey(found.key, note), ...this.practiceBuild(first, "first")]),
      this.table(first.steps, "first"),
      ...(own.first !== sings?.pitch ? [h("p", { class: "hint" }, `Your own first note is ${bare(own.first)}, ${own.enters === "before" ? "before" : "after"} this chord.`)] : []),
      this.all(first),
    ];
  }

  /** The first plain chord on the key note, and from there back to the beginning. */
  private homeView(found: FirstPitch, note: number): Node[] {
    const { home, first, key } = found, kind = key.mode === "minor" ? "minor" : "major";
    if (!home) return [h("p", { class: "mine" }, `This song has no plain ${pretty(key.tonic)} ${kind} chord to start from. Try another way.`)];
    if (home.back.length === 1) return [h("p", { class: "mine" }, `This song starts on its home chord, ${pretty(home.name)}, so there is nothing to back up from. Build it from the key note.`), h("div", { class: "row" }, this.keyButton(key, note), this.button("Hear it build", () => this.perform(this.bell(home, "home")))), this.practiceRow(() => [this.hearKey(key, note), ...this.practiceBuild(home, "home")]), this.table(home.steps, "home"), this.all(first)];
    const steps = home.back, count = steps.length - 1, voices = found.singers.map((s) => s.voice);
    const chord = (i: number, length: number): Beat => ({ length, light: `back-${i}`, ...this.lit(Object.entries(steps[i].noteIds).map(([v, noteId]) => ({ voice: v, noteId }))), tones: Object.entries(steps[i].pitches).filter(([v]) => this.sung(v)).map(([v, p]) => this.tone(v, p, length - 0.04)) });
    const order = steps.map((_, i) => i), ends = (i: number): number => (i === 0 || i === count ? 1.9 : 1);
    // The chosen singer's own way back, in words, as long as it is short enough to remember.
    const moves = steps.slice(1).map((s) => s.moves[this.voice]), sings = steps.map((s) => s.syllables[this.voice]);
    const own = count > 6 || !moves.every(Boolean) ? null : this.walkers.has(this.voice) ? `${sings.join(", ")}.` : `${moves.map((m) => (m.direction === "same" ? "stay" : `${m.direction} ${m.interval}`)).join(", then ")}.`;
    return [
      h("p", { class: "mine" }, `The first ${pretty(home.name)} chord, on the key note, comes in measure ${this.host.measureName(home.measureId)}, ${count === 1 ? "one chord" : `${count} chords`} after the start.${count > 6 ? " That is a long way back, so another way may be easier here." : ""}`),
      this.practiceRow(() => [this.hearKey(key, note), ...this.practiceBuild(home, "home"), ...order.slice(1).flatMap((i) => {
        const move = steps[i].moves[this.voice], syllable = steps[i].syllables[this.voice];
        return [
          () => this.silence(`Back up to ${pretty(steps[i].name)}. ${move ? `Hear your next note: ${this.walkers.has(this.voice) ? syllable : move.direction === "same" ? "it stays the same" : `${move.direction} ${move.interval}`}.` : "You have no note to move from here."}`, steps[i].noteIds[this.voice], this.voice),
          this.hear(i === count ? "This is the first chord. Your song starts here." : `This is ${pretty(steps[i].name)}.`, () => this.perform([chord(i, 2.2)])),
        ];
      })]),
      h("ol", { class: "steps" },
        h("li", {}, h("p", {}, `Build the ${pretty(home.name)} chord.`), h("div", { class: "row" }, this.keyButton(key, note), this.button("Hear it build", () => this.perform(this.bell(home, "home")))), this.table(home.steps, "home")),
        h("li", {}, h("p", {}, "Back up to your first note."), h("div", { class: "scroll", tabindex: 0, role: "group", "aria-label": "The way back" }, h("table", { class: "back" },
          h("thead", {}, h("tr", {}, h("td", {}), ...order.map((i) => h("th", { scope: "col", "data-light": `back-${i}` }, pretty(steps[i].name))))),
          h("tbody", {}, ...voices.map((v) => h("tr", { class: v === this.voice ? "me" : undefined }, h("th", { scope: "row" }, this.host.nameOf(v)), ...order.map((i) => h("td", { "data-light": `back-${i}` }, steps[i].pitches[v] ? bare(steps[i].pitches[v]) : "–", this.walkers.has(v) && steps[i].pitches[v] ? h("small", {}, steps[i].syllables[v]) : null))))))),
          own && h("p", { class: "own-way" }, `Your way back: ${own}`),
          this.button("Hear it back up", () => this.perform(order.map((i) => chord(i, ends(i)))))),
        h("li", {}, h("p", {}, "Start the song."), this.button("Hear it from the start", () => this.perform([...order].reverse().map((i) => chord(i, ends(i))))), this.all(first))),
    ];
  }
}
