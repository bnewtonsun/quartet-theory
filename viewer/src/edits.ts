/** Applies corrections to a copy of the score. The reader's own file is never changed. */
import type { Edit, VoiceName } from "./contract.ts";
import { keyAlter, parsePitch, type Pitch, quarters } from "./pitch.ts";
import { Relay, shapeNote } from "./relay.ts";
import { verseOf } from "./score.ts";
import { readSigns, signsText, writeMark, writeSigns } from "./signs.ts";
import { settleTies } from "./ties.ts";
import { after, child, drop, insertBefore, kids, make, num, parseXml, text, toXml } from "./xml.ts";

export const SIGNS: Record<number, string> = { [-2]: "flat-flat", [-1]: "flat", 0: "natural", 1: "sharp", 2: "double-sharp" };

export const isApplied = (e: Edit): boolean => (e.status ?? "applied") === "applied";
export const isPerson = (e: Edit): boolean => e.by?.kind !== "ai";

/** The edits a person has made to this note that still stand. */
export const decisions = (edits: Edit[], noteId: string): Edit[] => edits.filter((e) => e.noteId === noteId && isApplied(e) && isPerson(e));

/** What an edit is answered and undone by. */
export const nameOf = (e: Edit): string => e.group ?? e.id;

export interface Proposal { name: string; edits: Edit[] }

/** Proposals from an AI that no person has answered yet. */
export function openProposals(edits: Edit[]): Proposal[] {
  const out = new Map<string, Edit[]>();
  edits.forEach((e, i) => {
    if (e.status !== "proposed") return;
    const later = edits.slice(i + 1).filter((x) => isPerson(x) && isApplied(x));
    if (later.some((x) => x.answers === nameOf(e))) return;
    // Without a group, a person's own decision about the same thing settles it too.
    if (!e.group && !e.noteId && e.at && later.some((x) => x.field === e.field && x.at?.measureId === e.at!.measureId && quarters(x.at.offset) === quarters(e.at!.offset))) return;
    if (!e.group && e.noteId && later.some((x) => x.noteId === e.noteId && (x.op === "delete" || x.field === e.field && (x.verse ?? 1) === (e.verse ?? 1)))) return;
    out.set(nameOf(e), [...(out.get(nameOf(e)) ?? []), e]);
  });
  return [...out].map(([name, all]) => ({ name, edits: all }));
}

export interface Applied { xml: string; skipped: { edit: Edit; why: string }[] }

