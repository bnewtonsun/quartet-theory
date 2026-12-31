/** The "Notes" tab: for each singer the range, the landmarks of the part, and the notes that people write for themselves. */
import { h } from "./dom.ts";
import { midiOf, parsePitch, pretty } from "./pitch.ts";

export interface Landmark { kind: string; noteIds: string[]; from: string; to: string; again: { from: string; to: string }[]; message: string; why: string; tip: string }
/** What the analyzer finds out about one singer's part. `low` and `high` hold most of the singing. */
export interface PartNotes { voice: string; lowest: string; highest: string; low: string; high: string; landmarks: Landmark[] }

/** A note by a person. Without `measureId` it is about the whole song. */
export interface OwnNote { id: string; voice: string; measureId?: string; text: string }
/** Where a project keeps them, as contract/schemas/notes.schema.json describes. */
export const NOTES = "viewer/notes.json";
interface NotesFile { contractVersion: string; notes: OwnNote[] }

export function readNotes(bytes: Uint8Array | undefined): OwnNote[] {
  if (!bytes) return [];
  try {
    const { notes } = JSON.parse(new TextDecoder().decode(bytes)) as NotesFile;
    return notes.filter((n) => typeof n.id === "string" && typeof n.voice === "string" && typeof n.text === "string");
  } catch { console.error("The notes in this project are damaged and were left out."); return []; }
}
export const writeNotes = (notes: OwnNote[]): Uint8Array => new TextEncoder().encode(`${JSON.stringify({ contractVersion: "0.27", notes } satisfies NotesFile, null, 1)}\n`);

/** A place in the music: the notes to outline, or whole measures of one singer. */
export interface Spot { key: string; voice: string; noteIds: string[]; from: string; to: string }

export interface NotesHost {
  voices(): { id: string; name: string }[];
  /** Null when the notes of a singer are not known. */
  part(voice: string): PartNotes | null;
  /** The number that is printed at a measure, or "" when the song has no such measure. */
  measureName(measureId: string): string;
  /** The measure with this printed number. */
  measureNumbered(number: string): string | null;
  own(): OwnNote[];
  keep(notes: OwnNote[]): void;
  /** Shows a place in the music, larger and outlined, or lets go of it. */
  show(spot: Spot | null): void;
  /** Plays these measures. */
  hear(from: string, to: string): void;
  /** Makes names such as Bb look as in print. */
  words(text: string): string;
  redraw(): void;
}

const saved = (): string | null => { try { return localStorage.getItem("barbershop.notesVoice"); } catch { return null; } };

export class NotesTab {
  private readonly host: NotesHost;
  private voice = saved() ?? "L";
  private fixed = false;
  private chosen: string | null = null;
  /** What is being typed, so that nothing is lost when the panel is drawn again. */
  private draft = { text: "", measure: "" };
  private editing: string | null = null;
  private deleted: { note: OwnNote; at: number } | null = null;
  private trouble = "";

  constructor(host: NotesHost) { this.host = host; }

  /** With a part, the tab is about that part alone. Null brings the choice of parts back. */
  simplify(voice: string | null): void {
    this.fixed = voice !== null;
    if (voice === null || voice === this.voice) return;
    this.voice = voice; this.chosen = null; this.clear(); this.deleted = null;
    try { localStorage.setItem("barbershop.notesVoice", voice); } catch { /* It lasts for this visit only. */ }
  }

  /** Forgets what belonged to the song before. */
  opened(): void { this.chosen = null; this.clear(); this.deleted = null; }

  /** The tab was left, so nothing is outlined any more. */
  left(): void { this.chosen = null; }

  private clear(): void { this.draft = { text: "", measure: "" }; this.editing = null; this.trouble = ""; }

  private choose(spot: Spot): void {
    const again = this.chosen === spot.key;
    this.chosen = again ? null : spot.key;
    this.host.show(again ? null : spot);
    this.host.redraw();
  }

  private place(from: string, to: string): string {
    const [a, b] = [this.host.measureName(from), this.host.measureName(to)];
    return a === b ? a : `${a} to ${b}`;
  }

  /** One entry of a list. Clicking its words goes to the place. */
  private entry(spot: Spot | null, title: string, more: string, words: string, buttons: (HTMLElement | false)[], notes: [string, string][] = []): HTMLElement {
    const inside = [h("strong", {}, title, more && h("small", {}, more)), h("span", {}, words), ...notes.map(([name, text]) => h("span", { class: "why" }, h("b", {}, `${name}: `), text))];
    return h("li", { class: `spot-entry${spot && spot.key === this.chosen ? " chosen" : ""}` },
      spot ? h("button", { class: "go", "aria-pressed": String(spot.key === this.chosen), onclick: () => this.choose(spot) }, ...inside) : h("div", { class: "go" }, ...inside),
      h("div", { class: "row" }, ...buttons));
  }

