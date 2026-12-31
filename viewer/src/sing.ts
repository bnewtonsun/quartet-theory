/** The optional steps for singing a song with Synthesizer V: the choice to use it, and the panel that leads through them. */
import { after, cancel } from "./clock.ts";
import { h } from "./dom.ts";

export interface Handoff {
  id: string; title: string; scoreSha256: string; state: "waiting" | "mixing" | "done" | "failed"; received: boolean;
  voices: string[]; found: string[]; revision: number; remarks: string[]; problem?: { message: string };
  /** While the plugin sings, or after it failed. */
  singing?: { state: "singing"; shares: Record<string, number> } | { state: "failed"; problem: string };
}
/** The learning tracks of one song. `count` says how many are finished. */
export interface Learning { state: "making" | "done" | "failed"; folder: string; count: number; problem?: string }
export interface SingAbout {
  synthesizer: { found: boolean; version?: string; problem?: { code: string; message: string }; script: "missing" | "installed" | "ready"; scriptsFolder?: string; plugin?: boolean };
  folders: { exports: string; learning: string; starter: string }; hasStarter: boolean; handoff?: Handoff;
  /** The voices that the app can put into a project by itself, and the one chosen for each singer. */
  voices: { known: string[]; chosen: Record<string, string>; installed: number; others: string[] };
  /** Of the song that was asked about. */
  learning?: Learning;
}
/** An error named "SingProblem" has a message for the person. One with `gone` means that the handoff no longer exists. */
export interface SingSongs {
  /** With what it knows about a song of this title. Null when no such service runs beside the app. The viewer then does not mention singing. Fails with a "SingProblem" when it should run but could not start. */
  about(song?: { title: string; id: string }): Promise<SingAbout | null>;
  setUp(): Promise<SingAbout>;
  send(project: Blob, options: { title: string }): Promise<Handoff>;
  /** Starts making the learning tracks from the singing in the project. */
  learn(project: Blob, options: { title: string; artist: string; collection: string; key: string }): Promise<Learning>;
  /** Chooses the voice of some singers, by its name. */
  chooseVoices(wanted: Record<string, string>): Promise<SingAbout>;
  /** Learns the voices from a saved Synthesizer V project. */
  addVoices(project: File): Promise<SingAbout>;
  /** Lets the plugin sing the song, or ends that. */
  sing(id: string): Promise<Handoff>;
  stop(id: string): Promise<Handoff>;
  ask(id: string): Promise<Handoff>;
  addRecording(id: string, file: File): Promise<void>;
  /** The files for vocals/tracks/ in a project. */
  tracks(id: string): Promise<Record<string, Uint8Array>>;
  open(what: "exports" | "learning" | "scripts" | "starter" | "song", song?: { title: string; id: string }): Promise<void>;
}

/** `id` stays the same when notes are corrected, and `scoreSha256` does not. `state` also changes with all else that the singing follows, such as the balance of a chord. It leaves out the speed, which is `bpm`. */
export interface Song { title: string; /** The key that the music is shown in. */ key: string; id: string; bpm: number; doubtful: number; scoreSha256: string; state: string }
export interface Host {
  root: HTMLElement;
  song(): Promise<Song | null>;
  nameOf(voice: string): string;
  /** The singers of the open song. */
  singers(): string[];
  /** The open song as a project file, to be sung at this speed. */
  pack(bpm: number): Promise<Blob>;
  /** Whether the open project already holds exactly these tracks. */
  has(files: Record<string, Uint8Array>): boolean;
  add(files: Record<string, Uint8Array>): Promise<void>;
  /** Whether the open project has singing in it, and the project with it as a file. */
  hasSinging(): boolean;
  /** The keys of the singing and of the music, when the song was transposed since it was sung. */
  otherKey(): { sung: string; shown: string } | null;
  packSung(): Promise<Blob>;
  /** Measures where the notes of a singer don't add up to the length of the measure, with a way to go there and, where that is possible, to ask Claude. */
  wrongLengths(): { number: string; singers: string[]; show: () => void; ask?: () => void }[];
  /** The key note that the learning tracks begin with, on a pitch pipe. Null when there is no recording. */
  keyNote(): string | null;
  /** A message at the top, with a button. */
  announce(words: string, button: string, act: () => void): void;
  /** Show the panel with the steps. */
  show(): void;
  /** The learning tracks were made. */
  tracksMade(): void;
  /** Show them in their tab. */
  showTracks(): void;
  /** Settings that belong to other parts of the app. */
  moreSettings(): HTMLElement | null;
  /** The panel, the tabs or the switch have to be drawn again. */
  changed(): void;
  attempt(work: () => Promise<void>): Promise<void>;
}

