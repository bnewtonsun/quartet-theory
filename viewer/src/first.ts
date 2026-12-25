/** The "First pitch" tab: ways to find the first note from the pitch pipe, and to practice them. The host works out the music. */
import { h, icon } from "./dom.ts";
import { type PipeModel, pipeNoteFor, pipeNotes, pipePicture, PIPES, recordingFor } from "./pipe.ts";
import { midiOf, parsePitch, pretty } from "./pitch.ts";
import type { Tone } from "./player.ts";

export interface FirstKey { tonic: string; mode: string }
export interface FirstRoute { from: string; to: string; direction: "up" | "down" | "same"; semitones: number; interval: string; walk: { pitch: string; syllable: string }[] }
export interface FirstBuild { chordId: string; name: string; measureId: string; steps: { voice: string; pitch: string; degree: string; how: string }[] }
/** What the analyzer finds out about the beginning of a song. */
export interface FirstPitch {
  key: FirstKey;
  first: FirstBuild;
  singers: { voice: string; first: string; enters: "with" | "before" | "after"; routes: FirstRoute[] }[];
  home: (FirstBuild & { back: { chordId: string; name: string; pitches: Record<string, string> }[] }) | null;
}

export interface FirstHost {
  nameOf(voice: string): string;
  measureName(measureId: string): string;
  /** The beginning of the open song, with another key note if a person chose one. */
  find(key?: FirstKey): FirstPitch | null;
  /** Plays, and gives true when nothing cut it short. `onTime` runs on every frame. */
  play(tones: Tone[], onTime?: (seconds: number) => void): Promise<boolean>;
  /** Blows the pitch pipe, and gives true when nothing cut it short. */
  blow(recording: { sound: string; rate: number }): Promise<boolean>;
  /** Lights a chord in the music. */
  show(chordId: string): void;
  redraw(): void;
}

type Way = "interval" | "scale" | "build" | "home";
const WAYS: [Way, string][] = [["interval", "Interval"], ["scale", "Do re mi"], ["build", "Build the chord"], ["home", "Back up from home"]];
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

interface Beat { tones: Tone[]; length: number; light?: string; chordId?: string }

export class FirstPitchTab {
  private readonly host: FirstHost;
  private pipe: PipeModel = read("pipe") === "A" ? "A" : "E";
  private voice = read("firstVoice") ?? "L";
  private way: Way = WAYS.find(([w]) => w === read("firstWay"))?.[0] ?? "interval";
  private key: FirstKey | undefined;
  /** Which of the two ways from the key note is shown: 0 is the nearer one. */
  private route = 0;
  private without = false;
  private body: HTMLElement | null = null;
  private turn = 0;

  constructor(host: FirstHost) { this.host = host; }

  /** Forgets what belonged to the song before. */
  opened(): void { this.key = undefined; this.route = 0; }

  /** The key note of the song, or the one a person chose here, and a recording of it on the chosen pipe. */
  keyNote(): { name: string; sound: string } | null {
    const key = this.host.find(this.key)?.key;
    if (!key) return null;
    const found = recordingFor(pipeNoteFor(pipeNotes(this.pipe), midi(`${key.tonic}4`) % 12));
    return found && { name: pretty(key.tonic), sound: found.sound };
  }

  // ---- Sound

  private light(id: string | null): void {
    this.body?.querySelectorAll(".sounding").forEach((el) => el.classList.remove("sounding"));
    if (id) this.body?.querySelectorAll(`[data-light~="${id}"]`).forEach((el) => el.classList.add("sounding"));
  }

