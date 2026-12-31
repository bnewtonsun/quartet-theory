/**
 * The song map: the singers draw how the feeling of the song rises and falls, over its words and melody, and write notes on it.
 * Beside it are the steps of an interpretive plan and what they decide about each section.
 *
 * The steps follow the Barbershop Harmony Society's manual "Directing a Barbershop Chorus", chapter 10, Liz Garnett's "Song Maps", and
 * the Society's and Sweet Adelines International's descriptions of what judges listen for. The wording is ours. New advice needs a
 * source here, in about.ts and in app/licenses/credits.txt.
 */
import { h, svg } from "./dom.ts";
import { heightAt, type Kind, type Melody, type Plan, type PlanNote, type PlanSection, POINTS, smooth, stroke, wordsIn } from "./plan.ts";
import { type Sounding, tensionLine } from "./tension.ts";
import { openWheel, wheelButton, withWord } from "./wheel.ts";

/** A section as the analyzer suggests it: its first measure in the order of singing. */
export interface SungSection { from: number; letter: string; name: string }
export interface MapHost {
  song(): Melody;
  plan(): Plan;
  keep(plan: Plan): void;
  /** Where the music plays now, in quarter notes, or null while it is quiet. */
  now(): number | null;
  /** Plays from here. */
  hear(at: number): void;
  /** How dissonant the chords are, or null when the app cannot tell. */
  chords(): Sounding[] | null;
  /** Saves the whole map as a PDF. */
  print(): void;
}

const KINDS: Record<Kind, string> = { story: "Story", singing: "Singing" };
const QUICK = ["Louder", "Softer", "Slow down", "Move ahead", "Pause", "Hold this note"];
/** What the plan says about a section, as it is marked on the map. */
type Told = "happens" | "change";
const TOLD: Record<Told, { icon: string; label: string }> = { happens: { icon: "📝", label: "What happens here" }, change: { icon: "✨", label: "What is new" } };
/** The heights of the bands of the map, in pixels: the notes over the line, the line with them, the texts of the sections, the melody and the words. */
interface Layout { lane: number; plot: number; band: number; melody: number; words: number; rows: number }
type Sized = "lane" | "band" | "melody" | "words";
const LEAST = { lane: 24, plot: 90, band: 24, melody: 30, words: 32 }, SECTIONS = 34;
/** The handles, from the top down. Each sizes one band, and the line gives or takes the space. */
const HANDLES: { size: Sized; at: (l: Layout) => number; way: 1 | -1; label: string }[] = [
  { size: "lane", at: (l) => l.lane - 9, way: 1, label: "Space for the sticky notes" },
  { size: "words", at: (l) => l.plot, way: -1, label: "Space for the line" },
  { size: "band", at: (l) => l.plot + SECTIONS, way: -1, label: "Space for the story" },
  { size: "melody", at: (l) => l.plot + SECTIONS + l.band, way: -1, label: "Space for the melody" },
  { size: "words", at: (l) => l.plot + SECTIONS + l.band + l.melody, way: -1, label: "Space for the words" },
];
const SIZES = "barbershop.map-sizes";
const SHOWN = "barbershop.map-story", CHORDS = "barbershop.map-dissonance", ICON = 27;
/** Pixels: a sticky note, the rows of notes over the line, and the finger's way that turns a tap into a stroke. */
const CARD = { width: 168, height: 62, gap: 8 }, TAP = 7;
/** Above the first, each word stands under its note. Above the second, words wrap in phrases, and below it in sections. */
const SYLLABLES = 46, PHRASE_WIDTH = 84, CLOSEST = 110;
const sameLetter = (sections: PlanSection[], i: number): number => sections.findIndex((s) => s.letter === sections[i].letter);
/** What a section is called where its name or its letter alone would not do. */
export const sectionTitle = (sections: PlanSection[], i: number): string => {
  const s = sections[i], named = (x: PlanSection): string => x.name || `Section ${x.letter}`, name = named(s), many = sections.filter((x) => named(x) === name).length > 1;
  return `${name}${many ? `, time ${sections.slice(0, i + 1).filter((x) => named(x) === name).length}` : ""}`;
};

export class SongMap {
  readonly el: HTMLElement;
  readonly panel: HTMLElement;
  private readonly host: MapHost;
  private readonly scroller = h("div", { class: "map-scroll", tabindex: 0, role: "group", "aria-label": "Song map" });
  private readonly world = h("div", { class: "map-world" });
  private readonly editor = h("form", { class: "map-editor", hidden: true });
  private readonly tools = h("div", { class: "map-tools" });
  private readonly hint = h("p", { class: "map-hint", role: "status" });
  private readonly strong = h("div", { class: "map-axis" }, h("span", {}, "Strong feeling"), h("span", { class: "chords" }, "Dissonant"));
  private readonly calm = h("div", { class: "map-axis" }, h("span", {}, "Calm"), h("span", { class: "chords" }, "Consonant"));
  /** The text of an icon, while the mouse is over it or after a tap. */
  private readonly tip = h("div", { class: "map-tip", id: "map-tip", role: "tooltip", hidden: true });
  /** Whether what is written about each section stands under it. */
  private telling = ((): boolean => { try { return localStorage.getItem(SHOWN) === "on"; } catch { return false; } })();
  /** Whether the line of the chords is there too. */
  private chords = ((): boolean => { try { return localStorage.getItem(CHORDS) === "on"; } catch { return false; } })();
  private layout: Layout = { lane: 44, plot: 150, band: 0, melody: 78, words: 104, rows: 0 };
  /** The heights that the person chose. */
  private sizes = ((): Partial<Record<Sized, number>> => { try { const kept = JSON.parse(localStorage.getItem(SIZES) ?? "{}") as Record<string, unknown>; return Object.fromEntries((["lane", "band", "melody", "words"] as const).filter((k) => Number.isFinite(kept[k])).map((k) => [k, kept[k] as number])); } catch { return {}; } })();
  private readonly handles = HANDLES.map((_, i) => this.handle(i));
  private plot: SVGElement | null = null;
  private zoom: number | null = null;
  private tab: "steps" | "section" = "steps";
  private section = 0;
  private open = 0;
  private marking = false;
  /** A word from the emotion wheel that waits for its place on the map. */
  private placing: string | null = null;
  private editing: string | null = null;
  /** Puts a word into the open note. */
  private addWord: ((word: string) => void) | null = null;
  private undone: Plan[] = [];
  private done: Plan[] = [];
  private frame = 0;
  private following = 0;
  /** While a button of the panel is pressed, and whether the panel waits to be drawn. */
  private pressing = false;
  private late = false;