/** What was kept under this name, or null when nothing ever was. */
const kept = (name: string): string | null => { try { return localStorage.getItem(`barbershop.${name}`); } catch { return null; } };
const read = (name: string): string => kept(name) ?? "";
const write = (name: string, value: string): void => { try { localStorage.setItem(`barbershop.${name}`, value); } catch { /* It lasts for this visit only. */ } };
const PAUSE = 1500, TRACKS = 17;
const problem = (words: string): Error => Object.assign(new Error(words), { name: "SingProblem" });
const present = (nodes: (HTMLElement | false | undefined)[]): Node[] => nodes.filter((x) => x instanceof HTMLElement);

export class Singer {
  private readonly service: SingSongs;
  private readonly host: Host;
  private about: SingAbout | null = null;
  /** Why the steps are missing although they belong to this copy of the app. */
  fault = "";
  /** What the person chose: "off", or "anyway" to see the steps although the synthesizer was not found. */
  private wish = read("singing");
  private mine: Handoff | null = null;
  /** The revision that is in the project, and one that waits for the person to ask for it. */
  private added = 0;
  private offered = false;
  private stale = false;
  private lost = false;
  /** The person wants the steps with the script, although the app could write the project. */
  private byScript = read("singByScript") === "yes";
  /** Who sings: the plugin by itself, or the program, where the person exports. Without a choice, the plugin. Up to 0.20 it was the program, and choosing that was kept as an empty text. */
  private byPlugin = kept("singWith") === null || read("singWith") === "plugin";
  private busy = "";
  /** The beats a minute that the person typed for the plugin, or that the song was last sent with. */
  private pace: number | null = null;
  /** What the song was like when it was last sent: the id of the handoff and the song's `state`. Kept, because the song stays sent when the app is closed. */
  private sentAs = read("sentAs");
  private made: Learning | null = null;
  /** Newer singing came in after the learning tracks were made. */
  private older = false;
  private dialog: HTMLDialogElement | null = null;
  private song: Song | null = null;
  /** Goes up with every song that is opened or sent, so that late answers for another one are dropped. */
  private turn = 0;
  private timer = 0;
  private watching = 0;

  constructor(service: SingSongs, host: Host) {
    this.service = service;
    this.host = host;
    void this.service.about().then((a) => { this.about = a; if (a) host.changed(); }, (e: Error) => { if (e.name === "SingProblem") { this.fault = e.message; host.changed(); } });
  }

  get available(): boolean { return this.about !== null; }
  get shown(): boolean { return this.about !== null && (this.about.synthesizer.problem ? this.wish === "anyway" : this.wish !== "off"); }
  /** One or two sentences about the synthesizer for the person. Empty while the app is looking, or when it cannot sing at all. */
  get status(): string {
    if (this.fault || !this.about) return this.fault;
    const { version, problem } = this.about.synthesizer;
    if (problem) return `${problem.message} ${this.shown ? "You chose to show its features anyway." : "Its features are hidden. Everything else works."}`;
    return `Synthesizer V Studio 2 Pro${version ? ` ${version}` : ""} was found. ${this.shown ? "Its features are on." : "You switched its features off."}`;
  }

  async use(on: boolean): Promise<void> {
    this.wish = on ? this.about?.synthesizer.problem ? "anyway" : "on" : "off";
    write("singing", this.wish);
    await this.opened();
  }

  choice(): HTMLElement {
    const box = h("input", { type: "checkbox", checked: this.shown, onchange: () => { void this.use(box.checked); about.textContent = this.status; } });
    const about = h("small", { role: "status" }, this.status), missing = this.about?.synthesizer.problem;
    return h("label", { class: "choice" }, box, h("span", {}, h("strong", {}, missing ? "Show the Synthesizer V features anyway" : "Synthesizer V features"),
      h("small", {}, "A Sing tab that sends songs to Synthesizer V, brings the sung tracks back and turns them into 17 learning tracks."), about));
  }

  /** The setting for who sings. */
  private who(): HTMLElement {
    const one = (plugin: boolean, title: string, about: string): HTMLElement => {
      const pick = h("input", { type: "radio", name: "sing-with", value: plugin ? "plugin" : "program", checked: this.byPlugin === plugin, onchange: () => { this.byPlugin = plugin; write("singWith", plugin ? "plugin" : "program"); this.host.changed(); } });
      return h("label", { class: "choice" }, pick, h("span", {}, h("strong", {}, title), h("small", {}, about)));
    };
    return h("fieldset", { class: "who" }, h("legend", {}, "How songs are sung"),
      one(true, "By the Synthesizer V plugin", "The app does it all by itself, without opening the program."),
      one(false, "In the Synthesizer V program", "You open each song there, can make your own changes to the tracks, and export them."));
  }

  settings(): Node[] {
    return [this.choice(), this.about?.synthesizer.plugin && this.shown && this.who(), this.host.moreSettings()].filter((x) => x instanceof Node);
  }

  // ---- The learning tracks

  /** Whether the open song can have learning tracks here: it has singing in it, or can get some. */
  /** The synthesizer is not on this computer, and the person doesn't have its features shown anyway. */
  get lacks(): boolean { return !!this.about?.synthesizer.problem && !this.shown; }
  get teaches(): boolean { return this.about !== null && (this.shown || this.host.hasSinging()); }