export function applyEdits(xml: string, edits: Edit[], voices: VoiceName[]): Applied {
  // A chord name, a key or who has the melody changes no note. The analyzer follows those.
  const active = edits.filter((e) => isApplied(e) && e.op !== "confirm" && e.op !== "reject" && e.field !== "chord-name" && e.field !== "key" && e.field !== "melody");
  if (!active.length) return { xml, skipped: [] };
  const doc = parseXml(xml);
  refine(doc, active);
  const notes = new Map<string, Element>();
  for (const part of kids(doc.documentElement, "part")) for (const m of kids(part, "measure")) for (const n of kids(m, "note")) notes.set(n.getAttribute("id") ?? "", n);

  // Adding a note, or giving one to another singer, means laying the measure out again. That starts before the first edit,
  // because the edits only make sense in order.
  const relay = new Relay(doc, voices, new Set(active.flatMap((e) => {
    if (e.op === "insert") return e.at ? [e.at.measureId] : [];
    return e.field === "voice" ? [(notes.get(e.noteId ?? "")?.parentNode as Element | undefined)?.getAttribute("id") ?? ""] : [];
  })));

  const skipped: Applied["skipped"] = [];
  const respell = new Map<Element, Set<Element>>();
  for (const edit of active) {
    if (edit.field === "signs" || edit.field === "mark") continue;
    const note = notes.get(edit.noteId ?? "");
    let why: string;
    if (edit.op === "insert") {
      why = note ? "It adds a note that is already there." : relay.insert(edit);
      if (!why) {
        const added = relay.noteOf(edit.noteId!)!;
        notes.set(edit.noteId!, added);
        why = setPitch(doc, added, edit.after ?? "", respell, relay.measureOf(edit.noteId!));
      }
    } else why = !note ? "It refers to a note that is not in the score."
      : edit.op === "delete" ? silence(doc, note)
      : edit.field === "pitch" ? setPitch(doc, note, edit.after ?? "", respell, relay.measureOf(edit.noteId!))
      : edit.field === "duration" ? (relay.holds(edit.noteId!) ? relay.setLength(edit.noteId!, quarters(edit.after ?? "")) : setLength(doc, note, edit.after ?? ""))
      : edit.field === "voice" ? relay.move(edit.noteId!, edit.after ?? "")
      : edit.field === "tie" ? markTie(doc, note, edit.after === "start")
      : edit.field === "lyric" ? setLyric(doc, note, edit.after ?? "", edit.verse ?? 1)
      : `The viewer cannot change the ${edit.field}.`;
    if (!why && edit.field === "voice") { const m = relay.measureOf(edit.noteId!)!; respell.set(m, (respell.get(m) ?? new Set()).add(note!)); }
    if (why) skipped.push({ edit, why });
  }
  relay.write();
  const loose = settleTies(doc);
  // A tie that nothing after it has changed should hold. Where it does not, the edit did not fit.
  for (const edit of active.toReversed()) {
    if (edit.field === "signs" || edit.field === "mark") continue;
    if (edit.field !== "tie" && edit.field !== "lyric") break;
    if (edit.field === "tie" && edit.after === "start" && loose.has(edit.noteId!)) skipped.push({ edit, why: "No note of the same pitch follows directly, so there is nothing to tie it to." });
  }
  const parts = kids(doc.documentElement, "part");
  for (const edit of active) {
    if (edit.field !== "signs" && edit.field !== "mark") continue;
    const index = parts[0] ? kids(parts[0], "measure").findIndex((m) => m.getAttribute("id") === edit.at?.measureId) : -1;
    let why = index < 0 ? "It refers to a measure that is not in the score." : "";
    if (!why && edit.field === "mark") why = writeMark(doc, parts, index, quarters(edit.at!.offset), edit.before ?? "", edit.after ?? "");
    else if (!why && signsText(readSigns(parts)[index].signs) !== (edit.before ?? "")) why = "The signs at that measure are not the ones it was made for.";
    else if (!why) writeSigns(doc, parts, index, (edit.after ?? "").split(" ").filter(Boolean));
    if (why) skipped.push({ edit, why });
  }
  for (const [measure, changed] of respell) respellMeasure(doc, measure, changed);
  return { xml: toXml(doc), skipped };
}

/** Divides the beat more finely when a correction needs a length that the file's own units cannot hold, such as a triplet. */
const refine = (doc: Document, edits: Edit[]): void =>
  refineTo(doc, edits.flatMap((e) => [e.at?.offset, e.op === "insert" ? e.duration : undefined, e.field === "duration" ? e.after : undefined]).filter((x) => x !== undefined));
export function refineTo(doc: Document, wanted: string[]): void {
  for (const part of kids(doc.documentElement, "part")) {
    const units = kids(part, "measure").flatMap((m) => kids(m, "attributes")).map((a) => num(child(a, "divisions"))).filter(Boolean);
    let factor = 1;
    while (factor < 48 && !wanted.every((w) => (units.length ? units : [1]).every((u) => Math.abs(quarters(w) * u * factor - Math.round(quarters(w) * u * factor)) < 1e-6))) factor++;
    if (factor === 1) continue;
    for (const m of kids(part, "measure")) for (const el of kids(m)) for (const k of el.tagName === "attributes" ? kids(el, "divisions") : [...kids(el, "duration"), ...kids(el, "offset")]) k.textContent = String(num(k) * factor);
  }
}

export function setPitch(doc: Document, note: Element, name: string, respell: Map<Element, Set<Element>>, measure = note.parentNode as Element): string {
  let p: Pitch;
  try { p = parsePitch(name); } catch (e) { return (e as Error).message; }
  const pitch = make(doc, "pitch");
  pitch.appendChild(make(doc, "step", p.step));
  if (p.alter) pitch.appendChild(make(doc, "alter", String(p.alter)));
  pitch.appendChild(make(doc, "octave", String(p.octave)));
  note.replaceChild(pitch, child(note, "pitch") ?? child(note, "rest")!);
  respell.set(measure, (respell.get(measure) ?? new Set()).add(note));
  return "";
}

