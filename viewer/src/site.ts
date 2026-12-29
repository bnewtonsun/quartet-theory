/** "Tracks from the web" in the Tracks tab: the tracks on the website of a chorus, and sound files that come into the Downloads folder. */
import { h } from "./dom.ts";
import type { SongRef } from "./learning.ts";

/** What is known about the website. `answers` is false when it does not let programs read its tracks. */
export interface ChorusSite { address: string | null; name: string | null; answers: boolean | null; username: string | null; signedIn: boolean; canKeep: boolean }
/** A track with a `link` can only be opened in the browser. */
export interface SiteTrack { id: string; name: string; link?: string }
/** `fits` is true for the open song, and null when that is not certain. */
export interface SiteSong { title: string; fits: boolean | null; tracks: SiteTrack[] }
export interface NewDownloads { watching: boolean; files: { id: string; name: string }[] }
/** An error named "SingProblem" has a message for the person. */
export interface WebTracks {
  about(): Promise<ChorusSite>;
  /** Goes to a website and finds out whether it lets programs read its tracks. */
  look(address: string): Promise<ChorusSite>;
  signIn(username: string, password: string, stay: boolean): Promise<ChorusSite>;
  signOut(): Promise<ChorusSite>;
  songs(song: SongRef, again: boolean): Promise<SiteSong[]>;
  add(song: SongRef, track: string): Promise<void>;
  /** From now on, new sound files in the Downloads folder are noticed. */
  watch(): Promise<NewDownloads>;
  downloads(): Promise<NewDownloads>;
  take(song: SongRef, download: string): Promise<NewDownloads>;
}

export class WebPanel {
  readonly view: HTMLDetailsElement;
  private readonly service: WebTracks;
  /** The open song, or null. */
  private readonly song: () => SongRef | null;
  /** Shows tracks that were added. */
  private readonly added: () => Promise<void>;
  private site: ChorusSite | null = null;
  private songs: SiteSong[] | null = null;
  private news: NewDownloads = { watching: false, files: [] };
  private readonly here = new Set<string>();
  private changing = false;
  private busy = "";
  private fault = "";
  private picked = "";
  /** Goes up with every song that is opened, so that late answers for another one are dropped. */
  private turn = 0;
  private readonly body = h("div", { class: "web-body" });
  private readonly said = h("p", { role: "status", id: "web-said", hidden: true });
  private readonly down = h("div", { class: "web-body", id: "web-downloads" });

  constructor(service: WebTracks, song: () => SongRef | null, added: () => Promise<void>) {
    [this.service, this.song, this.added] = [service, song, added];
    this.view = h("details", { class: "web", id: "web-tracks", ontoggle: () => { if (this.view.open && !this.site) void this.start(); } }, h("summary", {}, "Get tracks from your chorus's website"), this.body, this.said, this.down);
  }

  opened(): void {
    this.turn++;
    this.songs = null;
    [this.picked, this.fault, this.busy] = ["", "", ""];
    this.here.clear();
    if (this.view.open) void this.start(); else this.site = null;
  }

  /** The person comes back to the window, perhaps with a download. */
  async back(): Promise<void> {
    if (!this.news.watching || this.busy) return;
    try { this.news = await this.service.downloads(); this.paintDownloads(); } catch { /* It is tried again the next time. */ }
  }

  private async start(): Promise<void> {
    await this.work("Looking", async () => { this.site = await this.service.about(); });
    if (this.site?.signedIn) await this.list();
  }

  /** One thing at a time, with a word about it, and what goes wrong in place. */
  private async work(words: string, what: () => Promise<void>): Promise<boolean> {
    if (this.busy) return false;
    const turn = this.turn;
    [this.busy, this.fault] = [words, ""];
    this.paint();
    let well = true;
    try { await what(); } catch (error) {
      well = false;
      if ((error as Error).name !== "SingProblem") console.error(error);
      if (turn === this.turn) this.fault = (error as Error).name === "SingProblem" ? (error as Error).message : "Something went wrong. Try again.";
    }
    if (turn === this.turn) { this.busy = ""; this.paint(); }
    return well && turn === this.turn;
  }

  private async list(again = false): Promise<void> {
    const song = this.song(), turn = this.turn;
    if (!song) return;
    const well = await this.work("Reading the list of tracks", async () => { const songs = await this.service.songs(song, again); if (turn === this.turn) this.songs = songs; });
    if (!well && turn === this.turn) { const { fault } = this; try { this.site = await this.service.about(); } catch { /* What was wrong is said already. */ } this.fault = fault; this.paint(); }
  }