  /** How many tracks are finished while they are being made, and otherwise null. */
  get making(): number | null { return this.made?.state === "making" ? this.made.count : null; }

  private learning(): HTMLElement[] {
    const { made } = this, say = (words: string, kind = ""): HTMLElement => h("p", { class: kind, role: "status" }, words);
    const make = (words: string, kind: string): HTMLElement => h("button", { class: kind, type: "button", onclick: () => void this.host.attempt(() => this.learn()) }, words);
    const note = this.host.hasSinging() ? this.host.keyNote() : null, pipe = note ? [h("p", { class: "hint" }, `${made?.state === "done" ? "Made again, each" : "Each"} track begins with the key note, ${note}, on a pitch pipe. If that is not the right note, choose the key in the First pitch tab first.`)] : [];
    if (made?.state === "making") return [say(`Making the ${TRACKS} tracks. ${made.count} are finished.`), h("progress", { max: TRACKS, value: made.count, "aria-label": "Finished learning tracks" })];
    if (made?.state === "done") return [say(this.older ? "The singing is newer than these tracks. Make them again to hear it in them." : `All ${made.count} are ready in this folder:`, this.older ? "doubt" : ""), this.path(made.folder), ...pipe,
      ...(this.host.hasSinging() ? [h("p", { class: "hint", id: "tracks-kept" }, "Making them again keeps these. They move to the folder “Earlier” inside this one, and you can still play them in the Tracks tab. Other tracks in the folder stay where they are.")] : []), h("div", { class: "row" },
      h("button", { class: "strong", type: "button", onclick: () => { this.dialog?.close(); this.host.showTracks(); } }, "Listen to them"), h("button", { class: "plain", type: "button", onclick: () => this.openLearning() }, "Open their folder"), this.host.hasSinging() ? make("Make them again", this.older ? "strong" : "plain") : "")];
    if (!this.host.hasSinging()) return [say(this.about?.synthesizer.plugin && this.byPlugin ? "They are made from the singing, so let the plugin sing the song first." : "They are made from the singing. Export the four voices from Synthesizer V first.")];
    const other = this.host.otherKey();
    if (other) return [say(`The singing in this song is in ${other.sung}, and the music is in ${other.shown} now. ${this.shown ? `Sing the song again to make tracks in ${other.shown}, or` : "To make tracks from it,"} go back to ${other.sung} first.`, "doubt")];
    return [...pipe, ...(made ? [say(made.problem ?? "They could not be made.", "doubt")] : []), make(made ? "Try again" : `Make the ${TRACKS} learning tracks`, "strong")];
  }

  /** The step in a window of its own, for the Tracks tab. */
  openTracks(): void {
    const field = (id: string, words: string, about: string): HTMLElement => {
      const input = h("input", { type: "text", id, value: read(id), autocomplete: "off", onchange: () => write(id, input.value.trim()) });
      return h("label", { class: "field", for: id }, words, input, h("small", { class: "hint" }, about));
    };
    const singing = this.host.hasSinging();
    const dialog = this.dialog = h("dialog", { class: "ask", "aria-labelledby": "learning-title", onclose: () => { dialog.remove(); if (this.dialog === dialog) this.dialog = null; } }, h("h2", { id: "learning-title" }, "Learning tracks"),
      h("p", {}, "MP3 files to practice with: the full mix, and four for each part. In those the part is alone, missing, louder than the others, or on the left with the others on the right."),
      singing && field("artist", "Artist", "Goes into the tags of the files."), singing && field("collection", "Name for the albums", "Such as the name of your chorus. The albums are then called \"Bari Solo - My Chorus\"."),
      h("div", { class: "learning" }, ...this.learning()),
      h("form", { method: "dialog" }, h("div", { class: "row end" }, !singing && this.shown && h("button", { class: "strong", onclick: () => this.host.show() }, "Go to the Sing tab"), h("button", { class: "plain" }, "Close"))));
    this.host.root.append(dialog);
    dialog.showModal();
  }

  private openLearning(): void { void this.host.attempt(() => this.service.open("learning", this.song ?? undefined)); }

  private async learn(): Promise<void> {
    const turn = this.turn, project = await this.host.packSung();
    this.song = await this.host.song();
    const title = this.song?.title ?? "Song";
    let made: Learning;
    try { made = await this.service.learn(project, { title, artist: read("artist"), collection: read("collection"), key: this.song?.key ?? "" }); }
    catch (error) {  // the message at the top would be behind the window
      if ((error as Error).name !== "SingProblem" || !this.dialog) throw error;
      made = { state: "failed", folder: "", count: 0, problem: (error as Error).message };
    }
    if (turn !== this.turn) return;
    [this.made, this.older] = [made, false];
    this.drawTracks();
    if (made.state === "making") this.follow();
  }

  private drawTracks(): void {
    this.dialog?.querySelector(".learning")?.replaceChildren(...this.learning());
    this.host.changed();
  }

