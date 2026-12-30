/** The "Learning tracks" tab: the tracks that a service on this computer finds for the open song, a player with a balance, and a mixer for the four voices. */
import { Deck, type Recording } from "./deck.ts";
import { h, icon } from "./dom.ts";
import { pretty } from "./pitch.ts";
import { SYNTHESIZER } from "./about.ts";
import { WebPanel, type WebTracks } from "./site.ts";

export type TrackKind = "mix" | "solo" | "left" | "right" | "predominant" | "missing" | "part" | "other";
export interface LearningTrack { id: string; name: string; kind: TrackKind; voice?: string }
export interface TrackSet { id: string; title: string; folder: string; count: number; /** Newer tracks took the place of these. */ earlier?: true }
export interface Library {
  folder: string; usual: boolean; also: { path: string; found: boolean }[]; complete: boolean;
  sets: (TrackSet & { tracks: LearningTrack[]; /** The keys of the music for which the person chose this set. */ chosen?: string[] })[];
  /** Sets that may belong to the song, and all others. */
  maybe: TrackSet[]; others: TrackSet[];
}
export interface Folders { path: string; parent?: string; folders: { name: string; path: string }[]; places: { name: string; path: string }[]; clouds?: { name: string; path: string }[] }
/** A note as it is sung, in seconds. */
export interface SongNote { voice: string; midi: number; start: number; length: number }
/** The course of the open song, and what shows a moment of it in the music. */
export interface Course { notes: SongNote[]; show(seconds: number): void }
/** The open song. `song` stays the same when notes are corrected. */
export interface SongRef { title: string; song: string }
/** An error named "SingProblem" has a message for the person. */
export interface LearningTracks {
  find(song: SongRef): Promise<Library>;
  /** Says whether a set belongs to the song. */
  belongs(song: SongRef, set: string, yes: boolean): Promise<Library>;
  /** Keeps which set the person listens to when the music is in this key. */
  choose(song: SongRef, set: string, key: string): Promise<Library>;
  /** Copies a track into the song's folder. */
  add(song: SongRef, file: File): Promise<void>;
  sound(track: string): Promise<ArrayBuffer>;
  /** Listens for the notes in a track. Gives pairs of a second in the song and the second in the track, or null when they are not in it. */
  timing(track: string, notes: SongNote[]): Promise<[number, number][] | null>;
  /** Chooses the folder for new tracks, or all other folders to look in. */
  settle(song: SongRef, wanted: { folder?: string; also?: string[] }): Promise<Library>;
  folders(path?: string): Promise<Folders>;
  openFolder(set: string): Promise<void>;
  /** Tracks from the website of a chorus and from the Downloads folder. */
  web?: WebTracks;
}

export interface LearningHost {
  root: HTMLElement;
  song(): Promise<SongRef | null>;
  /** The key that the music is shown in, that of the page, and that of the singing in the open project. */
  key(): { shown: string; original: string; sung: string };
  /** The singing in the open project, for the mixer when there are no solo tracks. */
  singing(): { voice: string; bytes: Uint8Array; songStart: number; pan: number }[] | null;
  /** Null when no music is open. */
  course(): Course | null;
  /** Stops everything else that sounds. */
  quiet(): void;
  attempt(work: () => Promise<void>): Promise<void>;
  /** What can be said about making the tracks: whether it is possible here, whether that is because Synthesizer V is not there, and how far it is. */
  making(): { possible: boolean; missing: boolean; count: number | null };
  make(): void;
  /** Goes to the place where the balance inside a chord is set. */
  balance(): void;
}

