/** Lays measures out again when a note is added or changes singer. contract/README.md gives the rules. */
import type { Edit, VoiceName } from "./contract.ts";
import { quarters, written } from "./pitch.ts";
import { after, child, drop, insertBefore, kids, make, num, text } from "./xml.ts";

/** Rests that fill the space around changed notes. They stand for nothing on the page, so no correction may refer to them. */
export const GAP = "gap-";

/** Notes with the same `strike` were printed together in one voice, and move and change length together. */
interface Item { el: Element; start: number; length: number; line: string; strike: string }
interface Loose { el: Element; at: number }
interface Bar { measure: Element; part: string; divisions: number; items: Item[]; loose: Loose[]; changed: Set<string> }

const NEAR = 1e-6;
const sung = (i: Item): boolean => Boolean(child(i.el, "pitch"));
const end = (i: Item): number => i.start + i.length;

/** Writes the note shape for a length in quarter notes. */
export function shapeNote(doc: Document, note: Element, length: number): void {
  for (const k of kids(note)) if (["type", "dot", "time-modification", "beam"].includes(k.tagName)) drop(k);
  const shape = written(length);
  if (!shape) return;
  insertBefore(note, make(doc, "type", shape.type), after("type"));
  for (let i = 0; i < shape.dots; i++) insertBefore(note, make(doc, "dot"), after("dot"));
  if (shape.triplet) {
    const ratio = make(doc, "time-modification");
    ratio.appendChild(make(doc, "actual-notes", "3"));
    ratio.appendChild(make(doc, "normal-notes", "2"));
    insertBefore(note, ratio, after("time-modification"));
  }
}

/** Times are in quarter notes from the start of the measure, and a line is one voice of one part. */
export class Relay {
  private readonly doc: Document;
  private readonly voices: VoiceName[];
  private readonly bars = new Map<string, Bar[]>();
  /** The staff that each line is printed on, where the part has several. */
  private readonly staffs = new Map<string, string>();
  private gaps = 0;

  constructor(doc: Document, voices: VoiceName[], measureIds: Set<string>) {
    this.doc = doc;
    this.voices = voices;
    if (!measureIds.size) return;
    for (const part of kids(doc.documentElement, "part")) {
      const id = part.getAttribute("id") ?? "";
      let divisions = 1;
      for (const m of kids(part, "measure")) {
        for (const a of kids(m, "attributes")) divisions = num(child(a, "divisions")) || divisions;
        for (const n of kids(m, "note")) if (child(n, "staff")) { const key = this.lineOf(id, n); if (!this.staffs.has(key)) this.staffs.set(key, text(child(n, "staff"))); }
        for (const n of kids(m, "note")) { const id = n.getAttribute("id") ?? ""; if (id.startsWith(GAP)) this.gaps = Math.max(this.gaps, Number(id.slice(GAP.length)) || 0); }
        const name = m.getAttribute("id") ?? "";
        if (measureIds.has(name)) this.bars.set(name, [...(this.bars.get(name) ?? []), this.read(m, id, divisions)]);
      }
    }
  }

  private lineOf(part: string, note: Element): string { return `${part}/${text(child(note, "voice")) || "1"}`; }

  private read(measure: Element, part: string, divisions: number): Bar {
    const bar: Bar = { measure, part, divisions, items: [], loose: [], changed: new Set() };
    let t = 0, last = 0;
    for (const el of kids(measure)) {
      const d = num(child(el, "duration")) / divisions;
      if (el.tagName === "backup") t -= d;
      else if (el.tagName === "forward") t += d;
      else if (el.tagName === "note" && !child(el, "grace")) {
        const start = child(el, "chord") ? last : t, line = this.lineOf(part, el);
        bar.items.push({ el, start, length: d, line, strike: `${line} at ${start}` });
        if (!child(el, "chord")) { last = t; t += d; }
      } else bar.loose.push({ el, at: t });
    }
    return bar;
  }

  private find(noteId: string): { bar: Bar; item: Item; all: Bar[] } | null {
    for (const all of this.bars.values()) for (const bar of all) for (const item of bar.items) if (item.el.getAttribute("id") === noteId) return { bar, item, all };
    return null;
  }

  holds(noteId: string): boolean { return this.find(noteId) !== null; }
  noteOf(noteId: string): Element | undefined { return this.find(noteId)?.item.el; }
  measureOf(noteId: string): Element | undefined { return this.find(noteId)?.bar.measure; }