  private follow(): void {
    const song = this.song;
    cancel(this.watching);
    this.watching = after(700, async () => {
      const about = await this.service.about(song ?? undefined).catch(() => null);
      if (song !== this.song && song?.id !== this.song?.id) return;
      const now = about ? about.learning ?? null : this.made, news = JSON.stringify(now) !== JSON.stringify(this.made);
      this.made = now;
      this.moved();
      if (news) this.drawTracks();
      if (now?.state === "making") { this.follow(); return; }
      if (now?.state === "done") this.host.tracksMade();
      if (!this.dialog) this.host.announce(now?.state === "done" ? "The learning tracks of this song are ready." : now?.problem ?? "The learning tracks could not be made.", now?.state === "done" ? "Listen to them" : "Show", () => (now?.state === "done" ? this.host.showTracks() : this.openTracks()));
    });
  }

  /** A song was opened, or the switch was turned. Finds out whether this song is already with Synthesizer V. */
  async opened(): Promise<void> {
    const mine = ++this.turn;
    cancel(this.timer);
    [this.mine, this.added, this.offered, this.stale, this.lost, this.busy] = [null, 0, false, false, false, ""];
    [this.song, this.made, this.older] = [null, null, false];
    this.pace = null;
    cancel(this.watching);
    this.dialog?.close();
    this.host.changed();
    if (!this.about) return;
    const song = await this.host.song(), about = await this.service.about(song ?? undefined).catch(() => null);
    if (mine !== this.turn) return;
    if (about) this.about = about;
    [this.song, this.made] = [song, about?.learning ?? null];
    if (this.made?.state === "making") this.follow();
    if (!this.shown) { this.host.changed(); return; }
    const last = about?.handoff;
    if (song && last && last.scoreSha256 === song.scoreSha256) {
      this.mine = last;
      this.stale = this.differs(song);
      if (last.revision) {
        const files = await this.service.tracks(last.id).catch(() => null);
        if (mine !== this.turn) return;
        this.added = last.revision;
        this.offered = files !== null && !this.host.has(files);
      }
      this.later(mine);
    }
    this.host.changed();
  }

  /** Whether the song is not as it was sent. What an older app sent is only known by its notes. */
  private differs(song: Song): boolean {
    if (!this.mine) return false;
    const [id, state] = this.sentAs.split(" ");
    return id === this.mine.id ? state !== song.state : song.scoreSha256 !== this.mine.scoreSha256;
  }
  private wasSent(sent: Handoff, song: Song): void { write("sentAs", this.sentAs = `${sent.id} ${song.state}`); }

  /** The beats a minute to sing at: what the person typed here, unless the speed of the song was changed since. */
  private paceOf(song: Song): number { return song.bpm === this.song?.bpm ? this.pace ?? song.bpm : song.bpm; }

  /** Notes, the balance or something else that is sung was changed, so what was sent may be out of date. */
  async corrected(): Promise<void> {
    if (!this.about) return;
    const mine = this.turn, before = this.song?.title, song = await this.host.song();
    if (mine !== this.turn) return;
    if (song && this.pace !== null) this.pace = this.paceOf(song);
    if (before !== undefined && song && song.title !== before && this.made?.state !== "making") {
      // A transposed song has learning tracks of its own.
      this.song = song;
      const about = await this.service.about(song).catch(() => null);
      if (mine !== this.turn || this.song !== song) return;
      [this.made, this.older] = [about?.learning ?? null, false];
      if (this.made?.state === "making") this.follow();
      this.host.changed();
    }
    if (!this.shown) return;
    this.song = song;
    this.stale = song !== null && this.differs(song);
    this.host.changed();
  }

  private later(turn: number): void {
    cancel(this.timer);
    this.timer = after(PAUSE, () => void this.poll(turn));
  }

  private async poll(turn: number): Promise<void> {
    if (turn !== this.turn || !this.mine || !this.shown) return;
    const before = JSON.stringify([this.mine, this.about?.synthesizer, this.about?.hasStarter, this.about?.voices]);
    try {
      const [now, about] = await Promise.all([this.service.ask(this.mine.id), this.service.about()]);
      if (turn !== this.turn) return;
      this.mine = now;
      if (about) this.about = about;
    } catch (error) {
      if (turn !== this.turn) return;
      if ((error as { gone?: boolean }).gone) { this.lost = true; this.mine = null; this.host.changed(); return; }
    }
    if (this.mine.revision > this.added && this.mine.state !== "mixing") {
      this.added = this.mine.revision;
      await this.host.attempt(() => this.bring(turn));
      if (turn !== this.turn) return;
    }
    if (before !== JSON.stringify([this.mine, this.about?.synthesizer, this.about?.hasStarter, this.about?.voices])) this.host.changed();
    this.moved();
    this.later(turn);
  }