  view(): Node[] {
    const voices = this.host.voices();
    if (!voices.some((v) => v.id === this.voice)) this.voice = voices[0]?.id ?? "";
    const name = voices.find((v) => v.id === this.voice)?.name ?? "", part = this.host.part(this.voice);
    const turn = (id: string): void => {
      this.voice = id; this.chosen = null; this.clear(); this.deleted = null;
      try { localStorage.setItem("barbershop.notesVoice", id); } catch { /* It lasts for this visit only. */ }
      this.host.show(null);
      this.host.redraw();
      document.getElementById(`notes-${id}`)?.focus();
    };
    const step = (e: KeyboardEvent): void => {
      if (!/^Arrow(Left|Right)$/.test(e.key)) return;
      const at = voices.findIndex((v) => v.id === this.voice);
      turn(voices[(at + (e.key === "ArrowRight" ? 1 : voices.length - 1)) % voices.length].id);
    };
    return [
      ...(this.fixed ? [] : [h("div", { class: "ways", role: "tablist", "aria-label": "Whose part" }, ...voices.map((v) => h("button", { role: "tab", id: `notes-${v.id}`, "aria-selected": String(v.id === this.voice), tabindex: v.id === this.voice ? 0 : -1, onclick: () => turn(v.id), onkeydown: step as EventListener }, v.name)))]),
      ...(part ? [h("h2", {}, "Range"), this.range(part), h("h2", {}, "Landmarks"), this.landmarks(part)] : [h("p", { class: "hint" }, "This singer has no notes in the music.")]),
      h("h2", {}, "My notes"), ...this.mine(name),
    ];
  }

  private range(part: PartNotes): HTMLElement {
    // All singers share one scale, so that the parts can be compared.
    const all = this.host.voices().flatMap((v) => { const p = this.host.part(v.id); return p ? [p.lowest, p.highest] : []; }).map((p) => midiOf(parsePitch(p)));
    const low = Math.min(...all) - 1, high = Math.max(...all) + 1, place = (midi: number): number => ((midi - low) / (high - low)) * 100, at = (pitch: string): number => place(midiOf(parsePitch(pitch)));
    const bar = (kind: string, from: string, to: string): HTMLElement => h("i", { class: kind, style: `left:${at(from)}%;width:${Math.max(1, at(to) - at(from))}%` });
    // Labels of a very small range stand to the left and right of it, so that they don't cover each other.
    const [least, most] = [part.lowest, part.highest].map((p) => midiOf(parsePitch(p))), close = most - least < 5;
    const end = (pitch: string, side: string): HTMLElement => h("b", { class: close && most > least ? side : "", style: `left:${at(pitch)}%` }, pretty(pitch));
    // A tick for every half step, and a longer one with its name for every C, where a new octave begins.
    const ticks = Array.from({ length: high - low + 1 }, (_, i) => low + i).map((midi) => h("i", { class: midi % 12 ? "" : "octave", style: `left:${place(midi)}%` }, midi % 12 ? "" : `C${midi / 12 - 1}`));
    return h("div", { class: "range" },
      h("div", { class: "range-picture", "aria-hidden": "true" },
        h("div", { class: "range-ends" }, end(part.lowest, "before"), most > least && end(part.highest, "after")),
        h("div", { class: "range-bar" }, bar("whole-range", part.lowest, part.highest), bar("usual", part.low, part.high)),
        h("div", { class: "range-ticks" }, ...ticks)),
      h("p", {}, "From ", h("strong", {}, pretty(part.lowest)), " to ", h("strong", {}, pretty(part.highest)), `, and mostly between ${pretty(part.low)} and ${pretty(part.high)}.`));
  }