const NAMES: Record<string, string> = { T: "Tenor", L: "Lead", R: "Bari", B: "Bass" }, VOICES = Object.keys(NAMES);
const short = (voice: string): string => NAMES[voice] ?? voice;
/** The rows of the table: what the kind is called, and what is heard. */
const ROWS: [TrackKind, string, string][] = [["solo", "Solo", "by itself"], ["left", "Left", "others right"], ["right", "Right", "others left"], ["predominant", "Predominant", "others softer"], ["missing", "Missing", "only the others"], ["part", "Part", ""]];
/** What the rows are called for a singer who sees only the tracks of one part. The most useful come first. */
const MINE: [TrackKind, string, string][] = [["solo", "Only me", "My part by itself"], ["predominant", "Me louder", "The others softer"], ["left", "Me on the left", "The others on the right"], ["right", "Me on the right", "The others on the left"], ["missing", "All but me", "I sing along with the other three"], ["part", "My part", ""]];
/** Where each voice is in the full mix, and its slider there. The numbers follow vocals/learning_tracks.py. */
const PLACE: Record<string, number> = { T: 1, L: 0, R: -0.3, B: -1 };
const USUAL: Record<string, number> = { T: 79, L: 100, R: 84, B: 89 };
const loudness = (slider: number): number => (slider / 100) ** 2;
const WHY_GRAY = "These sliders are gray because the app has no track for each voice by itself. They need the solo tracks of all four parts.";
const MIX = "mix", KEPT = "barbershop.ownMix";
const time = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** The key that the app writes into the name of a folder with tracks of a transposed song. */
const keyIn = (folder: string): string | null => { const found = [...folder.matchAll(/\(([A-G][#b]? [a-z]+)\)/g)].at(-1); return found ? pretty(found[1]) : null; };
const lastOf = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
/** The name of the song's folder. Earlier tracks are two folders further in. */
const songFolder = ({ folder, earlier }: TrackSet): string => (earlier ? folder.split(/[\\/]/).filter(Boolean).at(-3) ?? "" : lastOf(folder));

const SOUNDS = [".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus"];
/** Whether this is a file that can be a learning track. */
export const isSound = (name: string): boolean => SOUNDS.some((s) => name.toLowerCase().endsWith(s));

export class LearningTab {
  private readonly service: LearningTracks;
  private readonly host: LearningHost;
  private readonly deck = new Deck(() => { this.tick(); this.show(); }, () => this.paint());
  private song: SongRef | null = null;
  private found: Library | null = null;
  /** The set that was just chosen, when the song has several. The service keeps it for the next time. */
  private chosen = "";
  /** The id of the track in the player, or MIX. */
  private current = "";
  private loading = false;
  /** The part that a singer chose in the simple view. */
  private mine: string | null = null;
  /** Which moment of the song is heard when. "lost" when the app cannot find the notes in the track. */
  private timing: { pairs: [number, number][]; course: Course } | "lost" | null = null;
  private fault = "";
  private readonly sliders: Record<string, number> = { ...USUAL };
  /** Goes up with every song that is opened, so that late answers for another one are dropped. */
  private turn = 0;
  private asked = 0;
  private readonly state = h("div", { class: "making", role: "status" });
  private readonly list = h("div", { class: "track-list" });
  private readonly foot = h("div", { class: "track-foot" });
  /** The window for choosing files. It stays the same while the buttons around it are drawn again. */
  private readonly files: HTMLInputElement = h("input", { type: "file", id: "track-files", multiple: true, hidden: true, accept: SOUNDS.join(), onchange: () => { const chosen = [...(this.files.files ?? [])]; this.files.value = ""; void this.bring(chosen); } });
  private readonly chords: HTMLElement;
  private readonly player: HTMLElement;
  private readonly mixer: HTMLElement;
  private readonly body: HTMLElement;
  private readonly web: WebPanel | null;
  private readonly heading = h("strong", {});
  private readonly clock = h("span", { class: "clock" });
  private readonly button = h("button", { class: "strong", id: "track-play", onclick: () => this.toggle() });
  private readonly where = h("input", { type: "range", id: "track-position", min: 0, step: 0.1, "aria-label": "Position in the track", oninput: () => { this.deck.seek(Number(this.where.value)); this.tick(); this.show(); } });
  private readonly lost = h("p", { class: "hint", id: "track-lost", role: "status", hidden: true }, "The app can't follow this track in the music, so nothing lights up while it plays.");
  private readonly board = h("div", { class: "strips" });
  private readonly strips: Record<string, HTMLElement> = {};
  private readonly sides = [h("span", {}), h("span", {})];
  private readonly side = h("input", { type: "range", id: "track-balance", min: -100, max: 100, step: 5, value: 0, "aria-label": "Balance between the left and the right channel", oninput: () => this.lean(Number(this.side.value)), ondblclick: () => this.lean(0) });
  private readonly center = h("button", { class: "small", onclick: () => this.lean(0) }, "Center");
  private readonly leaning = h("div", { class: "lean" }, h("div", { class: "ends" }, this.sides[0], this.center, this.sides[1]), this.side);

  constructor(service: LearningTracks, host: LearningHost) {
    this.service = service;
    this.host = host;
    try { const kept = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Record<string, unknown>; for (const v of VOICES) if (typeof kept[v] === "number") this.sliders[v] = Math.min(100, Math.max(0, kept[v])); } catch { /* The usual levels. */ }
    for (const v of VOICES) this.deck.setLevel(v, loudness(this.sliders[v]));
    [this.player, this.mixer] = [this.drawPlayer(), this.drawMixer()];
    this.chords = h("p", { class: "hint", id: "track-chords" }, "To set how loud each voice is inside a chord, use ", h("button", { class: "link", onclick: () => this.host.balance() }, "Adjust the balance"), " in the Chord tab.");
    this.body = h("div", { class: "tracks" }, this.state, this.player, this.list, this.mixer, this.chords, this.foot);
    this.web = service.web ? new WebPanel(service.web, () => this.song, () => this.look()) : null;
    if (this.web) { this.web.view.hidden = true; this.body.append(this.web.view); }
    addEventListener("focus", () => { if (this.body.isConnected) { void this.look(); void this.web?.back(); } }); // files may have come into the folder
  }

  /** With a part, only its tracks are shown, without the mixer. Null brings everything back. */
  simplify(voice: string | null): void {
    if (voice !== null && this.mine === null) this.lean(0); // the slider for it is hidden
    this.mine = voice;
    this.paint();
  }

  /** Forgets what belonged to the song before. */
  opened(): void {
    this.turn++;
    this.deck.clear();
    [this.song, this.found, this.chosen, this.current, this.loading, this.fault, this.timing] = [null, null, "", "", false, "", null];
    if (this.web) this.web.view.hidden = true;
    this.paint();
    if (this.body.isConnected) void this.look();
  }

  /** The song was transposed. The tracks that fit its key best are shown. */
  moved(): void {
    this.chosen = "";
    if (this.current && this.current !== MIX && !this.tracks().some((t) => t.id === this.current)) { this.deck.clear(); [this.current, this.timing] = ["", null]; }
    this.paint();
  }

  /** New tracks were made. They are shown, and nothing of the ones before stays in the player. */
  renewed(): void {
    this.chosen = "";
    this.deck.clear();
    [this.current, this.timing] = ["", null];
    this.paint();
    void this.look();
  }

  /** The key of a set. Tracks that the app did not make for another key are taken to be in that of the page. */
  private keyOf(set: TrackSet): string { return keyIn(songFolder(set)) ?? this.host.key().original; }

  /** Adds sound files to the tracks of the open song, and shows the folder that they went to. */
  async bring(files: File[]): Promise<void> {
    await this.host.attempt(async () => {
      const song = await this.host.song();
      if (!song) return;
      await this.look();
      const turn = this.turn, before = new Set(this.found?.sets.flatMap((s) => s.tracks.map((t) => t.id)));
      try { for (const f of files) await this.service.add(song, f); } finally { await this.look(); }
      const got = (s?: Library["sets"][number]): boolean => s?.tracks.some((t) => !before.has(t.id)) ?? false, to = this.found?.sets.find(got);
      if (turn !== this.turn || !to || got(this.shown())) return;
      this.chosen = to.id;
      this.paint();
    });
  }

  pause(): void { if (this.deck.playing) { this.deck.pause(); this.paint(); } }

  /** Looks for the tracks of the open song again. */
  async look(): Promise<void> {
    const turn = this.turn, asked = ++this.asked;
    try {
      const song = await this.host.song();
      if (!song || turn !== this.turn) return;
      const found = await this.service.find(song);
      if (turn !== this.turn || asked !== this.asked) return;
      const first = !this.song;
      this.song = song;
      this.take(found);
      if (first && this.web) { this.web.view.hidden = false; this.web.opened(); }
    } catch (error) {
      if (turn === this.turn) { this.fault = (error as Error).message; this.paint(); }
    }
  }

  private take(found: Library): void {
    this.fault = "";
    if (JSON.stringify(found) !== JSON.stringify(this.found)) this.found = found; else if (this.list.childElementCount) return;
    if (this.current !== MIX && !this.tracks().some((t) => t.id === this.current)) { this.deck.clear(); this.current = ""; }
    this.paint();
  }

  private shown(): Library["sets"][number] | undefined { return this.found?.sets.find((s) => s.id === this.chosen) ?? this.found?.sets.find((s) => s.chosen?.includes(this.host.key().shown)) ?? this.found?.sets.find((s) => this.keyOf(s) === this.host.key().shown) ?? this.found?.sets[0]; }
  private tracks(): LearningTrack[] { return this.shown()?.tracks ?? []; }

  private nameOf(t: LearningTrack): string {
    if (t.kind === "mix") return "Full mix";
    const kind = ROWS.find(([k]) => k === t.kind);
    return t.voice && kind ? `${short(t.voice)}${t.kind === "part" ? "" : ` ${kind[1].toLowerCase()}`}` : t.name;
  }

  // ---- Playing

  private toggle(): void {
    if (this.deck.playing) { this.pause(); return; }
    if (!this.current) { const first = this.tracks()[0]; if (first) void this.choose(first.id); return; }
    this.host.quiet();
    this.deck.play();
    this.paint();
  }

  /** Loads a track, or the voices for the own mix, and plays it from the same place in the song. */
  private async choose(id: string): Promise<void> {
    if (id === this.current && this.deck.length) { this.toggle(); return; }
    const turn = this.turn;
    this.host.quiet();
    [this.current, this.loading, this.timing] = [id, true, null];
    this.deck.pause();
    this.paint();
    await this.host.attempt(async () => {
      let loaded = false;
      try { loaded = await this.deck.load(() => (id === MIX ? this.voices() : this.service.sound(id).then((bytes) => [{ id, bytes }]))); }
      catch (error) {
        if (turn !== this.turn || this.current !== id) return;
        [this.current, this.loading] = ["", false];
        this.deck.clear();
        this.paint();
        throw (error as Error).name === "SingProblem" ? error : Object.assign(new Error("This track could not be played. The file may be damaged."), { name: "SingProblem" });
      }
      if (!loaded) return;
      this.loading = false;
      this.deck.play();
      this.paint();
      void this.listen(id);
    });
  }

  /** Finds out which moment of the song is heard when. The track plays meanwhile. */
  private async listen(id: string): Promise<void> {
    const { turn } = this, course = this.host.course();
    if (!course?.notes.length) return;
    // The solo tracks of a song all run alike, so one of them is enough.
    const track = id === MIX ? this.solos()?.[1].id : id;
    let pairs: [number, number][] | null;
    if (track) {
      try { pairs = await this.service.timing(track, course.notes); } catch (error) { console.error(error); pairs = null; }
    } else {
      const first = Math.min(...(this.host.singing() ?? []).map((s) => s.songStart));
      pairs = [[0, first], [1, first + 1]];
    }
    if (turn !== this.turn || this.current !== id) return;
    this.timing = pairs && pairs.length > 1 ? { pairs, course } : "lost";
    this.paint();
    this.show();
  }

  /** Lights the moment of the song that is heard now. */
  private show(): void {
    if (!this.timing || this.timing === "lost" || !this.deck.length) return;
    const { pairs, course } = this.timing, at = this.deck.position, later = pairs.findIndex(([, t]) => t > at), i = later < 0 ? pairs.length - 1 : Math.max(1, later);
    const [[s1, t1], [s2, t2]] = [pairs[i - 1], pairs[i]];
    course.show(Math.max(0, t2 > t1 ? s1 + ((at - t1) * (s2 - s1)) / (t2 - t1) : s1));
  }

  /** The four voices by themselves: the solo tracks, or the singing in the project. */
  private solos(): LearningTrack[] | null {
    const all = VOICES.map((v) => this.tracks().find((t) => t.kind === "solo" && t.voice === v));
    return all.every((t) => t !== undefined) ? all : null;
  }
  private async voices(): Promise<Recording[]> {
    const solos = this.solos();
    if (solos) return Promise.all(solos.map(async (t) => ({ id: t.voice!, bytes: await this.service.sound(t.id), place: PLACE[t.voice!], strength: 0.7 })));
    const singing = this.host.singing() ?? [], first = Math.min(...singing.map((s) => s.songStart));
    // Decoding takes over the bytes it is given, and the project still needs them.
    return singing.map((s) => ({ id: s.voice, bytes: s.bytes.slice().buffer as ArrayBuffer, from: s.songStart - first, place: s.pan }));
  }

  /** Puts the sliders in the order in which the voices are heard, from the left ear to the right. */
  private lineUp(): void {
    const place = { ...PLACE };
    if (!this.solos()) for (const s of this.host.singing() ?? []) place[s.voice] = s.pan;
    const order = [...VOICES].sort((a, b) => place[a] - place[b] || PLACE[a] - PLACE[b]).map((v) => this.strips[v]);
    // Moving a slider that is being dragged would let go of it.
    if (order.some((strip, i) => this.board.children[i] !== strip)) this.board.replaceChildren(...order);
  }

  private lean(to: number): void {
    this.side.value = String(to);
    this.side.setAttribute("aria-valuetext", to ? `${Math.abs(to)}% to the ${to < 0 ? "left" : "right"}` : "Center");
    this.center.disabled = !to;
    this.deck.setBalance(to / 100);
  }

  // ---- What is shown

  private drawPlayer(): HTMLElement {
    this.lean(0);
    return h("div", { class: "deck" }, h("div", { class: "now" }, this.heading, this.clock), h("div", { class: "row play-row" }, this.button, this.where), this.lost,
      this.leaning);
  }

  private drawMixer(): HTMLElement {
    const strip = (v: string): HTMLElement => {
      const said = h("output", { for: `mix-${v}` }), set = (to: number): void => { this.sliders[v] = to; slider.value = String(to); said.textContent = `${to}`; this.deck.setLevel(v, loudness(to)); };
      const slider = h("input", { type: "range", id: `mix-${v}`, min: 0, max: 100, step: 1, "aria-orientation": "vertical", oninput: () => { set(Number(slider.value)); this.keep(); } });
      set(this.sliders[v]);
      slider.addEventListener("usual", () => set(USUAL[v]));
      return h("div", { class: "strip" }, said, slider, h("label", { for: `mix-${v}` }, short(v)));
    };
    const strips = VOICES.map(strip);
    VOICES.forEach((v, i) => { this.strips[v] = strips[i]; });
    return h("section", { class: "own-mix", "aria-labelledby": "own-mix-title" }, h("h3", { id: "own-mix-title" }, "Mix your own"), h("p", { class: "hint", id: "own-mix-hint" }, WHY_GRAY),
      this.board,
      h("div", { class: "row" }, h("button", { class: "plain", id: "own-mix", onclick: () => void this.choose(MIX) }), h("button", { class: "small", onclick: () => { for (const s of strips) s.querySelector("input")!.dispatchEvent(new Event("usual")); this.keep(); } }, "Back to the full mix")));
  }
  private keep(): void { try { localStorage.setItem(KEPT, JSON.stringify(this.sliders)); } catch { /* It lasts for this visit only. */ } }

  private tick(): void {
    const at = this.deck.position;
    this.where.value = String(at);
    this.clock.textContent = this.deck.length ? `${time(at)} / ${time(this.deck.length)}` : "";
  }

  private paint(): void {
    const focus = this.body.contains(document.activeElement) ? document.activeElement!.id : "";
    const now = this.tracks().find((t) => t.id === this.current), own = this.current === MIX, { playing } = this.deck, any = this.tracks().length > 0, mixes = this.solos() !== null || this.host.singing() !== null;
    this.player.hidden = !any && (!mixes || this.mine !== null);
    this.mixer.hidden = this.mine !== null || !any && !mixes;
    this.leaning.hidden = this.mine !== null;
    this.chords.hidden = this.mine !== null;
    this.heading.textContent = this.loading ? `Loading ${own ? "the four voices" : now ? this.nameOf(now) : ""}` : own ? "Your own mix" : now ? this.nameOf(now) : any ? "Choose a track" : "Your own mix";
    this.button.replaceChildren(icon(playing ? "pause" : "play"));
    this.button.setAttribute("aria-label", playing ? "Pause the track" : "Play the track");
    this.button.disabled = this.loading || !this.current && !any;
    this.where.max = String(this.deck.length || 1);
    this.where.disabled = !this.deck.length || this.loading;
    const mine = now?.voice ? short(now.voice) : "";
    [this.sides[0].textContent, this.sides[1].textContent] = now?.kind === "left" ? [`Left: ${mine}`, "Right: others"] : now?.kind === "right" ? ["Left: others", `Right: ${mine}`] : ["Left", "Right"];
    this.lost.hidden = this.timing !== "lost";
    this.tick();
    this.lineUp();
    const mix = this.mixer.querySelector<HTMLButtonElement>("#own-mix")!;
    mix.replaceChildren(icon(own && playing ? "pause" : "play"), own && playing ? "Pause my mix" : "Play my mix");
    mix.setAttribute("aria-pressed", String(own));
    mix.disabled = !mixes || own && this.loading;
    const { shown, sung } = this.host.key(), hint = this.mixer.querySelector<HTMLElement>("#own-mix-hint")!, elsewhere = mixes && !this.solos() && sung !== shown;
    hint.hidden = mixes && !elsewhere;
    hint.textContent = elsewhere ? `This singing is in ${sung}. The music is in ${shown} now.` : WHY_GRAY;
    for (const strip of Object.values(this.strips)) strip.querySelector("input")!.disabled = !mixes;
    this.list.replaceChildren(...this.choices());
    this.foot.replaceChildren(...this.extras());
    this.progress();
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }

  private pick(t: LearningTrack, kind = "cell", ...words: (Node | string | false)[]): HTMLElement {
    const on = t.id === this.current, name = this.nameOf(t);
    return h("button", { class: kind, id: `track-${t.id}`, "aria-pressed": String(on), "aria-label": kind === "cell" ? name : undefined, title: t.name, onclick: () => void this.choose(t.id) }, icon(on && this.deck.playing ? "pause" : "play"), kind !== "cell" && h("span", {}, ...(words.length ? words : [name])));
  }

  /** The tracks as a table: a column for each singer and a row for each kind. */
  private choices(): Node[] {
    const { found } = this;
    if (this.fault) return [h("p", { class: "doubt" }, this.fault)];
    if (!found) return [h("p", { class: "hint", role: "status" }, "Looking for the tracks of this song.")];
    const out: Node[] = found.maybe.slice(0, 3).map((s) => this.question(s)), all = this.tracks(), left = new Set(all);
    if (found.sets.length > 1) {
      const pick = h("select", { id: "track-set", onchange: () => void this.pickSet(pick.value) }, ...found.sets.map((s) => h("option", { value: s.id, selected: s === this.shown() }, `${s.earlier ? `Earlier, ${lastOf(s.folder).replace("Made", "made").replace(/(\d)\.(\d)/, "$1:$2")}` : lastOf(s.folder)} (${s.count})`)));
      pick.title = pick.selectedOptions[0]?.textContent ?? "";
      out.push(h("label", { class: "field", for: "track-set" }, "Folder", pick));
    }
    const set = this.shown(), { shown, original } = this.host.key();
    if (set && this.keyOf(set) !== shown) out.push(h("p", { class: "doubt", id: "track-key" }, `${keyIn(songFolder(set)) ? `These tracks are in ${this.keyOf(set)}` : `As far as the app knows, these tracks are in the original key, ${original}`}. The music is in ${shown} now.${this.host.making().possible ? " To practice in that key, have the song sung again and make new tracks. These will stay." : ""}`));
    if (!all.length) { if (this.host.making().count === null) out.push(this.none()); return out; }
    const take = (kind: TrackKind, voice?: string): LearningTrack | undefined => { const t = all.find((x) => left.has(x) && x.kind === kind && x.voice === voice); if (t) left.delete(t); return t; };
    const mix = take("mix"), rows = ROWS.map((row) => [row, VOICES.map((v) => take(row[0], v))] as const).filter(([, cells]) => cells.some(Boolean));
    if (mix) out.push(this.pick(mix, "whole"));
    const own = this.mine === null ? [] : MINE.flatMap(([kind, name, about]) => { const t = rows.find(([row]) => row[0] === kind)?.[1][VOICES.indexOf(this.mine!)]; return t ? [this.pick(t, "whole", h("strong", {}, name), about && h("small", {}, about))] : []; });
    if (this.mine !== null) out.push(own.length ? h("div", { class: "own-tracks" }, ...own) : h("p", { class: "hint" }, "None of these tracks is for your part alone."));
    else if (rows.length) out.push(h("table", { class: "grid" }, h("caption", { class: "visually-hidden" }, "Tracks for each part"), h("thead", {}, h("tr", {}, h("td", {}), ...VOICES.map((v) => h("th", { scope: "col" }, short(v))))),
      h("tbody", {}, ...rows.map(([[, name, about], cells]) => h("tr", {}, h("th", { scope: "row" }, name, about && h("small", {}, about)), ...cells.map((t) => h("td", {}, t ? this.pick(t) : "")))))));
    if (left.size) out.push(h("h3", {}, "Other tracks"), h("div", { class: "loose" }, ...[...left].map((t) => h("div", {}, this.pick({ ...t, kind: "other" }, "whole")))));
    return out;
  }

  private none(): HTMLElement {
    const { possible, missing } = this.host.making();
    return h("div", { class: "nothing" }, h("p", {}, "There are no learning tracks of this song yet."),
      possible && h("button", { class: "strong", onclick: () => this.host.make() }, "Make learning tracks"),
      h("h3", {}, "Do you have some already?"),
      h("p", {}, "Add the sound files, or drop them on this window. If you keep your tracks in one folder, also in the cloud, the app can look there."),
      h("div", { class: "row" }, ...this.adders(!possible)),
      !possible && missing && h("details", { id: "why-synthesizer", open: this.list.querySelector<HTMLDetailsElement>("#why-synthesizer")?.open ?? false }, h("summary", {}, "Can the app make them?"),
        h("p", {}, "Yes, together with Synthesizer V Studio 2 Pro. That is a singing program for your computer, sold separately by ", h("a", { href: SYNTHESIZER, target: "_blank", rel: "noopener" }, "Dreamtonics"), ". With it, the app has all four parts of this song sung with their words, and makes a full set of learning tracks, such as your part alone or everyone but you."),
        h("p", {}, "You don't need it for anything else. Without it, you can still hear any part with the buttons beside Hear at the bottom.")));
  }

  /** The two ways to bring in tracks that were made elsewhere. */
  private adders(first = false): Node[] {
    return [h("button", { class: first ? "strong" : "small", id: "track-add", onclick: () => this.files.click() }, "Add tracks"), this.files,
      h("button", { class: "small", id: "track-elsewhere", onclick: () => void this.elsewhere() }, "Look in another folder")];
  }

  private question(s: TrackSet): HTMLElement {
    const say = (yes: boolean) => () => void this.say(s.id, yes);
    return h("div", { class: "doubt" }, h("p", {}, h("strong", {}, "Are these for this song?")), h("p", {}, `“${s.title}”, ${s.count} ${s.count === 1 ? "track" : "tracks"} in ${s.folder}`),
      h("div", { class: "row" }, h("button", { class: "small", onclick: say(true) }, "Yes, they are"), h("button", { class: "small", onclick: say(false) }, "No")));
  }

  private async pickSet(set: string): Promise<void> {
    const turn = this.turn, { song } = this, key = this.host.key().shown;
    this.chosen = set;
    this.deck.clear();
    this.current = "";
    this.paint();
    if (song) await this.host.attempt(async () => { const found = await this.service.choose(song, set, key); if (turn === this.turn && this.chosen === set) { this.asked++; this.take(found); } });
  }

  private async say(set: string, yes: boolean): Promise<void> {
    const turn = this.turn, { song } = this;
    if (song) await this.host.attempt(async () => { const found = await this.service.belongs(song, set, yes); if (turn === this.turn) { this.asked++; this.take(found); } });
  }

  private extras(): Node[] {
    const { found, song } = this, set = this.shown();
    if (!found || !song) return [];
    const open = this.foot.querySelector("details")?.open ?? false, making = this.host.making();
    const other = h("select", { id: "track-others" }, ...found.others.map((s) => h("option", { value: s.id }, `${s.title} (${s.count})`)));
    const out = [
      // Without any tracks, the buttons for adding them stand at the top.
      (set || making.count !== null || this.fault) && h("div", { class: "row" }, set && h("button", { class: "small", onclick: () => void this.host.attempt(() => this.service.openFolder(set.id)) }, "Open their folder"), ...this.adders(),
        set && this.mine === null && making.possible && making.count === null && h("button", { class: "small", onclick: () => this.host.make() }, "Make them again")),
      h("details", { open }, h("summary", {}, "Not the right tracks?"),
        set && h("p", {}, h("button", { class: "small", onclick: () => void this.say(set.id, false) }, "These are not for this song")),
        found.others.length > 0 && h("div", { class: "row" }, h("label", { class: "field", for: "track-others" }, "Other tracks", other), h("button", { class: "small", onclick: () => void this.say(other.value, true) }, "Use for this song")),
        h("p", { class: "hint" }, `The app looks in ${[found.folder, ...found.also.map((a) => a.path)].join(" and ")}. You can change that under Settings${this.mine === null ? "" : " in the full view"}.`),
        !found.complete && h("p", { class: "doubt" }, "These folders hold too many files to look at all of them. Choose a folder that holds only learning tracks.")),
    ];
    return out.filter((x) => x instanceof Node);
  }

  /** Adds a folder to look in, such as one in the cloud, without the way through Settings. */
  private async elsewhere(): Promise<void> {
    const { song, found } = this, path = song && found && await this.browse("Look in another folder");
    if (path) await this.host.attempt(async () => { const now = await this.service.settle(song, { also: [...found.also.map((a) => a.path), path] }); if (song === this.song) this.take(now); });
  }

  /** Kept apart, because it changes while a person may be moving a slider. */
  private progress(): void {
    const { count } = this.host.making();
    this.state.hidden = count === null;
    this.state.replaceChildren(...(count === null ? [] : [h("p", {}, `Making the 17 tracks. ${count} are finished.`), h("progress", { max: 17, value: count, "aria-label": "Finished learning tracks" })]));
  }

  view(): Node[] {
    if (!this.found && !this.list.childElementCount) this.paint(); else this.progress();
    return [this.body];
  }

  // ---- The setting for the folders

  settings(): HTMLElement {
    const box = h("fieldset", { class: "who", id: "track-folders" }), wrong = h("p", { class: "doubt", role: "status", hidden: true });
    let now: Library | null = null;
    const change = async (wanted: { folder?: string; also?: string[] }): Promise<void> => {
      const song = this.song ?? { title: "", song: "" };
      wrong.hidden = true;
      try { now = await this.service.settle(song, wanted); draw(); if (this.song) this.take(now); } catch (error) { [wrong.textContent, wrong.hidden] = [(error as Error).message, false]; }
    };
    const choose = (title: string, from: string | undefined, then: (path: string) => void): HTMLElement => h("button", { class: "small", type: "button", onclick: () => void this.browse(title, from).then((path) => { if (path) then(path); }) }, title);
    const draw = (): void => {
      if (!now) return;
      const { folder, also } = now, paths = also.map((a) => a.path);
      box.replaceChildren(h("legend", {}, "Learning tracks"), h("div", {}, h("p", {}, "New tracks go into this folder:"), h("div", { class: "path" }, h("code", { id: "track-folder" }, folder), choose("Change", folder, (path) => void change({ folder: path })))),
        h("div", {}, h("p", {}, also.length ? "The app also looks for tracks here:" : "The app can also look for tracks in other folders."),
          ...also.map((a) => h("div", { class: "path" }, h("code", {}, a.path), !a.found && h("small", {}, "not there now"), h("button", { class: "small", type: "button", "aria-label": `Do not look in ${a.path}`, onclick: () => void change({ also: paths.filter((p) => p !== a.path) }) }, "Remove"))),
          choose("Add a folder", undefined, (path) => void change({ also: [...paths, path] }))),
        h("small", { class: "hint" }, "Changing this never moves or deletes a track. The app goes on looking in the old folder while it holds tracks."), wrong);
    };
    box.append(h("legend", {}, "Learning tracks"));
    void this.service.find(this.song ?? { title: "", song: "" }).then((found) => { now = found; draw(); }, (error: Error) => box.append(h("p", { class: "doubt" }, error.message)));
    return box;
  }

  /** Lets the person choose a folder on this computer. Gives null when they decide against it. */
  private browse(title: string, from?: string): Promise<string | null> {
    return new Promise((resolve) => {
      const path = h("input", { type: "text", id: "folder-path", autocomplete: "off", spellcheck: "false", onkeydown: ((e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void go(path.value); } }) as EventListener });
      const places = h("div", { class: "row" }), clouds = h("div", { class: "row", id: "clouds", hidden: true }), inside = h("div", { class: "folders" }), wrong = h("p", { class: "doubt", role: "status", hidden: true });
      const go = async (to?: string): Promise<void> => {
        try {
          const f = await this.service.folders(to);
          wrong.hidden = true;
          path.value = f.path;
          const one = (name: string, at: string, up = false): HTMLElement => h("button", { type: "button", class: up ? "up" : undefined, onclick: () => void go(at) }, name);
          places.replaceChildren(...f.places.map((p) => h("button", { class: "small", type: "button", onclick: () => void go(p.path) }, p.name)));
          clouds.hidden = !f.clouds?.length;
          clouds.replaceChildren("In the cloud:", ...(f.clouds ?? []).map((p) => h("button", { class: "small", type: "button", title: p.path, onclick: () => void go(p.path) }, p.name)));
          inside.replaceChildren(...(f.parent ? [one("Up one folder", f.parent, true)] : []), ...f.folders.map((x) => one(x.name, x.path)));
          inside.scrollTop = 0;
        } catch (error) { [wrong.textContent, wrong.hidden] = [(error as Error).message, false]; }
      };
      const dialog = h("dialog", { class: "ask browse", "aria-labelledby": "browse-title", onclose: () => { dialog.remove(); resolve(dialog.returnValue === "use" ? path.value.trim() || null : null); } }, h("h2", { id: "browse-title" }, title === "Change" ? "Folder for learning tracks" : title),
        places, clouds, inside, wrong, h("label", { class: "field", for: "folder-path" }, "This folder", path, h("small", { class: "hint" }, "You can also type a path here, or add the name of a new folder at the end.")),
        h("form", { method: "dialog" }, h("div", { class: "row end" }, h("button", { class: "plain" }, "Cancel"), h("button", { class: "strong", value: "use" }, "Use this folder"))));
      this.host.root.append(dialog);
      dialog.showModal();
      void go(from).then(() => { if (!path.value) void go(); });
    });
  }
}