  private async bring(turn: number): Promise<void> {
    const files = await this.service.tracks(this.mine!.id);
    if (turn !== this.turn) return;
    this.offered = false;
    await this.host.add(files);
    this.older = this.made?.state === "done";
  }

  private async send(bpm: number): Promise<void> {
    if (this.busy) return;
    const turn = ++this.turn;
    cancel(this.timer);
    this.busy = "Preparing the song.";
    this.host.changed();
    await this.host.attempt(async () => {
      const song = await this.host.song(), project = await this.host.pack(bpm), title = song?.title ?? "Song";
      const sent = await this.service.send(project, { title });
      if (turn !== this.turn) return;
      if (song) { this.wasSent(sent, song); this.song = { ...song, bpm }; }
      this.pace = bpm;
      [this.mine, this.added, this.offered, this.stale, this.lost] = [sent, 0, false, false, false];
      this.about = (await this.service.about().catch(() => null)) ?? this.about;
    });
    if (turn !== this.turn) return;
    this.busy = "";
    this.host.changed();
    this.later(turn);
  }

  // ---- Singing and learning tracks from start to end, for an assistant

  /** Called whenever something may have moved on. */
  private readonly watchers = new Set<() => void>();
  private moved(): void { for (const w of this.watchers) w(); }
  /** Waits until `done` gives something, and looks again after all news. */
  private until<T>(done: () => T | null): Promise<T> {
    return new Promise((resolve, reject) => {
      const look = (): void => { try { const got = done(); if (got !== null) { stop(); resolve(got); } } catch (e) { stop(); reject(e as Error); } };
      const stop = (): void => { this.watchers.delete(look); cancel(timer); };
      const again = (): void => { look(); if (this.watchers.has(look)) timer = after(1000, again); };
      let timer = after(1000, again);
      this.watchers.add(look);
      look();
    });
  }

  /** How far the singing or the learning tracks are, in words. */
  get progress(): string {
    const s = this.mine;
    if (this.made?.state === "making") return `${this.made.count} of ${TRACKS} learning tracks are finished`;
    if (s?.singing?.state === "singing") return `${s.voices.map((v) => `${this.host.nameOf(v)} ${s.singing!.state === "singing" ? s.singing!.shares[v] ?? 0 : 0}%`).join(", ")}`;
    return s?.state === "mixing" ? "the four parts are sung and are being mixed" : "getting ready";
  }

  /** Sends the song as it is now, in place of what was sent before. */
  private async sendAgain(song: Song): Promise<void> {
    const turn = ++this.turn;
    cancel(this.timer);
    const project = await this.host.pack(song.bpm), sent = await this.service.send(project, { title: song.title });
    if (turn !== this.turn) throw problem("Another song was opened, so this one was not sung.");
    this.wasSent(sent, song);
    [this.song, this.mine, this.added, this.offered, this.stale, this.lost] = [song, sent, 0, false, false, false];
    this.pace = song.bpm;
    void this.corrected(); // it may have been changed while it was sent
  }

  /** The button that lets the plugin sing. The song is always sent as it is now, because every way to change what is sung would have to be known here otherwise. */
  private async singNow(): Promise<void> {
    if (this.busy) return;
    const before = this.turn;
    this.busy = "Preparing the song.";
    this.host.changed();
    try {
      const song = await this.host.song();
      if (before !== this.turn) return;
      if (song) await this.sendAgain({ ...song, bpm: this.paceOf(song) });
    } finally {
      this.busy = "";
      this.host.changed();
      if (this.mine) this.later(this.turn);
    }
    const turn = this.turn, now = await this.service.sing(this.mine!.id);
    if (turn !== this.turn) return;
    this.mine = now;
    this.host.changed();
  }

  /** Has the plugin sing the open song and puts the singing into it. `voices` holds names for some singers. Gives what the person should know. */
  async singAll(voices: Record<string, string>): Promise<string[]> {
    if (!this.about || !this.shown) throw problem(this.status || "Synthesizer V is not available here, so the app can't sing.");
    if (!this.about.synthesizer.plugin) throw problem("The plugin of Synthesizer V Studio 2 was not found on this computer, and only the plugin can sing without the person's help.");
    if (this.busy || this.mine?.singing?.state === "singing") throw problem("A song is being sung already.");
    this.about = (Object.keys(voices).length ? await this.service.chooseVoices(voices) : await this.service.about().catch(() => null)) ?? this.about;
    this.host.changed();
    const song = await this.host.song();
    if (!song) throw problem("No song is open.");
    const { chosen, known } = this.about.voices, silent = this.host.singers().filter((v) => !chosen[v]);
    if (silent.length) throw problem(`No voice is chosen yet for ${silent.map((v) => this.host.nameOf(v)).join(", ")}. ${known.length ? `The app knows these voices: ${known.join(", ")}. Ask the person which to use.` : "The person can add voices in the Sing tab."}`);
    await this.sendAgain({ ...song, bpm: this.paceOf(song) });
    const mine = this.mine!, turn = this.turn, before = this.added;
    this.mine = await this.service.sing(mine.id);
    this.host.changed();
    this.later(turn);
    return this.until(() => {
      if (turn !== this.turn) throw problem("Another song was opened or sent, so this one was not sung to the end.");
      const s = this.mine;
      if (!s || this.lost) throw problem("Another song was sent to be sung since then.");
      if (s.singing?.state === "failed") throw problem(s.singing.problem);
      if (s.singing) return null;
      if (s.state === "failed") throw problem(s.problem?.message ?? "The singing can't be used.");
      if (this.added > before && s.state === "done" && this.host.hasSinging()) return s.remarks;
      if (s.state === "waiting" && this.sungNothing()) throw problem("The singing was stopped.");
      return null;
    });
  }