  private async look(address: string): Promise<void> {
    if (await this.work("Looking at the website", async () => { this.site = await this.service.look(address); this.songs = null; this.changing = false; }) && this.site?.signedIn) await this.list();
  }

  private async signIn(username: string, password: string, stay: boolean): Promise<void> {
    if (await this.work("Signing in", async () => { this.site = await this.service.signIn(username, password, stay); })) await this.list();
    else if (this.site?.answers) { const { fault } = this; try { this.site = await this.service.about(); } catch { /* The same. */ } this.fault = fault; this.paint(); }
  }

  private async add(tracks: SiteTrack[]): Promise<void> {
    const song = this.song();
    if (!song) return;
    let count = 0;
    await this.work("Downloading", async () => {
      try { for (const t of tracks) { this.busy = `Downloading ${t.name}${tracks.length > 1 ? `, ${count + 1} of ${tracks.length}` : ""}`; this.say(); await this.service.add(song, t.id); this.here.add(t.id); count++; } }
      finally { if (count) await this.added(); }
    });
  }

  /** Opens a page in the browser and notices what is downloaded there. */
  private outside(address: string, words: string, kind = "button"): HTMLElement {
    return h("a", { class: kind, href: address, target: "_blank", rel: "noopener", onclick: () => void this.watch() }, words);
  }
  private async watch(): Promise<void> {
    if (this.news.watching) return;
    try { this.news = await this.service.watch(); } catch (error) { this.fault = (error as Error).message; }
    this.say();
    this.paintDownloads();
  }

  private say(): void {
    this.said.hidden = !this.busy && !this.fault;
    this.said.className = this.busy ? "hint" : "doubt";
    this.said.textContent = this.busy ? `${this.busy}…` : this.fault;
  }

  private paint(): void {
    const { site } = this, focus = this.body.contains(document.activeElement) ? document.activeElement!.id : "";
    // What was typed stays when something goes wrong.
    const typed = [...this.body.querySelectorAll("input")].map((i) => [i.id, i.value] as const);
    this.body.replaceChildren(...(!site ? [] : !site.address || this.changing ? this.askAddress(site) : !site.answers ? this.closed(site) : !site.signedIn ? this.askLogin(site) : this.choices(site)));
    for (const [id, value] of typed) { const field = id && this.body.querySelector<HTMLInputElement>(`#${id}`); if (field && field.type !== "checkbox" && !field.value) field.value = value; }
    for (const b of this.body.querySelectorAll("button")) if (this.busy) b.disabled = true;
    this.say();
    this.paintDownloads();
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }

  private askAddress(site: ChorusSite): Node[] {
    const field = h("input", { type: "text", id: "web-address", autocomplete: "off", spellcheck: "false", inputmode: "url", placeholder: "www.ourchorus.org", value: site.address ?? "" });
    return [h("form", { onsubmit: ((e: Event) => { e.preventDefault(); void this.look(field.value); }) as EventListener }, h("p", {}, "If your chorus's website is made with HarmonySite, the app can show the learning tracks that are there for this song."),
      h("label", { class: "field", for: "web-address" }, "Address of the website", field),
      h("div", { class: "row" }, h("button", { class: "strong" }, "Continue"), site.address && h("button", { type: "button", class: "plain", onclick: () => { this.changing = false; this.fault = ""; this.paint(); } }, "Cancel")))];
  }

  private other(): HTMLElement { return h("button", { class: "small", type: "button", id: "web-other", onclick: () => { this.changing = true; this.fault = ""; this.paint(); } }, "Use another website"); }

  private askLogin(site: ChorusSite): Node[] {
    const name = h("input", { type: "text", id: "web-user", autocomplete: "off", spellcheck: "false", value: site.username ?? "" }), password = h("input", { type: "password", id: "web-password", autocomplete: "off" }), stay = h("input", { type: "checkbox", id: "web-stay", checked: true });
    return [h("form", { onsubmit: ((e: Event) => { e.preventDefault(); void this.signIn(name.value, password.value, site.canKeep && stay.checked); }) as EventListener }, h("p", {}, "Sign in to ", h("strong", {}, site.name ?? site.address!), " with the user name and password that you use there. The app sends them only to that website."),
      h("label", { class: "field", for: "web-user" }, "User name", name), h("label", { class: "field", for: "web-password" }, "Password", password),
      site.canKeep ? h("label", { class: "web-stay" }, stay, "Stay signed in on this computer") : null,
      h("div", { class: "row" }, h("button", { class: "strong" }, "Sign in"), this.other()))];
  }