  private landmarks(part: PartNotes): HTMLElement {
    if (!part.landmarks.length) return h("p", { class: "hint" }, "This part moves smoothly from start to end.");
    return h("ul", { class: "spots" }, ...part.landmarks.map((l, i) => {
      const where = this.place(l.from, l.to), also = l.again.map((a) => this.place(a.from, a.to));
      return this.entry({ key: `landmark-${part.voice}-${i}`, voice: part.voice, noteIds: l.noteIds, from: l.from, to: l.to }, `${where.includes(" ") ? "Measures" : "Measure"} ${where}`, also.length ? `also ${also.join(", ")}` : "",
        this.host.words(l.message), [h("button", { class: "small", "aria-label": `Hear measure ${where}`, onclick: () => this.host.hear(l.from, l.to) }, "Hear it")], [["Why", this.host.words(l.why)], ["Tip", l.tip]]);
    }));
  }

  private mine(name: string): Node[] {
    const all = this.host.own(), order = (n: OwnNote): number => (n.measureId && this.host.measureName(n.measureId) ? Number.parseFloat(this.host.measureName(n.measureId)) || 0 : -1);
    const mine = all.filter((n) => n.voice === this.voice).sort((a, b) => order(a) - order(b));
    const list = mine.map((n) => {
      const number = n.measureId ? this.host.measureName(n.measureId) : "";
      return this.entry(number ? { key: n.id, voice: n.voice, noteIds: [], from: n.measureId!, to: n.measureId! } : null, number ? `Measure ${number}` : "Whole song", "", n.text, [
        h("button", { class: "small", "aria-label": `Edit the note “${n.text}”`, onclick: () => { this.editing = n.id; this.draft = { text: n.text, measure: number }; this.trouble = ""; this.host.redraw(); document.getElementById("note-text")?.focus(); } }, "Edit"),
        h("button", { class: "small", "aria-label": `Delete the note “${n.text}”`, onclick: () => {
          this.deleted = { note: n, at: all.indexOf(n) };
          if (this.editing === n.id) this.clear();
          if (this.chosen === n.id) { this.chosen = null; this.host.show(null); }
          this.host.keep(all.filter((x) => x !== n));
          this.host.redraw();
        } }, "Delete")]);
    });
    const undo = this.deleted && h("p", { class: "hint", role: "status" }, "The note is deleted. ", h("button", { class: "link", onclick: () => {
      const { note, at } = this.deleted!, now = [...this.host.own()];
      now.splice(at, 0, note);
      this.deleted = null;
      this.host.keep(now);
      this.host.redraw();
    } }, "Undo"));
    const text = h("textarea", { id: "note-text", rows: 2, maxlength: 2000, oninput: () => { this.draft.text = text.value; } }), measure = h("input", { id: "note-measure", type: "text", autocomplete: "off", placeholder: "optional", oninput: () => { this.draft.measure = measure.value; } });
    text.value = this.draft.text;
    measure.value = this.draft.measure;
    const old = this.editing;
    return [
      ...(list.length ? [h("ul", { class: "spots own" }, ...list)] : []), ...(undo ? [undo] : []),
      h("form", { class: "add-note", onsubmit: ((e: Event) => { e.preventDefault(); this.add(all); }) as EventListener },
        h("label", { for: "note-text" }, old ? "Change the note" : `New note for the ${name.toLowerCase()}`), text,
        h("div", { class: "row" }, h("label", { for: "note-measure" }, "Measure"), measure, h("button", { class: "strong" }, old ? "Change" : "Add"),
          old && h("button", { class: "plain", type: "button", onclick: () => { this.clear(); this.host.redraw(); } }, "Cancel")),
        this.trouble && h("p", { class: "doubt", role: "alert" }, this.trouble)),
      h("p", { class: "hint" }, "Your notes are saved in the song file, so anyone you give it to can read them."),
    ];
  }

  private add(all: OwnNote[]): void {
    const text = this.draft.text.trim(), number = this.draft.measure.trim(), measureId = number ? this.host.measureNumbered(number) : null;
    this.trouble = !text ? "Write something first." : number && !measureId ? `This song has no measure ${number}.` : "";
    if (this.trouble) { this.host.redraw(); document.getElementById(text ? "note-measure" : "note-text")?.focus(); return; }
    const old = all.find((n) => n.id === this.editing);
    const id = old?.id ?? `n${Math.max(0, ...all.map((n) => Number(/^n(\d+)$/.exec(n.id)?.[1] ?? 0))) + 1}`;
    const note: OwnNote = { id, voice: this.voice, ...(measureId ? { measureId } : {}), text };
    if (old && this.chosen === old.id) { this.chosen = null; this.host.show(null); }
    this.clear();
    this.deleted = null;
    this.host.keep(old ? all.map((n) => (n === old ? note : n)) : [...all, note]);
    this.host.redraw();
    document.getElementById("note-text")?.focus();
  }
}