  /** When the plugin has ended without a word and nothing came, somebody pressed Stop. The app takes a moment to notice finished files. */
  private quiet = 0;
  private sungNothing(): boolean {
    if (this.mine?.state !== "waiting" || this.mine.singing || this.mine.found.length === this.mine.voices.length) { this.quiet = 0; return false; }
    this.quiet ||= Date.now();
    if (Date.now() - this.quiet < 20_000) return false;
    this.quiet = 0;
    return true;
  }

  /** Makes the learning tracks from the singing in the open song, and gives their folder. */
  async learnAll(): Promise<{ folder: string; count: number }> {
    if (!this.about) throw problem("The learning tracks can't be made here.");
    if (this.made?.state !== "making") { this.song ??= await this.host.song(); await this.learn(); }
    const turn = this.turn;
    return this.until(() => {
      if (turn !== this.turn) throw problem("Another song was opened. The app goes on making the tracks of the one before.");
      if (this.made?.state === "making") return null;
      if (this.made?.state !== "done") throw problem(this.made?.problem ?? "The learning tracks could not be made.");
      return { folder: this.made.folder, count: this.made.count };
    });
  }

  // ---- The panel

  view(): Node[] {
    const { song, mine } = this;
    if (!song || !this.about) return [h("p", { class: "hint", role: "status" }, "Looking for Synthesizer V.")];
    return mine && !this.busy ? this.steps(mine) : this.form(song);
  }

  private form(song: Song): Node[] {
    const speed = h("input", { type: "number", id: "sing-tempo", min: 30, max: 300, step: "any", value: song.bpm, disabled: this.busy !== "" });
    const other = this.about!.handoff;
    return present([
      h("h2", {}, "Sing this song with Synthesizer V"),
      h("p", { class: "hint" }, this.about!.synthesizer.plugin && this.byPlugin ? "The app writes out the words, the tuning and the timing for all four parts. The plugin of Synthesizer V sings them, and the app mixes them and plays them here."
        : "The app writes out the words, the tuning and the timing for all four parts. You export the tracks in Synthesizer V. The app then mixes them and plays them here."),
      song.doubtful > 0 && h("p", { class: "doubt" }, `${song.doubtful} ${song.doubtful === 1 ? "place is" : "places are"} still marked under Check. Settling them first can save you from exporting twice.`),
      ...this.host.wrongLengths().map(({ number, singers, show, ask }) => h("div", { class: "doubt" }, `Measure ${number}: the notes of the ${singers.join(" and the ").toLowerCase()} don't add up to a full measure, so the singers would not stay together there. `, h("div", { class: "row" }, h("button", { class: "small", type: "button", onclick: show }, `Fix measure ${number}`), ask && h("button", { class: "small", type: "button", onclick: ask }, "Have Claude fix it")))),
      this.lost && h("p", { class: "doubt" }, "Another song was sent since then, so this one has to be sent again."),
      !this.lost && !!other && other.scoreSha256 !== song.scoreSha256 && other.state === "waiting" && h("p", { class: "doubt" }, `"${other.title}" is still waiting for its tracks. Sending this song takes its place.`),
      h("form", { class: "sing-form", onsubmit: (e: Event) => { e.preventDefault(); void this.send(Number(speed.value)); } },
        h("label", { class: "field", for: "sing-tempo" }, "Beats a minute", speed),
        h("button", { class: "strong", disabled: this.busy !== "" }, this.busy ? "Preparing the song" : "Send to Synthesizer V")),
    ]);
  }

  private opener(what: Parameters<SingSongs["open"]>[0], words: string): HTMLElement {
    return h("button", { class: "small", onclick: () => void this.host.attempt(() => this.service.open(what)) }, words);
  }

  private path(folder: string): HTMLElement {
    const copy = h("button", { class: "small", onclick: () => void this.host.attempt(async () => { await navigator.clipboard.writeText(folder); copy.textContent = "Copied"; }) }, "Copy");
    return h("span", { class: "path" }, h("code", {}, folder), copy);
  }

  // ---- The voices

  private async setVoices(work: () => Promise<SingAbout>): Promise<void> {
    await this.host.attempt(async () => { this.about = await work(); });
    this.host.changed();
  }