  private target(all: Bar[], singer: string): { bar: Bar; line: string; voice: string } | null {
    const v = this.voices.find((x) => x.id === singer);
    const bar = v && all.find((b) => b.part === v.part);
    return v && bar ? { bar, line: `${v.part}/${v.voice}`, voice: v.voice } : null;
  }

  /** Rests give way to the new note. A note that is in the way moves later, only as far as it has to. */
  insert(edit: Edit): string {
    if (!edit.at || !edit.duration || !edit.voice || !edit.noteId) return "It does not say where the new note goes.";
    const to = this.target(this.bars.get(edit.at.measureId) ?? [], edit.voice);
    if (!to) return "It adds a note to a measure or a singer that the score does not have.";
    const start = quarters(edit.at.offset), length = quarters(edit.duration);
    if (!(length > 0)) return "The new note has no length.";
    const line = to.bar.items.filter((i) => i.line === to.line && sung(i)).sort((a, b) => a.start - b.start);
    if (line.some((i) => i.start < start - NEAR && end(i) > start + NEAR)) return "It starts in the middle of another note.";
    let free = start + length, last = -1, moved = 0;
    for (const i of line) if (i.start >= start - NEAR) {
      if (Math.abs(i.start - last) > NEAR) { last = i.start; moved = Math.max(i.start, free); } // notes struck together stay together
      i.start = moved;
      free = Math.max(free, end(i));
    }
    const el = make(this.doc, "note", "", { id: edit.noteId });
    el.appendChild(make(this.doc, "rest")); // the caller sets the pitch
    this.dress(el, length, to);
    to.bar.items.push({ el, start, length, line: to.line, strike: edit.id });
    to.bar.changed.add(to.line);
    return "";
  }

  /** Gives the note to another singer at the same time. */
  move(noteId: string, singer: string): string {
    const from = this.find(noteId), to = from && this.target(from.all, singer);
    if (!from || !to) return "It gives a note to a singer that the score does not have.";
    const { item, bar } = from;
    for (const k of kids(item.el)) if (["tie", "stem", "beam", "chord"].includes(k.tagName)) drop(k);
    for (const k of kids(child(item.el, "notations") ?? item.el, "tied")) drop(k);
    const voice = child(item.el, "voice");
    if (voice) voice.textContent = to.voice; else insertBefore(item.el, make(this.doc, "voice", to.voice), after("voice"));
    drop(child(item.el, "staff"));
    const staff = this.staffs.get(to.line);
    if (staff) insertBefore(item.el, make(this.doc, "staff", staff), after("staff"));
    bar.items.splice(bar.items.indexOf(item), 1);
    bar.changed.add(item.line);
    to.bar.items.push({ ...item, line: to.line, strike: `${noteId} moved` });
    to.bar.changed.add(to.line);
    return "";
  }

  /** Writes a singer's part of a measure anew. A rest has no pitch, and the caller sets the pitches of the other notes. */
  replace(measureId: string, singer: string, notes: { id: string; start: number; length: number }[]): Element[] {
    const to = this.target(this.bars.get(measureId) ?? [], singer);
    if (!to) throw new Error("The score does not have that measure or singer.");
    const { bar, line } = to;
    bar.items = bar.items.filter((i) => i.line !== line);
    bar.loose = bar.loose.filter((l) => !(l.el.tagName === "note" && this.lineOf(bar.part, l.el) === line)); // small notes before a note
    bar.changed.add(line);
    return notes.map(({ id, start, length }) => {
      const el = make(this.doc, "note", "", { id });
      el.appendChild(make(this.doc, "rest"));
      this.dress(el, length, to);
      bar.items.push({ el, start, length, line, strike: id });
      return el;
    });
  }

  /** Everything after the note in its line moves by the difference. */
  setLength(noteId: string, length: number): string {
    if (!(length > 0)) return "The new length is not a length.";
    const { bar, item } = this.find(noteId)!;
    const difference = length - item.length;
    for (const i of bar.items) if (i.line === item.line && i.start > item.start + NEAR) i.start += difference;
    for (const i of bar.items) if (i === item || i.line === item.line && i.strike === item.strike && sung(i)) { i.length = length; shapeNote(this.doc, i.el, length); }
    bar.changed.add(item.line);
    return "";
  }