  private async blow(note: number): Promise<boolean> {
    const mine = ++this.turn;
    this.light(`pipe-${note}`);
    const found = recordingFor(note), done = found !== null && await this.host.blow(found);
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
      this.light(beats[i].light ?? null);
      if (beats[i].chordId) this.host.show(beats[i].chordId!);
    });
    if (mine === this.turn) this.light(null);
    return done && mine === this.turn;
  }

  /** The names keep these tones apart from the mixer, so that a part that is switched off there can still be practiced. */
  private readonly tone = (voice: string, pitch: string, length: number, start = 0): Tone => ({ voice: `practice-${voice}`, midi: midi(pitch), start, length });
  private readonly sung = (voice: string): boolean => !(this.without && voice === this.voice);

  /** Everyone holds their note from their turn on, as in a bell chord. */
  private bell(b: FirstBuild, tag: string): Beat[] {
    const step = 1.1, hold = 2, total = b.steps.length * step + hold;
    return b.steps.map((s, i) => ({ chordId: b.chordId, light: `${tag}-${s.voice}`, length: i === b.steps.length - 1 ? step + hold : step, tones: this.sung(s.voice) ? [this.tone(s.voice, s.pitch, total - i * step - 0.1)] : [] }));
  }

  private together(b: FirstBuild, length = 2.4): Beat {
    return { chordId: b.chordId, length, tones: b.steps.filter((s) => this.sung(s.voice)).map((s) => this.tone(s.voice, s.pitch, length - 0.1)) };
  }

  // ---- The tab

  view(): Node[] {
    const found = this.host.find(this.key);
    if (!found) return [h("p", { class: "hint" }, "There is nothing to sing in this song.")];
    const { key } = found, me = found.singers.find((s) => s.voice === this.voice) ?? found.singers[0];
    this.voice = me.voice;
    const notes = pipeNotes(this.pipe), note = pipeNoteFor(notes, midi(`${key.tonic}4`) % 12);

    const pipe = pipePicture({ model: this.pipe, notes, marked: note, blow: (m) => void this.blow(m) });
    const model = h("select", { id: "pipe-model", onchange: () => { this.pipe = model.value as PipeModel; write("pipe", this.pipe); this.host.redraw(); } }, ...PIPES.map(([id, name]) => h("option", { value: id, selected: id === this.pipe }, name)));

    const own = this.host.find()!.key, same = (a: FirstKey, b: FirstKey): boolean => a.tonic === b.tonic && a.mode === b.mode;
    const choices = [own, ...["major", "minor"].flatMap((mode) => KEYS.map((tonic) => ({ tonic, mode })))].filter((k, i) => !i || !same(k, own));
    const keyPick = h("select", { id: "first-key", onchange: () => { const k = choices[Number(keyPick.value)]; this.key = same(k, own) ? undefined : k; this.route = 0; this.host.redraw(); } },
      ...choices.map((k, i) => h("option", { value: i, selected: same(k, key) }, keyName(k))));

    const body = h("div", { class: "first" }, h("h2", {}, "Find your first note"), pipe,
      h("div", { class: "row" }, h("label", { class: "field", for: "first-key" }, "Key", keyPick), h("label", { class: "field", for: "pipe-model" }, "Pipe", model)),
      h("p", { class: "hint" }, "This pipe sound is temporary: a guitar pitch pipe, until there are recordings of a round one."),
      this.choice("I sing", found.singers.map((s) => [s.voice, this.host.nameOf(s.voice)]), this.voice, (v) => { this.voice = v; this.route = 0; write("firstVoice", v); }),
      this.choice("Find it by", WAYS, this.way, (w) => { this.way = w as Way; write("firstWay", w); }),
      ...(this.way === "build" ? this.buildView(found, note) : this.way === "home" ? this.homeView(found, note) : this.routeView(found, me, note)));
    this.body = body;
    return [body];
  }

  private choice(title: string, options: readonly (readonly [string, string])[], chosen: string, pick: (id: string) => void): HTMLElement {
    const id = `first-${title.toLowerCase().replace(/ /g, "-")}`;
    return h("div", { class: "pick" }, h("span", { id }, title), h("div", { class: "modes two", role: "group", "aria-labelledby": id }, ...options.map(([value, name]) =>
      h("button", { "data-choice": value, "aria-pressed": String(value === chosen), onclick: () => { this.turn++; pick(value); this.host.redraw(); } }, name))));
  }

  private button(words: string, act: () => unknown, strong = false): HTMLElement { return h("button", { class: strong ? "strong" : "plain", onclick: () => void act() }, icon("play"), words); }

  private readonly keyButton = (key: FirstKey, note: number): HTMLElement => this.button(`Blow ${pretty(key.tonic)}`, () => this.blow(note));

  private all(first: FirstBuild): HTMLElement {
    const box = h("input", { type: "checkbox", id: "without-me", checked: this.without, onchange: () => { this.without = box.checked; } });
    return h("div", { class: "together" }, this.button(first.steps.length < 3 ? "Hear how the song starts" : "Hear the first chord", () => this.perform([this.together(first, 3)])),
      h("label", { for: "without-me" }, box, " Leave out my note, so that I can sing it"));
  }

  /** From the key note straight to the singer's own note, by interval or along the scale. */
  private routeView(found: FirstPitch, me: FirstPitch["singers"][number], note: number): Node[] {
    const { voice } = me, r = me.routes[this.route] ?? me.routes[0], other = me.routes.find((x) => x !== r), scale = this.way === "scale", tune = r.direction === "same" ? undefined : TUNES[r.direction][r.semitones];
    const name = pretty(found.key.tonic), alone = me.enters === "before" ? " You start before the full chord." : me.enters === "after" ? " You come in after the others." : "";
    const chips = h("div", { class: "walk", role: "group", "aria-label": "The scale from the key note to your note" }, ...r.walk.map((w, i) => h("button", { "data-light": `walk-${i}`, onclick: () => void this.perform([{ length: 1.1, light: `walk-${i}`, tones: [this.tone(voice, w.pitch, 1)] }]) }, h("strong", {}, w.syllable), h("small", {}, bare(w.pitch)))));
    const walk = (): Beat[] => r.walk.map((w, i) => { const last = i === r.walk.length - 1, length = last ? 1.9 : 0.62; return { length, light: `walk-${i}`, tones: [this.tone(voice, w.pitch, length - 0.05)] }; });
    const jump = (): Beat[] => [{ length: 1.3, tones: [this.tone(voice, r.from, 1.2)] }, { length: 1.8, tones: [this.tone(voice, r.to, 1.7)] }];
    const what = r.direction === "same" ? `Your first note is ${bare(me.first)}, the key note itself.` : `Your first note is ${bare(me.first)}, ${r.interval} ${r.direction === "up" ? "above" : "below"} the key note.`;
    const think = r.direction === "same" ? "Hum the key note in your own range." : scale ? `Sing or think the scale ${r.direction} to your note.` : `In your head, go ${r.direction} ${r.interval}.${tune ? ` That is how ${tune} begins.` : ""}`;
    return [
      h("p", { class: "mine" }, what + alone),
      ...(scale && r.walk.length > 1 ? [chips] : []),
      ...(other ? [h("button", { class: "link", onclick: () => { this.turn++; this.route = me.routes.indexOf(other); this.host.redraw(); } }, `Come from the ${name} ${other.direction === "up" ? "below" : "above"} instead`)] : []),
      h("ol", { class: "steps" },
        h("li", {}, h("p", {}, "Hear the key note."), this.keyButton(found.key, note)),
        h("li", {}, h("p", {}, think)),
        h("li", {}, h("p", {}, "Hum your note, then check it."), h("div", { class: "row" }, this.button("Hear my note", () => this.perform([{ length: 2.1, tones: [this.tone(voice, me.first, 2)] }])),
          r.direction !== "same" && this.button(scale ? "Hear the scale" : "Hear the interval", () => this.perform(scale ? walk() : jump())))),
        h("li", {}, h("p", {}, "Sing it together."), this.all(found.first))),
    ];
  }

  private table(b: FirstBuild, tag: string): HTMLElement {
    return h("ol", { class: "build" }, ...b.steps.map((s) => h("li", { "data-light": `${tag}-${s.voice}`, class: s.voice === this.voice ? "me" : undefined },
      h("button", { class: "small", "aria-label": `Hear the ${this.host.nameOf(s.voice)}`, onclick: () => void this.perform([{ length: 1.6, light: `${tag}-${s.voice}`, tones: [this.tone(s.voice, s.pitch, 1.5)] }]) }, icon("play")),
      h("div", {}, h("strong", {}, `${this.host.nameOf(s.voice)}: ${bare(s.pitch)}`), h("p", {}, s.how)))));
  }

  /** The chord one singer at a time, as in a bell chord. */
  private buildView(found: FirstPitch, note: number): Node[] {
    const { first } = found, own = found.singers.find((s) => s.voice === this.voice)!, sings = first.steps.find((s) => s.voice === this.voice);
    return [
      h("p", { class: "mine" }, first.name === "N.C." ? "The song does not start on a full chord. Sing its notes one after another." : `The first chord is ${pretty(first.name)}. Each singer finds a note by listening to the others.`),
      h("div", { class: "row" }, this.keyButton(found.key, note), this.button("Hear it build", () => this.perform(this.bell(first, "first")))),
      this.table(first, "first"),
      ...(own.first !== sings?.pitch ? [h("p", { class: "hint" }, `Your own first note is ${bare(own.first)}, ${own.enters === "before" ? "before" : "after"} this chord.`)] : []),
      this.all(first),
    ];
  }

  /** The first plain chord on the key note, and from there back to the beginning. */
  private homeView(found: FirstPitch, note: number): Node[] {
    const { home, first, key } = found, kind = key.mode === "minor" ? "minor" : "major";
    if (!home) return [h("p", { class: "mine" }, `This song has no plain ${pretty(key.tonic)} ${kind} chord to start from. Try another way.`)];
    if (home.back.length === 1) return [h("p", { class: "mine" }, `This song starts on its home chord, ${pretty(home.name)}, so there is nothing to back up from. Build it from the key note.`), h("div", { class: "row" }, this.keyButton(key, note), this.button("Hear it build", () => this.perform(this.bell(home, "home")))), this.table(home, "home"), this.all(first)];
    const steps = home.back, count = steps.length - 1, voices = found.singers.map((s) => s.voice);
    const chord = (i: number, length: number): Beat => ({ length, light: `back-${i}`, chordId: steps[i].chordId, tones: Object.entries(steps[i].pitches).filter(([v]) => this.sung(v)).map(([v, p]) => this.tone(v, p, length - 0.04)) });
    const order = steps.map((_, i) => i), ends = (i: number): number => (i === 0 || i === count ? 1.9 : 1);
    return [
      h("p", { class: "mine" }, `The first ${pretty(home.name)} chord, on the key note, comes in measure ${this.host.measureName(home.measureId)}, ${count === 1 ? "one chord" : `${count} chords`} after the start.${count > 6 ? " That is a long way back, so another way may be easier here." : ""}`),
      h("ol", { class: "steps" },
        h("li", {}, h("p", {}, `Build the ${pretty(home.name)} chord.`), h("div", { class: "row" }, this.keyButton(key, note), this.button("Hear it build", () => this.perform(this.bell(home, "home")))), this.table(home, "home")),
        h("li", {}, h("p", {}, "Back up to your first note."), h("div", { class: "scroll", tabindex: 0, role: "group", "aria-label": "The way back" }, h("table", { class: "back" },
          h("thead", {}, h("tr", {}, h("td", {}), ...order.map((i) => h("th", { scope: "col", "data-light": `back-${i}` }, pretty(steps[i].name))))),
          h("tbody", {}, ...voices.map((v) => h("tr", { class: v === this.voice ? "me" : undefined }, h("th", { scope: "row" }, this.host.nameOf(v)), ...order.map((i) => h("td", { "data-light": `back-${i}` }, steps[i].pitches[v] ? bare(steps[i].pitches[v]) : "–"))))))),
          this.button("Hear it back up", () => this.perform(order.map((i) => chord(i, ends(i)))))),
        h("li", {}, h("p", {}, "Start the song."), this.button("Hear it from the start", () => this.perform([...order].reverse().map((i) => chord(i, ends(i))))), this.all(first))),
    ];
  }
}