  private addVoices(words: string): HTMLElement {
    const file = h("input", { type: "file", id: "voice-project", hidden: true, accept: ".svp", onchange: () => { const chosen = file.files?.[0]; if (chosen) void this.setVoices(() => this.service.addVoices(chosen)); } });
    return h("div", { class: "row" }, h("button", { class: "small", type: "button", onclick: () => file.click() }, words), file);
  }

  private chooser(singer: string): HTMLElement {
    const { known, chosen } = this.about!.voices, id = `voice-${singer}`;
    const select = h("select", { id, onchange: () => void this.setVoices(() => this.service.chooseVoices({ [singer]: select.value })) },
      !chosen[singer] && h("option", { value: "", selected: true, disabled: true }, "Choose a voice"), ...known.map((v) => h("option", { value: v, selected: v === chosen[singer] }, v)));
    return h("label", { class: "field", for: id }, h("span", {}, this.host.nameOf(singer)), select);
  }

  /** Which voices are not offered, and how to add them. The names come from the person's account and projects, so they can be more or fewer than the installed voices. */
  private missing(): Node[] {
    const { known, installed, others } = this.about!.voices, hint = (text: string) => h("p", { class: "hint" }, text);
    const how = "choose it for a track in Synthesizer V, save the project and add it here.", named = known.length + others.length;
    return [
      hint(installed > named
        ? `Synthesizer V has ${installed} ${installed === 1 ? "voice" : "voices"} installed, and the app knows ${named || "none"} of them by name. To add one, ${how}`
        : installed && installed < named
          ? `Synthesizer V has only ${installed} of your ${named} voices installed. One that isn't installed stays silent, so choose voices that you can use in Synthesizer V.`
          : `Is a voice missing here? To add it, ${how}`),
      ...(others.length ? [hint(`Not offered, because ${others.length === 1 ? "it does" : "they do"} not sing in English: ${others.join(", ")}.`)] : []),
      this.addVoices("Add a voice from a project"),
    ];
  }

  private follows(script: boolean): void {
    this.byScript = script;
    write("singByScript", script ? "yes" : "");
    this.host.changed();
  }