  constructor(host: MapHost) {
    this.host = host;
    this.scroller.append(this.world);
    this.el = h("div", { class: "map", hidden: true }, this.tools, h("div", { class: "map-stage" }, this.strong, this.calm, this.scroller, ...this.handles, this.tip, this.editor));
    this.panel = h("div", { class: "map-panel" });
    this.scroller.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); this.zoomTo(this.scale() * Math.exp(-e.deltaY * 0.004), e.clientX); }
      else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey) { e.preventDefault(); this.scroller.scrollLeft += e.deltaY; }
    }, { passive: false });
    new ResizeObserver(() => this.soon()).observe(this.scroller);
    this.editor.addEventListener("submit", (e) => { e.preventDefault(); this.closeEditor(); });
    this.editor.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); this.closeEditor(); } });
    this.scroller.addEventListener("scroll", () => { this.tip.hidden = true; });
    window.addEventListener("pointerdown", () => { this.tip.hidden = true; });
    this.gestures();
    this.panel.addEventListener("pointerdown", () => { this.pressing = true; });
    for (const kind of ["pointerup", "pointercancel"]) window.addEventListener(kind, () => setTimeout(() => { this.pressing = false; if (this.late) this.drawPanel(); }));
  }

  /** Forgets what belonged to the song before. */
  opened(): void { this.zoom = null; this.section = 0; this.open = 0; this.marking = false; this.placing = null; this.editing = null; this.editor.hidden = true; this.undone = []; this.done = []; if (!this.el.hidden) this.draw(); }
  show(on: boolean): void {
    this.el.hidden = !on;
    if (on) { this.draw(); this.follow(); } else { this.closeEditor(); this.tip.hidden = true; this.marking = false; this.placing = null; cancelAnimationFrame(this.following); }
  }

  private get height(): number { return this.scroller.clientHeight; }
  /** The least that shows the whole song. */
  private fit(): number { return Math.max(1, this.scroller.clientWidth - 2) / Math.max(1, this.host.song().length); }
  private scale(): number { return Math.min(CLOSEST, Math.max(this.fit(), this.zoom ?? this.fit())); }
  private x(at: number): number { return at * this.scale(); }
  private at(clientX: number): number { return Math.min(this.host.song().length, Math.max(0, (clientX - this.world.getBoundingClientRect().left) / this.scale())); }
  /** What the plan says about a section. What is new counts only where a melody comes back. */
  private told(plan: Plan, i: number): Told[] { return (["happens", "change"] as const).filter((k) => plan.sections[i][k] && (k === "happens" || sameLetter(plan.sections, i) < i)); }
  /**
   * The heights of the bands. The sections have a fixed height, the person can size the others, and the line takes what is left.
   * In a low window, all of them give way.
   */
  private measure(): Layout {
    const plan = this.host.plan(), full = this.height, shown = this.telling && plan.sections.some((_, i) => this.told(plan, i).length), own = this.sizes;
    const usual = !shown ? { band: 0, melody: 78 } : full >= 490 ? { band: 104, melody: 78 } : { band: Math.round(Math.min(104, Math.max(42, (full - 136) * 0.35))), melody: 48 };
    const usualPlot = !shown ? Math.max(150, full - 236) : full >= 490 ? full - 340 : Math.max(110, full - 136 - usual.band);
    const band = shown ? own.band ?? usual.band : 0, melody = own.melody ?? usual.melody, words = own.words ?? Math.max(LEAST.words, full - usualPlot - SECTIONS - usual.band - usual.melody);
    const low = { band: shown ? LEAST.band : 0, melody: LEAST.melody, words: LEAST.words }, spare = band + melody + words - low.band - low.melody - low.words;
    // Sizes from a taller window shrink together, so that the line keeps its least height.
    const over = band + melody + words + SECTIONS + LEAST.plot - full, keep = own.band === undefined && own.melody === undefined && own.words === undefined || over <= 0 || spare <= 0 ? 1 : Math.max(0, 1 - over / spare);
    const fit = (size: number, least: number): number => Math.round(least + (size - least) * keep), sized = { band: fit(band, low.band), melody: fit(melody, low.melody), words: fit(words, low.words) };
    const plot = Math.max(LEAST.plot, full - SECTIONS - sized.band - sized.melody - sized.words), step = CARD.height + CARD.gap;
    const usualRows = plot > 480 ? 3 : plot > 330 ? 2 : plot > 220 ? 1 : 0, lane = own.lane === undefined ? (usualRows ? usualRows * step + 14 : 44) : Math.max(LEAST.lane, Math.min(plot - 60, own.lane));
    return { plot, ...sized, lane, rows: own.lane === undefined ? usualRows : Math.max(0, Math.floor((lane - 14) / step)) };
  }
  /** The rows of notes at the top, and the height above the line. */
  private get rows(): number { return this.layout.rows; }
  private get plotHeight(): number { return this.layout.plot; }
  private get lane(): number { return this.layout.lane; }
  private y(value: number): number { const top = this.lane; return top + (1 - value) * (this.plotHeight - top - 12); }
  private value(clientY: number): number { return Math.min(1, Math.max(0, 1 - (clientY - this.world.getBoundingClientRect().top - this.lane) / (this.plotHeight - this.lane - 12))); }

  /** Keeps the place under the finger or the mouse where it is. */
  private zoomTo(scale: number, clientX?: number): void {
    const box = this.scroller.getBoundingClientRect(), x = clientX ?? box.left + box.width / 2, held = this.at(x);
    this.zoom = Math.min(CLOSEST, Math.max(this.fit(), scale));
    if (this.zoom <= this.fit() * 1.01) this.zoom = null;
    this.drawWorld();
    this.scroller.scrollLeft = this.x(held) - (x - box.left);
  }
  private soon(): void { cancelAnimationFrame(this.frame); this.frame = requestAnimationFrame(() => { if (!this.el.hidden) this.drawWorld(); }); }

  /** Every change goes through here, so that each can be undone. */
  private change(make: (plan: Plan) => void, panel: boolean | "soon" = true): void {
    const plan = structuredClone(this.host.plan());
    this.done.push(this.host.plan());
    if (this.done.length > 100) this.done.shift();
    this.undone = [];
    make(plan);
    this.host.keep(plan);
    if (panel === true) return this.draw();
    this.drawTools();
    this.drawWorld();
    if (panel) setTimeout(() => this.drawPanel());
  }
  private back(from: Plan[], to: Plan[]): void {
    const plan = from.pop();
    if (!plan) return;
    this.closeEditor();
    to.push(this.host.plan());
    this.host.keep(plan);
    this.section = Math.min(this.section, plan.sections.length - 1);
    this.draw();
  }

  draw(): void { if (this.el.hidden) return; this.drawTools(); this.drawWorld(); this.drawPanel(); }

  private drawTools(): void {
    const button = (words: string, act: () => void, props: Record<string, string | boolean> = {}): HTMLElement => h("button", { class: "small", type: "button", onclick: act, ...props }, words);
    this.tools.replaceChildren(
      h("div", { class: "row", role: "group", "aria-label": "Size of the map" }, button("−", () => this.zoomTo(this.scale() / 1.5), { "aria-label": "Smaller map" }), button("Whole song", () => this.zoomTo(0)), button("+", () => this.zoomTo(this.scale() * 1.5), { "aria-label": "Larger map" })),
      h("div", { class: "row" }, button("Undo", () => this.back(this.done, this.undone), { disabled: !this.done.length, id: "map-undo" }), button("Redo", () => this.back(this.undone, this.done), { disabled: !this.undone.length })),
      button(this.host.plan().peak === undefined ? "Mark the high point" : "Move the high point", () => { this.marking = !this.marking; this.placing = null; this.drawTools(); }, { "aria-pressed": String(this.marking), id: "map-peak" }),
      this.host.chords() ? button("Dissonance", () => {
        this.chords = !this.chords;
        try { localStorage.setItem(CHORDS, this.chords ? "on" : "off"); } catch { /* It lasts for this visit only. */ }
        this.drawTools();
        this.drawWorld();
      }, { "aria-pressed": String(this.chords), id: "map-chords", title: "A second line for the chords: the higher it is, the more dissonant they sound. It is dotted where a note may be misread." }) : "",
      button("Show the story", () => {
        this.telling = !this.telling;
        try { localStorage.setItem(SHOWN, this.telling ? "on" : "off"); } catch { /* It lasts for this visit only. */ }
        this.drawTools();
        this.drawWorld();
      }, { "aria-pressed": String(this.telling), id: "map-telling", title: "Show what you wrote about each section under it" }),
      button("PDF", () => { this.closeEditor(); this.host.print(); }, { id: "map-pdf", title: "Save the whole map on one page, to print or to study without the app" }),
      wheelButton(() => this.findWord(), "map-wheel"),
      Object.keys(this.sizes).length ? button("Usual sizes", () => { this.sizes = {}; this.keepSizes(); this.drawWorld(); }, { id: "map-usual", title: "Give the notes, the line, the melody and the words their usual space again" }) : "", this.hint);
    this.hint.textContent = this.placing ? `Tap the place on the map for “${this.placing.toLowerCase()}”.` : this.marking ? "Tap the place on the map." : `Draw with your finger, a pen or the mouse. Tap to write a note.${this.showsChords ? " Green: how dissonant the chords sound to listeners (Bowling, Purves and Gill, 2018)." : ""}`;
  }

  /** Whether the line of the chords is on the map now, also for the page to print. */
  get showsChords(): boolean { return this.chords && this.host.chords() !== null; }

  /** The wheel opens only when somebody presses its button. The word goes into the open note, or else where they tap next. */
  private findWord(): void {
    const note = this.editing === null ? null : this.addWord;
    openWheel(this.el, (word) => { if (note) return note(word); this.marking = false; this.placing = word; this.drawTools(); });
  }

  // ---- The heights of the bands

  private handle(i: number): HTMLElement {
    const { size, way, label } = HANDLES[i], el = h("div", { class: "map-handle", role: "separator", tabindex: 0, "aria-orientation": "horizontal", "aria-label": label, title: `${label}: drag up or down. Double-click for the usual size.` });
    let from: { y: number; size: number } | null = null;
    el.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); el.setPointerCapture(e.pointerId); from = { y: e.clientY, size: this.layout[size] }; el.classList.add("held"); });
    el.addEventListener("pointermove", (e) => { if (from) this.resize(size, from.size + (e.clientY - from.y) * way); });
    const end = (): void => { if (!from) return; from = null; el.classList.remove("held"); this.keepSizes(); };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("dblclick", () => { delete this.sizes[size]; this.keepSizes(); this.drawWorld(); });
    el.addEventListener("keydown", (e) => {
      const by = { ArrowUp: -16, ArrowDown: 16 }[e.key];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      this.resize(size, this.layout[size] + by * way);
      this.keepSizes();
    });
    return el;
  }
  /** The other bands stay as they are, also those that have their usual height, and the line gives or takes the space. */
  private resize(size: Sized, to: number): void {
    const { plot, band, melody, words } = this.layout;
    if (size === "lane") this.sizes.lane = Math.round(Math.max(LEAST.lane, Math.min(plot - 60, to)));
    else Object.assign(this.sizes, band ? { band } : {}, { melody, words }, { [size]: Math.round(Math.max(LEAST[size], Math.min(this.layout[size] + plot - LEAST.plot, to))) });
    this.drawWorld();
  }
  private keepSizes(): void {
    try { localStorage.setItem(SIZES, JSON.stringify(this.sizes)); } catch { /* They last for this visit only. */ }
    this.drawTools();
  }
  private placeHandles(): void {
    this.handles.forEach((el, i) => {
      const { size, at } = HANDLES[i], value = this.layout[size];
      el.hidden = size === "band" && !this.layout.band;
      el.style.top = `${at(this.layout)}px`;
      el.setAttribute("aria-valuenow", String(value));
      el.setAttribute("aria-valuetext", `${value} pixels`);
    });
  }

  // ---- The map

  private drawWorld(): void {
    this.layout = this.measure();
    this.placeHandles();
    const song = this.host.song(), plan = this.host.plan(), scale = this.scale(), width = Math.max(1, this.x(song.length)), height = this.plotHeight, left = this.scroller.scrollLeft;
    this.world.style.width = `${width}px`;
    this.strong.style.top = `${this.lane - 6}px`;
    this.calm.style.top = `${height - 26}px`;
    const plot = svg("svg", { class: "map-plot", width, height, role: "img", "aria-label": "The line of the story" });
    const ends = plan.sections.map((s, i) => [s.at, plan.sections[i + 1]?.at ?? song.length] as const);
    ends.forEach(([from, to], i) => plot.append(svg("rect", { class: `tint letter-${plan.sections[i].letter}`, x: this.x(from), y: 0, width: this.x(to - from), height })));
    if (song.bars[0]?.length * scale > 16) for (const b of song.bars) plot.append(svg("line", { class: "bar", x1: this.x(b.at), x2: this.x(b.at), y1: this.lane, y2: height }));
    for (const [from] of ends.slice(1)) plot.append(svg("line", { class: "edge", x1: this.x(from), x2: this.x(from), y1: 0, y2: height }));
    const { cards, dots } = this.place(plan.notes);
    this.el.classList.toggle("with-chords", this.showsChords);
    if (this.showsChords) for (const { points, doubtful } of tensionLine(this.host.chords()!, Math.max(0.5, 8 / scale))) plot.append(svg("path", { class: `chords${doubtful ? " doubtful" : ""}`, d: this.path(points.map((p) => p.value), points[0].at) }));
    const line = svg("path", { class: "story", d: this.path(plan.line) });
    plot.append(line);
    if (plan.line.every((v) => v === null)) plot.append(svg("text", { class: "invite", x: Math.min(width, this.scroller.clientWidth) / 2 + left, y: this.y(0.5) }, "Draw the line of your story here"));
    for (const { note, x } of cards) plot.append(svg("line", { class: `leader ${note.kind}`, x1: x, x2: x, y1: this.lane - 14, y2: this.noteY(note) }));
    for (const note of plan.notes) plot.append(svg("circle", { class: `dot ${note.kind}`, "data-note": note.id, cx: this.x(note.at), cy: this.noteY(note), r: dots.has(note) ? 9 : 6 }));
    if (plan.peak !== undefined) {
      const px = this.x(plan.peak), py = this.y(heightAt(plan.line, plan.peak) ?? 0.5), flip = px > width - 110;
      plot.append(svg("g", { class: "peak" }, svg("path", { d: `M${px} ${py}v-34h${flip ? -14 : 14}l${flip ? 5 : -5} 6l${flip ? -5 : 5} 6h${flip ? 14 : -14}` }), svg("circle", { cx: px, cy: py, r: 5 }), svg("text", { x: px + (flip ? -19 : 19), y: py - 23, "text-anchor": flip ? "end" : "start" }, "High point")));
    }
    plot.append(svg("line", { class: "now", y1: 0, y2: height, x1: -9, x2: -9 }), svg("circle", { class: "now-ball", r: 8, cx: -20, cy: 0 }));
    this.plot = plot;
    this.world.replaceChildren(plot, h("div", { class: "map-cards" }, ...cards.map(({ note, left: l, row }) => this.card(note, l, row))), this.sections(plan, ends), this.band(plan, ends), this.melody(song), this.words(song, plan, ends));
    this.tip.hidden = true;
    if (this.editing) this.placeEditor();
  }
  private noteY(n: PlanNote): number { return this.y(heightAt(this.host.plan().line, n.at) ?? 0.5); }

  /** A curve through the points of the line. Seen from afar, it takes fewer of them. */
  private path(line: (number | null)[], from = 0): string {
    const skip = Math.max(1, Math.floor((3 / this.scale()) * POINTS));
    let d = "", run: [number, number][] = [];
    const flush = (): void => {
      if (run.length === 1) d += `M${run[0]}h.1`;
      run.forEach((p, i) => {
        if (!i) { if (run.length > 1) d += `M${p[0].toFixed(1)} ${p[1].toFixed(1)}`; return; }
        const [a, b, c, e] = [run[i - 2] ?? run[i - 1], run[i - 1], p, run[i + 1] ?? p];
        d += `C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)} ${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)}`;
      });
      run = [];
    };
    line.forEach((v, i) => {
      if (v === null) { flush(); return; }
      if (i % skip === 0 || line[i + 1] == null || line[i - 1] == null) run.push([this.x(from + i / POINTS), this.y(v)]);
    });
    flush();
    return d;
  }

  /** Gives each note a free spot in the rows over the line. Where there is no room, only its dot is left, and it opens on a tap. */
  private place(notes: PlanNote[]): { cards: { note: PlanNote; x: number; left: number; row: number }[]; dots: Set<PlanNote> } {
    const width = this.x(this.host.song().length), ends = Array<number>(this.rows).fill(-CARD.gap), cards: { note: PlanNote; x: number; left: number; row: number }[] = [], dots = new Set<PlanNote>();
    for (const note of [...notes].sort((a, b) => a.at - b.at)) {
      const x = this.x(note.at), wanted = Math.max(0, Math.min(x - 20, width - CARD.width));
      if (!ends.length) { dots.add(note); continue; }
      let row = ends.findIndex((e) => e + CARD.gap <= wanted), left = wanted;
      // It may move aside a little, as long as it still stands over its place.
      if (row < 0) { row = ends.indexOf(Math.min(...ends)); left = ends[row] + CARD.gap; }
      if (left > x || left + CARD.width > width + 1) { dots.add(note); continue; }
      ends[row] = left + CARD.width;
      cards.push({ note, x, left, row });
    }
    return { cards, dots };
  }
  private card(note: PlanNote, left: number, row: number): HTMLElement {
    const el = h("button", { class: `card ${note.kind}`, type: "button", "data-note": note.id, "aria-label": `${KINDS[note.kind]} note: ${note.text}`, style: `left:${left}px;top:${this.lane - 14 - (row + 1) * (CARD.height + CARD.gap) + 8}px;width:${CARD.width}px;height:${CARD.height}px` }, h("span", {}, note.text));
    let from: { x: number; at: number } | null = null, dragged = false;
    el.addEventListener("pointerdown", (e) => { from = { x: e.clientX, at: note.at }; dragged = false; el.setPointerCapture(e.pointerId); });
    el.addEventListener("pointermove", (e) => { if (from && (dragged ||= Math.abs(e.clientX - from.x) > TAP)) el.style.translate = `${e.clientX - from.x}px 0`; });
    el.addEventListener("pointercancel", () => { from = null; el.style.translate = ""; });
    el.addEventListener("pointerup", (e) => {
      if (!from || !dragged) { from = null; return; }
      const at = this.near(from.at + (e.clientX - from.x) / this.scale());
      from = null;
      this.change((p) => { p.notes.find((n) => n.id === note.id)!.at = at; }, false);
    });
    el.addEventListener("click", () => { if (!dragged) this.edit(note.id); });
    return el;
  }
  /** The start of the nearest note of the melody, when one is close by. */
  private near(at: number): number {
    const song = this.host.song(), n = song.notes.reduce<number | null>((b, x) => (b === null || Math.abs(x.at - at) < Math.abs(b - at) ? x.at : b), null);
    return Math.max(0, Math.min(song.length, n !== null && Math.abs(n - at) < Math.max(0.5, 8 / this.scale()) ? n : Math.round(at * POINTS) / POINTS));
  }

  private sections(plan: Plan, ends: (readonly [number, number])[]): HTMLElement {
    const parts = plan.sections.map((s, i) => {
      const width = this.x(ends[i][1] - ends[i][0]), title = sectionTitle(plan.sections, i), told = this.told(plan, i);
      // Where the icons have no room, the section itself tells it.
      const icons = this.layout.band ? [] : told.slice(0, Math.max(0, Math.floor((width - 24) / ICON))), space = icons.length * ICON;
      const left = this.x(ends[i][0]);
      return [h("button", { type: "button", class: `letter-${s.letter}`, "aria-label": `${title}, ${s.letter}`, title: [title, ...told.map((k) => `${TOLD[k].icon} ${s[k]}`)].join("\n"), "aria-pressed": String(this.tab === "section" && this.section === i), style: `left:${left}px;width:${width}px;padding-right:${space + 8}px`, onclick: () => { this.section = i; this.tab = "section"; this.draw(); this.reveal(); } }, h("b", {}, s.letter), width - space > 74 && s.name && h("span", {}, s.name)),
        icons.length > 0 && h("div", { class: "told", style: `left:${left}px;width:${width - 2}px` }, h("div", {}, ...icons.map((k) => this.icon(plan, i, k))))] as const;
    });
    return h("div", { class: "map-bar" }, h("div", { class: "map-sections" }, ...parts.map(([part]) => part)), ...parts.map(([, icons]) => icons));
  }
  private icon(plan: Plan, i: number, kind: Told): HTMLElement {
    const text = plan.sections[i][kind]!, el = h("button", { type: "button", "aria-label": `${sectionTitle(plan.sections, i)}. ${TOLD[kind].label}: ${text}` }, TOLD[kind].icon);
    const show = (): void => {
      this.tip.replaceChildren(h("b", {}, `${TOLD[kind].icon} ${TOLD[kind].label}`), h("p", {}, text));
      this.tip.hidden = false;
      const stage = this.scroller.getBoundingClientRect(), at = el.getBoundingClientRect(), width = this.tip.offsetWidth;
      this.tip.style.left = `${Math.max(8, Math.min(stage.width - width - 8, at.right - stage.left - width + 6))}px`;
      this.tip.style.top = `${Math.max(8, at.top - stage.top - this.tip.offsetHeight - 8)}px`;
    };
    const hide = (): void => { this.tip.hidden = true; };
    el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") show(); });
    el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hide(); });
    el.addEventListener("focus", () => { if (el.matches(":focus-visible")) show(); });
    el.addEventListener("blur", hide);
    // A finger can't hover, so a tap shows the text. With the mouse or the keyboard it goes to where the text is written.
    el.addEventListener("click", (e) => { if ((e as PointerEvent).pointerType === "touch") show(); else this.openText(i, kind); });
    return el;
  }
  /** In a narrow window the panel lies under the map, so it is brought up far enough to be read. */
  private reveal(): void {
    const top = this.panel.getBoundingClientRect().top, below = top - innerHeight * 0.45;
    if (below > 0 && this.panel.getBoundingClientRect().left < this.el.getBoundingClientRect().right) window.scrollBy({ top: below, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  private openText(i: number, kind: Told): void {
    this.section = i;
    this.tab = "section";
    this.draw();
    this.panel.querySelector<HTMLElement>(`#map-${kind}`)?.focus();
  }
  /** What is written about each section, under it. */
  private band(plan: Plan, ends: (readonly [number, number])[]): HTMLElement | string {
    const { band } = this.layout;
    if (!band) return "";
    return h("div", { class: "map-band", style: `height:${band}px` }, ...plan.sections.map((s, i) => {
      const told = this.told(plan, i), width = this.x(ends[i][1] - ends[i][0]) - 4, lines = Math.max(1, Math.floor((band - 4 - told.length * 8) / 17 / Math.max(1, told.length)));
      return h("div", { style: `left:${this.x(ends[i][0]) + 1}px;width:${width}px` }, h("div", { style: `width:${Math.min(width, this.scroller.clientWidth - 12, 560)}px` }, ...told.map((k) =>
        h("button", { type: "button", class: k, title: s[k], "aria-label": `${sectionTitle(plan.sections, i)}. ${TOLD[k].label}: ${s[k]}`, onclick: () => this.openText(i, k) }, h("span", { style: `-webkit-line-clamp:${lines}` }, `${TOLD[k].icon} ${s[k]}`)))));
    }));
  }

  /** The melody on five lines. The length of a note is as long as it sounds, so it fits the words and the line at any size. */
  private melody(song: Melody): HTMLElement {
    const height = this.layout.melody, width = Math.max(1, this.x(song.length)), steps = song.notes.map((n) => n.step), low = Math.min(...steps), high = Math.max(...steps), gap = Math.min(5 * Math.max(1, height / 78), (height - 14) / Math.max(1, high - low)), middle = (low + high) / 2;
    const y = (step: number): number => height / 2 - (step - middle) * gap;
    // The lines of the staff that the singers read: E3 to F4 for the lead, whose clef sounds an octave lower.
    const staff = [23, 25, 27, 29, 31].map((s) => svg("line", { class: "staff", x1: 0, x2: width, y1: y(s), y2: y(s) }));
    const el = svg("svg", { width, height, role: "img", "aria-label": "The melody" }, ...staff, ...song.notes.map((n) => svg("rect", { class: "tone", x: this.x(n.at), y: y(n.step) - gap, width: Math.max(1.5, this.x(n.length) - (this.scale() > 12 ? 2 : 0.5)), height: gap * 2, rx: Math.min(gap, 3) })));
    return h("div", { class: "map-melody", style: `height:${height}px`, title: "Click to hear the song from here", onclick: ((e: MouseEvent) => this.host.hear(this.phraseAt(this.at(e.clientX)))) as EventListener }, el);
  }
  private phraseAt(at: number): number { return this.host.song().phrases.findLast((p) => p.from <= at + 0.01)?.from ?? 0; }

  private words(song: Melody, plan: Plan, ends: (readonly [number, number])[]): HTMLElement {
    const scale = this.scale(), hooked = (from: number): boolean => plan.hooks.some((x) => Math.abs(x - from) < 0.01), room = this.layout.words - 14;
    if (scale >= SYLLABLES) {
      let end = -9;
      const ruler = document.createElement("canvas").getContext("2d");
      if (ruler) ruler.font = `16px ${getComputedStyle(this.el).fontFamily}`;
      return h("div", { class: "map-words near", style: `height:${this.layout.words}px` }, ...song.notes.flatMap((n) => {
        if (!n.word) return [];
        const left = Math.max(this.x(n.at), end + (n.word === "-" ? 0 : 5));
        end = left + (ruler?.measureText(n.word).width ?? n.word.length * 8);
        return [h("span", { class: hooked(this.phraseAt(n.at)) ? "hook" : "", style: `left:${left}px` }, n.word)];
      }));
    }
    const phrases = song.phrases, usual = phrases.map((p) => this.x(p.to - p.from)).sort((a, b) => a - b)[Math.floor(phrases.length / 3)] ?? 0;
    const lines = Math.max(1, Math.floor(room / 18)), box = (from: number, to: number, ...inside: (Node | string)[]): HTMLElement => h("p", { style: `left:${this.x(from) + 3}px;width:${Math.max(8, this.x(to - from) - 9)}px;-webkit-line-clamp:${lines}` }, ...inside);
    if (usual >= PHRASE_WIDTH) return h("div", { class: "map-words", style: `height:${this.layout.words}px` }, ...phrases.map((p) => box(p.from, p.to, h("span", { class: hooked(p.from) ? "hook" : "" }, p.words))));
    return h("div", { class: "map-words far", style: `height:${this.layout.words}px` }, ...ends.map(([from, to]) => box(from, to, ...phrases.filter((p) => p.from >= from - 0.01 && p.from < to - 0.01).flatMap((p) => [h("span", { class: hooked(p.from) ? "hook" : "" }, p.words), " "]))));
  }

  // ---- Drawing with a finger, a pen or the mouse

  private gestures(): void {
    const fingers = new Map<number, { x: number; y: number }>();
    let last: [number, number] | null = null, from: { x: number; y: number; note: string | null } | null = null, reach: [number, number] = [0, 0], before: Plan | null = null, pinch: { apart: number; middle: number; scale: number } | null = null, edge = 0;
    const measure = (): { apart: number; middle: number } => { const [a, b] = [...fingers.values()]; return { apart: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), middle: (a.x + b.x) / 2 }; };
    const line = (): void => { this.plot?.querySelector(".story")?.setAttribute("d", this.path(this.host.plan().line)); this.plot?.querySelector(".invite")?.remove(); };
    const go = (x: number, y: number): void => {
      const to: [number, number] = [this.at(x), this.value(y)], plan = this.host.plan();
      stroke(plan.line, last ?? to, to);
      last = to;
      reach = [Math.min(reach[0], to[0]), Math.max(reach[1], to[0])];
      line();
    };
    /** Near the edge the map moves on under the finger, so one stroke can go through the whole song. */
    const push = (): void => {
      const p = [...fingers.values()][0], box = this.scroller.getBoundingClientRect();
      if (!before || !p) return;
      const by = p.x > box.right - 36 ? 1 : p.x < box.left + 36 ? -1 : 0, was = this.scroller.scrollLeft;
      if (by) { this.scroller.scrollLeft += by * 7; if (this.scroller.scrollLeft !== was) go(p.x, p.y); }
      edge = requestAnimationFrame(push);
    };
    const stop = (): void => { cancelAnimationFrame(edge); last = null; from = null; before = null; };
    this.world.addEventListener("pointerdown", (e) => {
      const target = e.target as Element;
      if (!target.closest(".map-plot") || e.button) return;
      e.preventDefault();
      this.closeEditor();
      this.scroller.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 1) { from = { x: e.clientX, y: e.clientY, note: target.getAttribute("data-note") }; return; }
      // The second finger makes it a pinch, and takes back what the first one drew on its way.
      if (before) { this.host.keep(before); this.done.pop(); }
      stop();
      this.drawWorld();
      pinch = { ...measure(), scale: this.scale() };
    });
    this.scroller.addEventListener("pointermove", (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && fingers.size > 1) {
        const now = measure();
        this.scroller.scrollLeft -= now.middle - pinch.middle;
        pinch.middle = now.middle;
        this.zoomTo(pinch.scale * (now.apart / pinch.apart), now.middle);
        return;
      }
      if (!from) return;
      if (!before) {
        if (this.marking || this.placing || Math.hypot(e.clientX - from.x, e.clientY - from.y) <= TAP) return;
        before = this.host.plan();
        this.done.push(before);
        this.undone = [];
        this.host.keep(structuredClone(before));
        const start = this.at(from.x);
        reach = [start, start];
        go(from.x, from.y);
        edge = requestAnimationFrame(push);
      }
      for (const p of e.getCoalescedEvents?.() ?? [e]) go(p.clientX, p.clientY);
    });
    const up = (e: PointerEvent): void => {
      if (!fingers.delete(e.pointerId)) return;
      if (pinch) { if (!fingers.size) pinch = null; return; }
      const [tap, drawn] = [from, before];
      stop();
      if (drawn) {
        const plan = structuredClone(this.host.plan());
        smooth(plan.line, reach[0], reach[1], 9 / this.scale());
        this.host.keep(plan);
        this.draw();
      } else if (tap && e.type === "pointerup") this.tapped(this.at(e.clientX), tap.note);
    };
    this.scroller.addEventListener("pointerup", up);
    this.scroller.addEventListener("pointercancel", up);
  }

  private tapped(at: number, note: string | null): void {
    if (this.marking) { this.marking = false; this.change((p) => { p.peak = this.near(at); }); return; }
    if (this.placing) { const word = this.placing; this.placing = null; this.write(this.near(at), word); this.drawTools(); return; }
    if (note) this.edit(note); else this.write(this.near(at));
  }
  private write(place: number, words = ""): void {
    const id = `n${Math.max(0, ...this.host.plan().notes.map((n) => Number(/^n(\d+)$/.exec(n.id)?.[1] ?? 0))) + 1}`;
    this.change((p) => { p.notes.push({ id, at: place, kind: "story", text: words }); }, false);
    this.edit(id);
  }

  // ---- Writing a note

  private edit(id: string): void {
    this.closeEditor();
    const note = this.host.plan().notes.find((n) => n.id === id);
    if (!note) return;
    this.editing = id;
    const was = note.text, text = h("textarea", { id: "map-note", rows: 3, maxlength: 2000, "aria-label": "Note", oninput: () => { set((n) => { n.text = text.value; }); } });
    text.value = note.text;
    let first = true;
    const set = (make: (n: PlanNote) => void): void => {
      const plan = structuredClone(this.host.plan()), n = plan.notes.find((x) => x.id === id);
      if (!n) return;
      // All the typing in one note is undone at once. A new note was already remembered when it was made.
      if (first && was) { this.done.push(this.host.plan()); this.undone = []; }
      first = false;
      make(n);
      this.host.keep(plan);
      this.drawWorld();
    };
    const kinds = (Object.keys(KINDS) as Kind[]).map((k) => h("button", { type: "button", class: k, "aria-pressed": String(k === note.kind), onclick: () => { set((n) => { n.kind = k; }); kinds.forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains(k)))); quick.hidden = k !== "singing"; feeling.hidden = k !== "story"; text.placeholder = asks[k]; text.focus(); } }, KINDS[k]));
    const asks: Record<Kind, string> = { story: "What do you feel here? What do you see? What do you want the audience to know?", singing: "How do you sing it here?" };
    const quick = h("div", { class: "row quick", hidden: note.kind !== "singing" }, ...QUICK.map((w) => h("button", { type: "button", class: "small", onclick: () => { text.value = withWord(text.value, w); set((n) => { n.text = text.value; }); text.focus(); } }, w)));
    this.addWord = (word) => { text.value = withWord(text.value, word); set((n) => { n.text = text.value; }); text.focus(); };
    const feeling = wheelButton(() => this.findWord(), "map-feeling");
    feeling.hidden = note.kind !== "story";
    text.placeholder = asks[note.kind];
    const words = wordsIn(this.host.song(), this.phraseAt(note.at), this.host.song().phrases.find((p) => p.from > note.at + 0.01)?.from ?? this.host.song().length);
    this.editor.replaceChildren(words ? h("p", { class: "at" }, `“${words}”`) : "", h("div", { class: "kinds", role: "group", "aria-label": "What the note is about" }, ...kinds), text, quick, feeling,
      h("div", { class: "row" }, h("button", { class: "strong", id: "map-note-done" }, "Done"), h("button", { type: "button", class: "small", onclick: () => { this.editing = null; this.editor.hidden = true; if (was) this.change((p) => { p.notes = p.notes.filter((n) => n.id !== id); }, false); else this.drop(id); } }, "Delete")));
    this.editor.hidden = false;
    this.placeEditor();
    text.focus();
  }
  private placeEditor(): void {
    const note = this.host.plan().notes.find((n) => n.id === this.editing);
    if (!note) return;
    const stage = this.scroller.clientWidth, x = this.x(note.at) - this.scroller.scrollLeft, width = Math.min(320, stage - 16), y = this.noteY(note);
    this.editor.style.width = `${width}px`;
    this.editor.style.left = `${Math.max(8, Math.min(stage - width - 8, x - width / 2))}px`;
    const tall = this.editor.offsetHeight;
    this.editor.style.top = `${Math.max(8, Math.min(this.height - tall - 8, y + 18 + tall > this.height ? y - tall - 18 : y + 18))}px`;
  }
  private drop(id: string): void {
    const plan = structuredClone(this.host.plan());
    plan.notes = plan.notes.filter((n) => n.id !== id);
    this.done.pop();
    this.host.keep(plan);
    this.drawTools();
    this.drawWorld();
  }
  /** A note without words is not kept. */
  closeEditor(): void {
    const id = this.editing, note = this.host.plan().notes.find((n) => n.id === id);
    this.editing = null;
    this.editor.hidden = true;
    if (id && note && !note.text.trim()) this.drop(id); else if (id) this.drawTools();
  }

  // ---- The panel

  private field(label: string, value: string, set: (p: Plan, text: string) => void, id: string, rows = 2, feelings = false): HTMLElement {
    const box = h("textarea", { id, rows, maxlength: 2000, onchange: () => this.change((p) => set(p, box.value.trim()), "soon") });
    box.value = value;
    return h("div", { class: "map-field" }, h("label", { for: id }, label), box,
      feelings && wheelButton(() => openWheel(this.panel, (word) => this.change((p) => set(p, withWord(box.value, word))))));
  }

  /** Leaving a field by pressing a button must not replace that button before it is let go, so the panel waits. */
  private drawPanel(): void {
    this.late = this.pressing;
    if (this.late) return;
    const plan = this.host.plan(), body = this.panel.querySelector(".body")?.scrollTop ?? 0, same = this.panel.dataset.tab === `${this.tab}${this.tab === "section" ? this.section : ""}`, focus = this.panel.contains(document.activeElement) ? document.activeElement!.id : "", caret = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement.selectionStart : null;
    this.section = Math.min(this.section, plan.sections.length - 1);
    const tab = (id: "steps" | "section", words: string): HTMLElement => h("button", { type: "button", role: "tab", id: `map-${id}`, "aria-selected": String(this.tab === id), onclick: () => { this.tab = id; this.draw(); } }, words);
    this.panel.dataset.tab = `${this.tab}${this.tab === "section" ? this.section : ""}`;
    this.panel.replaceChildren(h("div", { class: "ways", role: "tablist", "aria-label": "Interpretive plan" }, tab("steps", "Seven steps"), tab("section", "By section")),
      h("div", { class: "body", role: "tabpanel" }, ...(this.tab === "steps" ? this.steps(plan) : this.sectionView(plan))));
    if (same) this.panel.querySelector(".body")!.scrollTop = body;
    const next = focus ? document.getElementById(focus) : null;
    next?.focus({ preventScroll: true });
    if (caret !== null && next instanceof HTMLTextAreaElement) next.setSelectionRange(caret, caret);
  }

  private steps(plan: Plan): HTMLElement[] {
    const all = plan.sections, back = all.flatMap((_, i) => (sameLetter(all, i) < i ? [i] : [])), drawn = plan.line.filter((v) => v !== null).length / plan.line.length;
    const lead = (id: "story" | "beat", title: string, words: string): HTMLElement => h("button", { type: "button", class: "choice", "aria-pressed": String(plan.leads === id), onclick: () => this.change((p) => { if (p.leads === id) delete p.leads; else p.leads = id; }) }, h("strong", {}, title), h("span", {}, words));
    const steps: [string, boolean, (Node | string)[], string][] = [
      ["Find the sections", plan.hooks.length > 0, [
        h("p", { class: "form", "aria-label": `Song form: ${all.map((s) => s.letter).join(" ")}` }, ...all.map((s) => h("b", { class: `letter-${s.letter}` }, s.letter))),
        h("p", {}, "The letters follow the melody, not the words: verses with the same tune share a letter, and their names tell them apart. This is the app's first suggestion. Tap a section under the line to rename it, divide it or join it, and to mark the hook. There is no single right answer: use what helps you."),
      ], "Liz Garnett, “Song Maps”"],
      ["What leads the song?", Boolean(plan.leads), [h("div", { class: "choices" }, lead("story", "The story", "The words lead, and the tempo can bend with them."), lead("beat", "The beat", "The rhythm leads, and the tempo stays steady."))], "“Directing a Barbershop Chorus”, 10.1 to 10.4"],
      ["Tell the story", Boolean(plan.story) || all.some((s) => s.happens), [h("p", {}, "Read the words aloud together first, without the music."), this.field("The whole story in a sentence or two", plan.story ?? "", (p, t) => { if (t) p.story = t; else delete p.story; }, "map-story", 3, true),
        ...all.map((s, i) => this.field(`${sectionTitle(all, i)}: what happens here?`, s.happens ?? "", (p, t) => { if (t) p.sections[i].happens = t; else delete p.sections[i].happens; }, `map-happens-${i}`, 1))], "“Directing a Barbershop Chorus”, 10.2"],
      ["Choose the high point", plan.peak !== undefined, [h("p", {}, "Where does everything lead to? It need not be the end of the song or the loudest place."), h("div", { class: "row" }, h("button", { type: "button", class: "small", onclick: () => { this.marking = true; this.drawTools(); } }, plan.peak === undefined ? "Mark it on the map" : "Move it"), plan.peak !== undefined && h("button", { type: "button", class: "small", onclick: () => this.change((p) => { delete p.peak; }) }, "Take it away")),
        ...(plan.peak === undefined ? [] : [h("p", { class: "at" }, `“${wordsIn(this.host.song(), this.phraseAt(plan.peak), this.host.song().phrases.find((p) => p.from > plan.peak! + 0.01)?.from ?? this.host.song().length)}”`)])], "“Directing a Barbershop Chorus”, 10.2"],
      ["Make each return new", back.length > 0 && back.every((i) => all[i].change), back.length ? [h("p", {}, "When a melody comes back, the listener knows it already. What has changed in the story, and how will we hear it?"),
        ...back.map((i) => this.field(`${sectionTitle(all, i)}: what is new?`, all[i].change ?? "", (p, t) => { if (t) p.sections[i].change = t; else delete p.sections[i].change; }, `map-change-${i}`, 1))] : [h("p", {}, "No section comes back in this song.")], "Barbershop Harmony Society, Contest and Judging Handbook, Musicality"],
      ["Draw the line", drawn > 0.8, [h("p", {}, "Play the song and draw how the feeling rises and falls. Draw over any part of it to change it."), h("div", { class: "row" }, h("button", { type: "button", class: "small", onclick: () => this.host.hear(0) }, "Play from the start"), drawn > 0 && h("button", { type: "button", class: "small", onclick: () => this.change((p) => { p.line.fill(null); }) }, "Erase the line"))], ""],
      ["Write what it means", plan.notes.length > 0, [h("p", {}, "Tap where the line moves. A yellow note is about the story, and a blue one about how you sing it. Agree on what your voices and your faces do there."),
        plan.notes.length ? h("ul", { class: "map-list" }, ...[...plan.notes].sort((a, b) => a.at - b.at).map((n) => h("li", {}, h("button", { type: "button", class: n.kind, onclick: () => { this.scroller.scrollLeft = this.x(n.at) - this.scroller.clientWidth / 2; this.edit(n.id); } }, h("small", {}, `“${wordsIn(this.host.song(), n.at, n.at + 5)}…”`), n.text)))) : ""], "“Directing a Barbershop Chorus”, 10.2"],
    ];
    return steps.map(([title, done, inside, source], i) => {
      const el = h("details", { class: `plan-step${done ? " ready" : ""}`, open: this.open === i }, h("summary", {}, h("i", { "aria-hidden": "true" }, done ? "✓" : `${i + 1}`), h("span", {}, title), done && h("span", { class: "visually-hidden" }, "done")), h("div", {}, ...inside, source && h("p", { class: "source" }, `After ${source}`)));
      el.addEventListener("toggle", () => { if (el.open) { this.open = i; this.panel.querySelectorAll("details.plan-step").forEach((o) => { if (o !== el) o.removeAttribute("open"); }); } else if (this.open === i) this.open = -1; });
      return el;
    });
  }

  private sectionView(plan: Plan): HTMLElement[] {
    const i = this.section, s = plan.sections[i], song = this.host.song(), end = plan.sections[i + 1]?.at ?? song.length, first = sameLetter(plan.sections, i);
    const name = h("input", { id: "map-name", type: "text", maxlength: 60, placeholder: "Verse, Chorus, Bridge, Tag", list: "map-names", autocomplete: "off", onchange: () => this.change((p) => { p.sections[i].name = name.value.trim(); }, "soon") });
    name.value = s.name;
    const letters = [...new Set([...plan.sections.map((x) => x.letter), "A", "B", "C", "D"])].sort(), next = String.fromCharCode(Math.max(...plan.sections.map((x) => x.letter.charCodeAt(0))) + 1);
    const letter = h("select", { id: "map-letter", onchange: () => this.change((p) => { p.sections[i].letter = letter.value; }) }, ...[...new Set([...letters, ...(next <= "Z" ? [next] : [])])].sort().map((l) => h("option", { value: l, selected: l === s.letter }, l)));
    const phrases = song.phrases.filter((p) => p.from >= s.at - 0.01 && p.from < end - 0.01);
    return [
      h("div", { class: "row map-turn" }, h("button", { type: "button", class: "small", disabled: !i, "aria-label": "Section before", onclick: () => { this.section--; this.draw(); } }, "‹"), h("h2", {}, sectionTitle(plan.sections, i)), h("button", { type: "button", class: "small", disabled: i === plan.sections.length - 1, "aria-label": "Section after", onclick: () => { this.section++; this.draw(); } }, "›"), h("button", { type: "button", class: "small", onclick: () => this.host.hear(s.at) }, "Hear it")),
      h("div", { class: "row map-names" }, h("label", { for: "map-name" }, "Name"), name, h("label", { for: "map-letter" }, "Melody"), letter, h("datalist", { id: "map-names" }, ...["Intro", "Verse", "Chorus", "Bridge", "Interlude", "Reprise", "Tag"].map((x) => h("option", { value: x })))),
      this.field("What happens in the story here?", s.happens ?? "", (p, t) => { if (t) p.sections[i].happens = t; else delete p.sections[i].happens; }, "map-happens", 2, true),
      ...(first < i ? [this.field(`What is new since ${sectionTitle(plan.sections, first)}?`, s.change ?? "", (p, t) => { if (t) p.sections[i].change = t; else delete p.sections[i].change; }, "map-change")] : []),
      h("h3", {}, "Phrases"),
      h("ul", { class: "map-phrases" }, ...phrases.map((p, k) => {
        const hook = plan.hooks.some((x) => Math.abs(x - p.from) < 0.01);
        return h("li", {}, h("span", { class: hook ? "hook" : "" }, p.words || "(no words)"), h("div", { class: "row" }, h("button", { type: "button", class: "small", "aria-pressed": String(hook), onclick: () => this.change((q) => { q.hooks = hook ? q.hooks.filter((x) => Math.abs(x - p.from) >= 0.01) : [...q.hooks, p.from].sort((a, b) => a - b); }) }, "Hook"),
          k > 0 && h("button", { type: "button", class: "small", onclick: () => this.change((q) => { q.sections.splice(i + 1, 0, { at: p.from, letter: next <= "Z" ? next : "Z", name: "" }); }) }, "Start a new section here")));
      })),
      h("div", { class: "row" }, h("button", { type: "button", class: "small", onclick: () => { this.scroller.scrollLeft = this.x(s.at) - 40; this.write(s.at); } }, "Write a note here"), i > 0 && h("button", { type: "button", class: "small", onclick: () => this.change((p) => {
        const [gone] = p.sections.splice(i, 1), into = p.sections[i - 1];
        for (const k of ["happens", "change"] as const) if (gone[k]) into[k] = [into[k], gone[k]].filter(Boolean).join(" ");
        this.section = i - 1;
      }) }, `Join with ${sectionTitle(plan.sections, i - 1)}`)),
    ];
  }

  // ---- While the music plays

  private follow(): void {
    cancelAnimationFrame(this.following);
    const step = (): void => {
      const at = this.host.now(), line = this.plot?.querySelector(".now"), ball = this.plot?.querySelector(".now-ball");
      if (line && ball) {
        const x = at === null ? -20 : this.x(at);
        line.setAttribute("x1", String(x)); line.setAttribute("x2", String(x));
        ball.setAttribute("cx", String(x)); ball.setAttribute("cy", String(at === null ? -20 : this.y(heightAt(this.host.plan().line, at) ?? 0)));
        const view = this.scroller.clientWidth, seen = x - this.scroller.scrollLeft;
        if (at !== null && !this.editing && (seen > view * 0.85 || seen < 0)) this.scroller.scrollTo({ left: x - view * 0.2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
      this.following = requestAnimationFrame(step);
    };
    step();
  }
}