  private closed(site: ChorusSite): Node[] {
    return [h("p", {}, h("strong", {}, site.name ?? site.address!), " doesn't let the app read its tracks. Download them there in your browser, then come back. The app offers to add them."),
      h("div", { class: "row" }, this.outside(site.address!, "Open the website"), this.other()),
      h("p", { class: "hint" }, "If the site is made with HarmonySite, its administrator can ask HarmonySite to turn on the API. Then the tracks appear here. ", h("button", { class: "small", type: "button", onclick: () => void this.look(site.address!) }, "Look again"))];
  }

  private choices(site: ChorusSite): Node[] {
    const foot = h("div", { class: "row" }, h("button", { class: "small", type: "button", onclick: () => void this.list(true) }, "Look again"), this.outside(site.address!, "Open the website", "small button"),
      h("button", { class: "small", type: "button", id: "web-out", onclick: () => void this.work("Signing out", async () => { this.site = await this.service.signOut(); this.songs = null; }) }, "Sign out"), this.other());
    if (!this.songs) return [foot];
    const mine = this.songs.filter((s) => s.fits), maybe = this.songs.filter((s) => s.fits === null), rest = this.songs.filter((s) => s.fits === false), out: Node[] = mine.map((s) => this.tracks(s));
    if (!mine.length) out.push(h("p", {}, `${site.name ?? site.address} has no tracks under the title “${this.song()?.title ?? ""}”.`));
    if (!mine.length) out.push(...maybe.map((s) => this.tracks(s)));
    const others = mine.length ? [...maybe, ...rest] : rest;
    if (others.length) {
      const pick = h("select", { id: "web-song", onchange: () => { this.picked = pick.value; this.paint(); } }, h("option", { value: "" }, "Choose"), ...others.map((s) => h("option", { value: s.title, selected: s.title === this.picked }, `${s.title} (${s.tracks.length})`)));
      out.push(h("label", { class: "field", for: "web-song" }, "Another title on the website", pick));
      const chosen = others.find((s) => s.title === this.picked);
      if (chosen) out.push(this.tracks(chosen));
    }
    return [...out, foot];
  }

  private tracks(song: SiteSong): HTMLElement {
    const left = song.tracks.filter((t) => !t.link && !this.here.has(t.id));
    return h("section", { class: "web-song" }, h("h3", {}, song.title), left.length > 1 && h("button", { class: "strong", type: "button", onclick: () => void this.add(left) }, `Add all ${left.length} tracks`),
      h("ul", {}, ...song.tracks.map((t) => h("li", {}, h("span", {}, t.name), t.link ? this.outside(t.link, "Open in the browser", "small button") : this.here.has(t.id) ? h("small", {}, "Added") : h("button", { class: "small", type: "button", "aria-label": `Add ${t.name}`, onclick: () => void this.add([t]) }, "Add")))));
  }

  private paintDownloads(): void {
    const { watching, files } = this.news, song = this.song();
    const take = async (all: typeof files): Promise<void> => {
      if (!song) return;
      await this.work("Adding", async () => { try { for (const f of all) this.news = await this.service.take(song, f.id); } finally { await this.added(); } });
    };
    this.down.replaceChildren(...(!watching ? [h("p", { class: "hint" }, "Do you download tracks in your browser, from any website? ", h("button", { class: "small", type: "button", id: "web-watch", onclick: () => void this.watch() }, "Watch my Downloads folder"))]
      : !files.length ? [h("p", { class: "hint" }, "The app watches your Downloads folder. Download a track in your browser, then come back here.")]
        : [h("section", { class: "web-song" }, h("h3", {}, "New in your Downloads folder"), h("button", { class: "strong", type: "button", id: "web-take", onclick: () => void take(files) }, files.length > 1 ? `Add all ${files.length} to “${song?.title}”` : `Add to “${song?.title}”`),
          h("ul", {}, ...files.map((f) => h("li", {}, h("span", {}, f.name), files.length > 1 && h("button", { class: "small", type: "button", "aria-label": `Add ${f.name}`, onclick: () => void take([f]) }, "Add")))),
          h("button", { class: "small", type: "button", onclick: () => void this.work("Looking", async () => { this.news = await this.service.watch(); }) }, "None of these"))]));
    if (this.busy) for (const b of this.down.querySelectorAll("button")) b.disabled = true;
  }
}