  private dress(el: Element, length: number, to: { bar: Bar; line: string; voice?: string }): void {
    el.appendChild(make(this.doc, "duration", String(Math.round(length * to.bar.divisions))));
    el.appendChild(make(this.doc, "voice", to.voice ?? to.line.slice(to.line.lastIndexOf("/") + 1)));
    const staff = this.staffs.get(to.line);
    if (staff) el.appendChild(make(this.doc, "staff", staff));
    shapeNote(this.doc, el, length);
  }

  private gap(bar: Bar, line: string, start: number, length: number): Item {
    const el = make(this.doc, "note", "", { id: `${GAP}${++this.gaps}` });
    el.appendChild(make(this.doc, "rest"));
    this.dress(el, length, { bar, line });
    return { el, start, length, line, strike: "" };
  }

  /** Puts the measures back into the score, with every singer's line in time and rests where nobody sings. */
  write(): void {
    for (const bar of [...this.bars.values()].flat()) {
      if (!bar.changed.size) continue;
      const lines = [...new Set([...bar.items.map((i) => i.line), ...bar.changed])].sort((a, b) => Number(a.slice(a.lastIndexOf("/") + 1)) - Number(b.slice(b.lastIndexOf("/") + 1)));
      const full = Math.max(...bar.items.filter((i) => !bar.changed.has(i.line) || sung(i)).map(end), ...bar.loose.map((l) => l.at));
      const last = Math.max(0, full);
      for (const k of kids(bar.measure)) bar.measure.removeChild(k);
      const emit = (el: Element): void => { bar.measure.appendChild(el); };
      const shift = (by: number): void => {
        if (Math.abs(by) < NEAR) return;
        const el = make(this.doc, by < 0 ? "backup" : "forward");
        el.appendChild(make(this.doc, "duration", String(Math.round(Math.abs(by) * bar.divisions))));
        emit(el);
      };
      const loose = bar.loose.filter((l) => l.el.tagName !== "barline");
      let t = 0;
      lines.forEach((line, n) => {
        const items = this.filled(bar, line, last);
        shift(-t);
        t = 0;
        let head = -1;
        for (const i of items) {
          if (n === 0) while (loose.length && loose[0].at <= i.start + NEAR) emit(loose.shift()!.el);
          drop(child(i.el, "chord"));
          if (Math.abs(i.start - head) < NEAR) i.el.insertBefore(make(this.doc, "chord"), i.el.firstChild);
          else { shift(i.start - t); head = i.start; t = end(i); }
          child(i.el, "duration")!.textContent = String(Math.round(i.length * bar.divisions));
          emit(i.el);
        }
      });
      // A left barline has to come first, and whatever is left, such as the right barline, last.
      for (const { el } of [...loose, ...bar.loose.filter((l) => l.el.tagName === "barline")]) {
        if (el.getAttribute("location") === "left") bar.measure.insertBefore(el, bar.measure.firstChild); else emit(el);
      }
    }
  }

  private filled(bar: Bar, line: string, last: number): Item[] {
    const all = bar.items.filter((i) => i.line === line).sort((a, b) => a.start - b.start);
    if (!bar.changed.has(line)) return all;
    for (const i of all) for (const k of kids(i.el, "beam")) drop(k);
    const notes = all.filter(sung);
    // A rest stays as it was only where nothing has moved into it.
    const kept = [...notes, ...all.filter((r) => !sung(r) && !notes.some((i) => i.start < end(r) - NEAR && end(i) > r.start + NEAR))].sort((a, b) => a.start - b.start);
    const out: Item[] = [];
    let t = 0;
    for (const i of kept) {
      out.push(...this.rests(bar, line, t, i.start), i);
      t = Math.max(t, end(i));
    }
    return [...out, ...this.rests(bar, line, t, last)];
  }

  /** Rests that end on the beat first, and then as long as they can be. */
  private rests(bar: Bar, line: string, from: number, to: number): Item[] {
    const out: Item[] = [];
    let t = from;
    while (to - t > NEAR) {
      const toBeat = Math.ceil(t + NEAR) - t;
      const length = [toBeat < 1 - NEAR ? toBeat : 4, 2, 1, 0.5, 0.25, 0.125].find((l) => l <= to - t + NEAR && written(l)) ?? to - t;
      out.push(this.gap(bar, line, t, length));
      t += length;
    }
    return out;
  }
}