  private steps(s: Handoff): Node[] {
    const { synthesizer: v, folders, hasStarter, voices } = this.about!, all = s.found.length === s.voices.length;
    const sung = s.singing, alone = !!v.plugin && this.byPlugin;
    const status = {
      waiting: sung?.state === "singing" ? "Synthesizer V is singing this song." : alone && !all ? "The song is ready to be sung." : s.received ? "Synthesizer V has the song. Waiting for your exported tracks." : "The song is ready for Synthesizer V.",
      mixing: "Checking and mixing your tracks. This takes about half a minute.",
      done: this.offered ? "The singing for this song is ready." : "The singing is in this song, as Sung tracks under Hear at the bottom. Save the project to keep it.",
      failed: "These tracks can't be used yet:",
    }[s.state];
    const step = (done: boolean, title: string, ...more: (Node | string | false)[]): HTMLElement => h("li", { class: done ? "ticked" : undefined }, h("strong", {}, title), done && h("span", { class: "visually-hidden" }, " (done)"), ...more);
    const say = (words: string): HTMLElement => h("p", {}, words);
    const files = h("input", { type: "file", multiple: true, hidden: true, accept: ".wav,.flac,.mp3", onchange: () => {
      const chosen = [...(files.files ?? [])];
      void this.host.attempt(async () => { for (const f of chosen) await this.service.addRecording(s.id, f); });
    } });
    const again = h("button", { class: this.stale ? "strong" : "small", type: "button", onclick: () => { this.turn++; cancel(this.timer); this.mine = null; this.host.changed(); } }, "Send the song again");
    const resend = this.stale ? false : h("p", { class: "row resend" }, "Changed the tempo, or want to start over?", again);
    const speed = h("input", { type: "number", id: "sing-again-tempo", min: 30, max: 300, step: "any", value: this.pace ?? this.song?.bpm ?? "", oninput: () => { if (speed.checkValidity() && speed.value) this.pace = Number(speed.value); } });
    const writes = voices.known.length > 0 && !this.byScript, ready = s.voices.every((x) => voices.chosen[x]);
    const arrived = [h("p", { class: "arrived" }, ...s.voices.map((x) => h("span", { class: s.found.includes(x) ? "in" : undefined }, `${this.host.nameOf(x)}${s.found.includes(x) ? " ✓" : ""}`))),
      h("div", { class: "row" }, this.opener("exports", "Open the folder"), h("button", { class: "small", onclick: () => files.click() }, "I saved them elsewhere"), files)];
    const withProject = (): HTMLElement[] => [
      step(ready, "Choose the voices", say("The app remembers them for the next songs."), h("div", { class: "voices" }, ...s.voices.map((x) => this.chooser(x))),
        ...this.missing()),
      step(s.received, "Open the song in Synthesizer V", say("The app writes the project with your voices and all the notes. If you change it by hand, save it there."),
        h("button", { class: s.received ? "small" : "strong", disabled: !ready, onclick: () => void this.host.attempt(() => this.service.open("song")) }, "Open in Synthesizer V"), resend),
      step(all, "Export the four tracks", say("The Render panel should already be filled in. Check that Master is unticked, that the four tracks are ticked, and that it says WAV, mono and this folder. Then export."), this.path(folders.exports), ...arrived),
    ];
    const act = (work: () => Promise<Handoff>) => () => void this.host.attempt(async () => { this.mine = await work(); this.host.changed(); });
    const withPlugin = (): HTMLElement[] => [
      step(ready, "Choose the voices", say("The app remembers them for the next songs."), h("div", { class: "voices" }, ...s.voices.map((x) => this.chooser(x))),
        ...this.missing()),
      step(all && sung?.state !== "singing", "Let the plugin sing", ...(sung?.state === "singing" ? [
        say(`${s.voices.filter((x) => sung.shares[x] === 100).length} of ${s.voices.length} parts are finished. You can go on using the app.`),
        h("div", { class: "singers" }, ...s.voices.map((x) => h("label", {}, h("span", {}, this.host.nameOf(x)), h("progress", { max: 100, value: sung.shares[x] ?? 0 })))), h("button", { class: "small", onclick: act(() => this.service.stop(s.id)) }, "Stop")] : [
        ...(sung ? [h("p", { class: "doubt" }, `${sung.problem} You can try again, or choose the Synthesizer V program under Settings.`)] : []),
        h("label", { class: "field", for: "sing-again-tempo" }, "Beats a minute", speed),
        h("button", { class: all ? "plain" : "strong", disabled: !ready, onclick: () => { if (speed.reportValidity()) void this.host.attempt(() => this.singNow()); } }, all || sung ? "Sing it again" : "Sing this song")])),
    ];
    const withScript = (): HTMLElement[] => [
      ...(v.script === "ready" ? [] : [v.found
        ? step(false, "Load the app's script", say("Only this time. In Synthesizer V, open the Scripts menu and choose Rescan. If it was closed, starting it is enough."))
        : step(false, "Add the app's script", say("Synthesizer V Studio 2 was not found on this computer. In Synthesizer V, choose Scripts, then Open Scripts Folder, copy barbershop-sing.lua into it, and choose Rescan."), this.opener("scripts", "Show the script"))]),
      step(s.received, hasStarter ? "Open your voices" : "Open a new project in Synthesizer V", ...(hasStarter ? [say("This song gets its own copy of your starter project."), this.opener("starter", "Open the project for this song")] : [])),
      step(s.received, "Run the script", say("Choose Scripts, Barbershop, then \"Barbershop - sing the song\". The four tracks appear with all their notes."), resend),
      ...(hasStarter ? [] : [step(all, "Choose a voice for each track")]),
      step(all, "Export the four tracks", say("In the Render panel, untick Master and tick the four tracks. Choose WAV and mono, and this folder:"), this.path(folders.exports), ...arrived),
    ];
    return present([
      h("h2", {}, "Sing this song with Synthesizer V"),
      h("p", { class: s.state === "failed" ? "doubt" : "sum good", role: "status" }, status, s.state === "failed" && h("span", { class: "why" }, `${s.problem?.message ?? ""} ${alone ? "Let the plugin sing it again, or choose the Synthesizer V program under Settings." : "Export again, and the app will pick up the new files."}`)),
      this.offered && h("button", { class: "strong", onclick: () => void this.host.attempt(async () => { await this.bring(this.turn); this.host.changed(); }) }, "Add the singing to this song"),
      this.stale && h("p", { class: "doubt" }, alone ? "You changed the song after it was prepared. Let the plugin sing it to hear your changes." : "You changed the song after sending it. Send it again when you want the singing to match."),
      this.stale && !alone && again,
      h("ol", { class: "steps" },
        ...(alone ? withPlugin() : writes ? withProject() : withScript()),
        step(this.made?.state === "done" && !this.older, "Make the learning tracks", ...this.learning()),
        ...(alone || voices.known.length ? [] : [step(false, "Let the app do this next time", say("Save the project with its voices, and add it here. For the next songs, the app then writes the whole project by itself, with your voices, and you only open it and export."), this.addVoices("Add my voices from a project"))])),
      !alone && voices.known.length > 0 && h("p", { class: "hint" }, writes ? "Does the project not open as it should? " : "The app can also write the whole project for you. ",
        h("button", { class: "small", type: "button", onclick: () => this.follows(writes) }, writes ? "Use the script instead" : "Let the app write it")),
      s.remarks.length > 0 && h("details", {}, h("summary", {}, `About how it is sung (${s.remarks.length})`), h("ul", { class: "items" }, ...s.remarks.map((r) => h("li", { class: "remark" }, h("p", {}, r))))),
      !alone && h("p", { class: "hint" }, "Changed something in Synthesizer V? Export that track again, and the app mixes it in."),
    ]);
  }
}