/** A deleted note becomes a rest, so that the other notes keep their places. */
function silence(doc: Document, note: Element): string {
  const pitch = child(note, "pitch");
  if (!pitch) return "It is already a rest.";
  note.replaceChild(make(doc, "rest"), pitch);
  for (const k of kids(note)) if (["tie", "accidental", "stem", "beam", "notations", "lyric"].includes(k.tagName)) drop(k);
  return "";
}

/** Changes one length. The rest of the voice moves with it, and the other voices stay where they are. */
function setLength(doc: Document, note: Element, length: string): string {
  const measure = note.parentNode as Element;
  const part = measure.parentNode as Element;
  let divisions = 1;
  for (const m of kids(part, "measure")) {
    for (const a of kids(m, "attributes")) divisions = num(child(a, "divisions")) || divisions;
    if (m === measure) break;
  }
  const value = quarters(length), ticks = value * divisions;
  if (!(ticks > 0) || Math.abs(ticks - Math.round(ticks)) > 1e-6) return `The length ${length} does not fit this score.`;
  const change = Math.round(ticks) - num(child(note, "duration"));
  // Notes struck together in one voice change together, and only the first of them moves the time on.
  const all = kids(measure, "note"), struck = [note];
  for (let i = all.indexOf(note); i > 0 && child(all[i], "chord"); i--) struck.push(all[i - 1]);
  for (let i = all.indexOf(note) + 1; all[i] && child(all[i], "chord"); i++) struck.push(all[i]);
  for (const n of struck) { child(n, "duration")!.textContent = String(Math.round(ticks)); shapeNote(doc, n, value); }
  const back = kids(measure).slice(kids(measure).indexOf(note)).find((k) => k.tagName === "backup");
  if (back) child(back, "duration")!.textContent = String(num(child(back, "duration")) + change);
  return "";
}

/** Marks where a tie begins. settleTies does the rest, once every note is in its place. */
function markTie(doc: Document, note: Element, on: boolean): string {
  if (on && !child(note, "pitch")) return "A rest cannot be tied.";
  for (const t of kids(note, "tie")) if (t.getAttribute("type") === "start") drop(t);
  if (on) insertBefore(note, make(doc, "tie", "", { type: "start" }), after("tie"));
  return "";
}

export function setLyric(doc: Document, note: Element, words: string, verse: number): string {
  const all = kids(note, "lyric"), old = all.find((l) => verseOf(l) === verse);
  if (!words) { drop(old); return ""; }
  if (old && child(old, "text")) child(old, "text")!.textContent = words;
  else {
    const lyric = make(doc, "lyric", "", { number: String(verse) });
    lyric.appendChild(make(doc, "syllabic", "single"));
    lyric.appendChild(make(doc, "text", words));
    const later = all.find((l) => verseOf(l) > verse);
    if (later) note.insertBefore(lyric, later); else insertBefore(note, lyric, ["play"]);
  }
  return "";
}

/** Prints the accidentals a changed measure needs. Ones already on other notes stay, as the arranger may have added reminders. */
export function respellMeasure(doc: Document, measure: Element, changed: Set<Element>): void {
  let fifths = 0;
  for (const m of kids(measure.parentNode!, "measure")) {
    for (const a of kids(m, "attributes")) if (child(a, "key", "fifths")) fifths = num(child(a, "key", "fifths"));
    if (m === measure) break;
  }
  const timed: { at: number; note: Element }[] = [];
  let t = 0, last = 0;
  for (const el of kids(measure)) {
    const d = num(child(el, "duration"));
    if (el.tagName === "backup") t -= d;
    else if (el.tagName === "forward") t += d;
    else if (el.tagName === "note") {
      timed.push({ at: child(el, "chord") ? last : t, note: el });
      if (!child(el, "chord")) { last = t; t += d; }
    }
  }
  const state = new Map<string, number>();
  for (const { note } of timed.sort((a, b) => a.at - b.at)) {
    const p = child(note, "pitch");
    if (!p) continue;
    const step = text(child(p, "step")), alter = num(child(p, "alter"));
    const line = `${step}${text(child(p, "octave"))}/${text(child(note, "staff"))}`;
    const needed = alter !== (state.get(line) ?? keyAlter(step, fifths));
    const old = child(note, "accidental");
    const held = kids(note, "tie").some((x) => x.getAttribute("type") === "stop");
    if (old && (changed.has(note) || needed)) drop(old);
    if (needed && !held) insertBefore(note, make(doc, "accidental", SIGNS[alter]), after("accidental"));
    if (!held) state.set(line, alter);
  }
}
