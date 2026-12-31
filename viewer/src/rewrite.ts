/** Bigger changes that corrections can't express, such as another key, other measures or a new ending. They make a new version of
 *  the song with a score of its own, and the song they start from stays as it was. contract/README.md has the rules. */
import type { Edit, Issue, NoteReading, Reading, VoiceName } from "./contract.ts";
import { respellMeasure } from "./accidentals.ts";
import { isApplied, refineTo, setLyric, setPitch } from "./edits.ts";
import { parsePitch, type Pitch, pitchName, quarters } from "./pitch.ts";
import { GAP, Relay, shapeNote } from "./relay.ts";
import { readScore, type Score } from "./score.ts";
import { readSigns, signsText, writeSigns } from "./signs.ts";
import { settleTies } from "./ties.ts";
import { after, child, drop, insertBefore, kids, make, num, parseXml, text, toXml } from "./xml.ts";

/** A line of a singer that is written anew. Without a word, a note keeps the one that was sung at its place. */
export interface NewNote { pitch: string | null; length: string; word?: string; tied?: boolean; fermata?: boolean }
/** Measures are named by their id, so that a step still finds them after the ones before it. */
export type Step =
  | { do: "change_key"; measures: string[]; key: string; direction?: "up" | "down" }
  | { do: "octave"; measures: string[]; voices: string[]; by: number; from: number; to: number }
  | { do: "write"; measure: string; voice: string; notes: NewNote[] }
  | { do: "insert"; after: string | null; count: number; copy: string[] }
  | { do: "remove"; measures: string[] };

/** A step that does not fit, with the reason in words. `step` counts from 0. */
export class RewriteProblem extends Error {
  readonly step: number;
  constructor(step: number, message: string) { super(message); this.step = step; }
}

export interface Rewritten { xml: string; score: Score; /** Measures that are not what they were, by id. */ touched: Set<string>; /** What each step did. */ said: string[] }

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LINE = "FCGDAEB", NEAR = 1e-6;
/** What holds from one measure to the next, in the order that MusicXML wants. */
const LASTING = ["divisions", "key", "time", "staves", "clef", "transpose"];
type State = Map<string, Element>;

/** The sharps (or, below 0, flats) of a key such as "Bb major", or null when it isn't one that can be written. */
export function fifthsOf(key: string): number | null {
  const m = /^([A-G])(#|b)? (major|minor)$/.exec(key.trim());
  if (!m) return null;
  const fifths = LINE.indexOf(m[1]) - 1 + (m[2] === "#" ? 7 : m[2] === "b" ? -7 : 0) - (m[3] === "minor" ? 3 : 0);
  return Math.abs(fifths) > 7 ? null : fifths;
}

/** Moves a pitch by some steps on the line of fifths and this many semitones, so that it keeps its place in the key. */
export function transposed(p: Pitch, fifths: number, semitones: number): Pitch {
  let at = LINE.indexOf(p.step) - 1 + 7 * p.alter + fifths;
  if (at > 12) at -= 12; // no double sharps or flats
  if (at < -8) at += 12;
  const step = LINE[(((at + 1) % 7) + 7) % 7], alter = Math.floor((at + 1) / 7);
  const midi = 12 * (p.octave + 1) + SEMITONES[p.step] + p.alter + semitones;
  return { step, alter, octave: (midi - SEMITONES[step] - alter) / 12 - 1 };
}

interface Timed { el: Element; at: number; length: number; line: string }
const isMusic = (el: Element): boolean => ["note", "backup", "forward"].includes(el.tagName);

export function rewrite(xml: string, voices: VoiceName[], steps: Step[]): Rewritten {
  const doc = parseXml(xml), parts = kids(doc.documentElement, "part"), touched = new Set<string>(), said: string[] = [];
  refineTo(doc, steps.flatMap((s) => { let t = 0; return s.do === "write" ? s.notes.flatMap((n) => { const length = quarters(n.length); t += length; return [n.length, String(t)]; }) : []; }));
  const states = new Map<Element, State>();
  for (const part of parts) for (const [m, state] of lasting(part)) states.set(m, state);
  const measuresOf = (part: Element): Element[] => kids(part, "measure"), idOf = (m: Element): string => m.getAttribute("id") ?? "";
  const signs = new Map(readSigns(parts).map((f, i) => [idOf(measuresOf(parts[0])[i]), signsText(f.signs)]));
  const taken = new Set([...doc.getElementsByTagName("*")].map((el) => el.getAttribute("id")).filter((x) => x));
  const fresh = (prefix: string): string => { for (let i = 1; ; i++) if (!taken.has(prefix + i)) { taken.add(prefix + i); return prefix + i; } };
  /** The same measure in every part. */
  const inAll = (id: string): Element[] => parts.map((p) => measuresOf(p).find((m) => idOf(m) === id)!);
  const divisionsOf = (m: Element): number => num(states.get(m)!.get("divisions")) || 1;

  const timed = (m: Element): Timed[] => {
    const divisions = divisionsOf(m), part = (m.parentNode as Element).getAttribute("id") ?? "", out: Timed[] = [];
    let t = 0, last = 0;
    for (const el of kids(m)) {
      const d = num(child(el, "duration")) / divisions;
      if (el.tagName === "backup") t -= d;
      else if (el.tagName === "forward") t += d;
      else if (el.tagName === "note") {
        if (child(el, "grace")) { out.push({ el, at: t, length: 0, line: `${part}/${text(child(el, "voice")) || "1"}` }); continue; }
        const at = child(el, "chord") ? last : t;
        if (!child(el, "chord")) { last = t; t += d; }
        out.push({ el, at, length: d, line: `${part}/${text(child(el, "voice")) || "1"}` });
      }
    }
    return out;
  };
  const sizeOf = (id: string): number => Math.max(0, ...inAll(id).flatMap(timed).map((n) => n.at + n.length));
  const move = (note: Element, by: (p: Pitch) => Pitch): void => {
    const p = child(note, "pitch");
    if (!p) return;
    const to = by({ step: text(child(p, "step")), alter: num(child(p, "alter")), octave: num(child(p, "octave")) });
    const el = make(doc, "pitch");
    el.appendChild(make(doc, "step", to.step));
    if (to.alter) el.appendChild(make(doc, "alter", String(to.alter)));
    el.appendChild(make(doc, "octave", String(to.octave)));
    note.replaceChild(el, p);
  };

  steps.forEach((step, index) => {
    const refuse = (why: string): never => { throw new RewriteProblem(index, why); };
    const all = measuresOf(parts[0]).map(idOf), numberOf = (id: string): string => inAll(id)[0].getAttribute("number") ?? "?";
    const wanted = step.do === "write" ? [step.measure] : step.do === "insert" ? [...step.copy, ...(step.after ? [step.after] : [])] : step.measures;
    for (const id of wanted) if (!all.includes(id)) refuse("An earlier step of the same call has removed that measure.");
    const span = (ids: string[]): string => (ids.length > 1 ? `measures ${numberOf(ids[0])} to ${numberOf(ids.at(-1)!)}` : `measure ${numberOf(ids[0])}`);

    if (step.do === "change_key") {
      const to = fifthsOf(step.key) ?? refuse(`"${step.key}" is not a key that can be written. Write it like Bb major or G minor.`);
      const now = [...new Set(step.measures.flatMap((id) => inAll(id).flatMap((m) => [states.get(m)!, ...changesIn(m)])).map((s) => num(child(s.get("key"), "fifths"))))];
      if (now.length > 1) refuse(`${span(step.measures)} have more than one key signature. Move each stretch in a step of its own.`);
      const fifths = to - now[0];
      if (!fifths) refuse(`The key signature is the same already in ${span(step.measures)}, so nothing would move.`);
      const up = (((fifths * 7) % 12) + 12) % 12, semitones = up === 0 ? 0 : step.direction === "up" ? up : step.direction === "down" ? up - 12 : up > 6 ? up - 12 : up;
      for (const m of step.measures.flatMap(inAll)) {
        const key = make(doc, "key");
        key.appendChild(make(doc, "fifths", String(to)));
        key.appendChild(make(doc, "mode", step.key.endsWith("minor") ? "minor" : "major"));
        const all = kids(m), first = all.findIndex(isMusic);
        states.set(m, new Map(states.get(m)!).set("key", key));
        for (const k of all.slice(Math.max(0, first)).flatMap((a) => (a.tagName === "attributes" ? kids(a, "key") : []))) drop(k); // it only said the same again
        for (const n of kids(m, "note")) move(n, (p) => transposed(p, fifths, semitones));
        for (const x of kids(m, "harmony")) drop(x); // a printed chord name would no longer be true
        touched.add(idOf(m));
      }
      said.push(`${span(step.measures)}: moved ${semitones ? `${Math.abs(semitones)} ${Math.abs(semitones) === 1 ? "half step" : "half steps"} ${semitones > 0 ? "up" : "down"}` : "to the other spelling"}, now with the key signature of ${step.key}`);
    }

    if (step.do === "octave") {
      const lines = new Set(step.voices.map((id) => voices.find((v) => v.id === id)!).map((v) => `${v.part}/${v.voice}`));
      let count = 0;
      step.measures.forEach((id, i) => inAll(id).forEach((m) => {
        for (const n of timed(m)) {
          if (!lines.has(n.line) || !child(n.el, "pitch") || i === 0 && n.at < step.from - NEAR || i === step.measures.length - 1 && n.at >= step.to - NEAR) continue;
          move(n.el, (p) => ({ ...p, octave: p.octave + step.by }));
          count++;
          touched.add(id);
        }
      }));
      if (!count) refuse("Nobody of those sings a note there.");
      if (kids(doc.documentElement, "part").some((p) => measuresOf(p).some((m) => kids(m, "note").some((n) => child(n, "pitch") && (num(child(n, "pitch", "octave")) < 1 || num(child(n, "pitch", "octave")) > 7))))) refuse("That is further than anyone can sing.");
      said.push(`${span(step.measures)}, ${step.voices.map((v) => voices.find((x) => x.id === v)!.name).join(", ")}: ${count} ${count === 1 ? "note" : "notes"} ${Math.abs(step.by) === 1 ? "an octave" : `${Math.abs(step.by)} octaves`} ${step.by > 0 ? "higher" : "lower"}`);
    }

    if (step.do === "write") {
      const v = voices.find((x) => x.id === step.voice)!, line = `${v.part}/${v.voice}`, size = sizeOf(step.measure), total = step.notes.reduce((sum, n) => sum + quarters(n.length), 0);
      const show = (x: number): string => String(Number(x.toFixed(3)));
      if (Math.abs(total - size) > NEAR) refuse(`The new ${v.name.toLowerCase()} part of measure ${numberOf(step.measure)} is ${show(total)} quarter notes long, and the measure has ${show(size)}. Write the whole measure, with rests where nothing is sung.`);
      const old = inAll(step.measure).flatMap(timed).filter((n) => n.line === line && n.length > 0 && child(n.el, "pitch"));
      let t = 0;
      const list = step.notes.map((n) => { const start = t; t += quarters(n.length); return { ...n, id: fresh("v"), start, size: quarters(n.length) }; });
      const relay = new Relay(doc, voices, new Set([step.measure]));
      const els = relay.replace(step.measure, step.voice, list.map((n) => ({ id: n.id, start: n.start, length: n.size })));
      list.forEach((n, i) => {
        const el = els[i], was = old.find((o) => Math.abs(o.at - n.start) < NEAR)?.el;
        if (!n.pitch) return;
        const why = setPitch(doc, el, n.pitch, new Map(), el);
        if (why) refuse(why);
        if (was) for (const l of kids(was, "lyric")) el.appendChild(l.cloneNode(true));
        if (n.word !== undefined) setLyric(doc, el, n.word, 1);
        if (n.tied) insertBefore(el, make(doc, "tie", "", { type: "start" }), after("tie"));
        if (n.fermata ?? Boolean(was && child(was, "notations", "fermata"))) {
          const notations = make(doc, "notations");
          notations.appendChild(make(doc, "fermata"));
          insertBefore(el, notations, after("notations"));
        }
      });
      relay.write();
      for (const n of inAll(step.measure).flatMap((m) => kids(m, "note"))) taken.add(n.getAttribute("id")); // it adds rests
      touched.add(step.measure);
      said.push(`measure ${numberOf(step.measure)}, ${v.name}: ${list.map((n) => n.pitch ?? "rest").join(" ")}`);
    }

    if (step.do === "insert") {
      const at = step.after ? all.indexOf(step.after) : -1, source = step.copy.length ? step.copy : Array.from({ length: step.count }, () => step.after ?? all[0]), ids = source.map(() => fresh("mv"));
      const lastBar = parts.map((p) => closing(measuresOf(p).at(-1)!)), before = parts.map((p) => measuresOf(p)[at + 1] ?? null);
      const model = source.map(inAll), size = source.map(sizeOf);
      parts.forEach((part, p) => source.forEach((_, i) => {
        const from = model[i][p], m = step.copy.length ? from.cloneNode(true) as Element : make(doc, "measure");
        m.setAttribute("id", ids[i]);
        states.set(m, new Map(states.get(from)!));
        if (step.copy.length) {
          for (const b of kids(m, "barline")) drop(b);
          for (const d of [...kids(m, "direction"), ...kids(m, "sound")]) if (["segno", "coda", "tocoda", "fine", "dacapo", "dalsegno"].some((k) => (d.tagName === "sound" ? d : child(d, "sound"))?.getAttribute(k)) || kids(d, "direction-type").some((x) => child(x, "segno") || child(x, "coda"))) drop(d);
          for (const n of kids(m, "note")) n.setAttribute("id", fresh((n.getAttribute("id") ?? "").startsWith(GAP) ? GAP : "v"));
        } else empty(m, part, size[i]);
        part.insertBefore(m, before[p]);
      }));
      if (at === all.length - 1) parts.forEach((p, i) => { const bar = lastBar[i]; if (bar) measuresOf(p).at(-1)!.appendChild(bar); });
      renumber(ids, 1);
      for (const id of ids) touched.add(id);
      said.push(step.copy.length ? `a copy of ${span(step.copy)} added ${step.after ? `after measure ${numberOf(step.after)}` : "at the start"}` : `${ids.length} empty ${ids.length === 1 ? "measure" : "measures"} added ${step.after ? `after measure ${numberOf(step.after)}` : "at the start"}`);
    }

    if (step.do === "remove") {
      if (step.measures.length >= all.length) refuse("That would remove the whole song.");
      const words = span(step.measures), end = step.measures.includes(all.at(-1)!), lastBar = parts.map((p) => closing(measuresOf(p).at(-1)!));
      renumber(step.measures, -1);
      for (const m of step.measures.flatMap(inAll)) (m.parentNode as Element).removeChild(m);
      for (const id of step.measures) touched.delete(id);
      if (end) parts.forEach((p, i) => { const bar = lastBar[i]; if (bar && !closing(measuresOf(p).at(-1)!, false)) measuresOf(p).at(-1)!.appendChild(bar); });
      const next = all[all.indexOf(step.measures.at(-1)!) + 1] ?? measuresOf(parts[0]).map(idOf).at(-1)!;
      touched.add(next); // where the music now joins
      said.push(`${words} removed`);
    }
  });

  /** Gives a new measure a rest for everybody. */
  function empty(m: Element, part: Element, size: number): void {
    const divisions = divisionsOf(m), lines = voices.filter((v) => v.part === part.getAttribute("id"));
    lines.forEach((v, i) => {
      if (i) { const back = make(doc, "backup"); back.appendChild(make(doc, "duration", String(Math.round(size * divisions)))); m.appendChild(back); }
      const n = make(doc, "note", "", { id: fresh(GAP) }), staff = kids(part, "measure").flatMap((x) => kids(x, "note")).find((x) => (text(child(x, "voice")) || "1") === v.voice && child(x, "staff"));
      n.appendChild(make(doc, "rest", "", { measure: "yes" }));
      n.appendChild(make(doc, "duration", String(Math.round(size * divisions))));
      n.appendChild(make(doc, "voice", v.voice));
      if (staff) n.appendChild(make(doc, "staff", text(child(staff, "staff"))));
      shapeNote(doc, n, size);
      m.appendChild(n);
    });
  }

  /** The numbers behind the place move on. The ones that aren't plain numbers, such as X1, stay. */
  function renumber(ids: string[], way: 1 | -1): void {
    for (const part of parts) {
      const list = measuresOf(part), at = list.findIndex((m) => idOf(m) === ids[0]), numberAt = (i: number): number => Number(list[i]?.getAttribute("number") ?? NaN);
      if (way > 0) {
        const before = at > 0 ? numberAt(at - 1) : 0;
        list.slice(at, at + ids.length).forEach((m, i) => m.setAttribute("number", String((Number.isInteger(before) ? before : at) + i + 1)));
      }
      const by = way * (way > 0 ? ids.length : list.filter((m, i) => ids.includes(idOf(m)) && Number.isInteger(numberAt(i))).length);
      for (const [i, m] of list.entries()) if (i >= at + ids.length && Number.isInteger(numberAt(i))) m.setAttribute("number", String(numberAt(i) + by));
    }
  }

  for (const part of parts) settleLasting(doc, part, states);
  const ids = measuresOf(parts[0]).map(idOf);
  readSigns(parts).forEach((f, i) => { const was = signs.get(ids[i]) ?? ""; if (signsText(f.signs) !== was) writeSigns(doc, parts, i, was.split(" ").filter(Boolean)); });
  const loose = settleTies(doc);
  for (const [i, s] of steps.entries()) if (s.do === "write") for (const m of inAll(s.measure)) for (const n of m ? kids(m, "note") : []) {
    if (loose.has(n.getAttribute("id") ?? "") && s.notes.some((x) => x.tied)) throw new RewriteProblem(i, `A tied note in measure ${m.getAttribute("number")} has no note of the same pitch right after it.`);
  }
  for (const id of touched) for (const m of inAll(id)) respellMeasure(doc, m, new Set(kids(m, "note")));
  for (const part of parts) settleSlurs(part);
  const out = toXml(doc);
  return { xml: out, score: readScore(out, voices), touched, said };
}

/** The bar line that ends the song, when it is nothing more than that. */
function closing(m: Element, take = true): Element | null {
  const b = kids(m, "barline").find((x) => (x.getAttribute("location") ?? "right") === "right" && text(child(x, "bar-style")) === "light-heavy" && !child(x, "repeat") && !child(x, "ending"));
  if (b && take) drop(b);
  return b ?? null;
}

const nameIn = (el: Element): string => el.tagName + (el.getAttribute("number") ?? "");
/** What the attributes inside a measure change, after its first note. */
function changesIn(m: Element): State[] {
  const all = kids(m), first = all.findIndex(isMusic);
  return all.slice(first < 0 ? all.length : first).filter((x) => x.tagName === "attributes").flatMap((a) => kids(a, "key").map((k): State => new Map([["key", k]])));
}

/** What holds at the start of each measure. */
function lasting(part: Element): Map<Element, State> {
  const out = new Map<Element, State>(), now: State = new Map();
  for (const m of kids(part, "measure")) {
    let started = false;
    for (const el of kids(m)) {
      if (isMusic(el) && !started) { started = true; out.set(m, new Map(now)); }
      if (el.tagName === "attributes") for (const k of kids(el)) if (LASTING.includes(k.tagName)) now.set(nameIn(k), k);
    }
    if (!started) out.set(m, new Map(now));
  }
  return out;
}

/** Writes at each measure only what is new there, after measures were moved or changed key. */
function settleLasting(doc: Document, part: Element, states: Map<Element, State>): void {
  const now = new Map<string, string>(), plain = (el: Element): string => kids(el).length ? `${el.tagName}(${kids(el).filter((k) => k.tagName !== "mode").map(plain).join()})` : `${el.tagName}=${text(el)}`;
  // The copies come first, because the originals are taken out on the way.
  const wanted = new Map(kids(part, "measure").map((m) => [m, [...states.get(m)!].map(([name, el]) => [name, el.cloneNode(true) as Element] as const)]));
  for (const m of kids(part, "measure")) {
    const all = kids(m), first = all.findIndex(isMusic);
    for (const a of all.slice(0, first < 0 ? all.length : first)) if (a.tagName === "attributes") { for (const k of kids(a)) if (LASTING.includes(k.tagName)) drop(k); if (!kids(a).length) drop(a); }
    const fresh = wanted.get(m)!.filter(([name, el]) => now.get(name) !== plain(el));
    if (fresh.length) {
      const el = make(doc, "attributes");
      for (const [, k] of fresh.sort((a, b) => LASTING.indexOf(a[1].tagName) - LASTING.indexOf(b[1].tagName))) el.appendChild(k);
      m.insertBefore(el, kids(m).find((k) => k.tagName !== "print") ?? null);
    }
    for (const [name, el] of fresh) now.set(name, plain(el));
    for (const a of kids(m, "attributes")) for (const k of kids(a)) if (LASTING.includes(k.tagName)) now.set(nameIn(k), plain(k));
  }
}

/** Takes out slurs that lost their other end. */
function settleSlurs(part: Element): void {
  const open = new Map<string, Element>(), end = (slur: Element): void => { const parent = slur.parentNode as Element; drop(slur); if (!kids(parent).length) drop(parent); };
  for (const m of kids(part, "measure")) for (const n of kids(m, "note")) {
    const all = kids(child(n, "notations") ?? n, "slur"), nameOf = (s: Element): string => `${text(child(n, "voice")) || "1"}/${s.getAttribute("number") ?? "1"}`;
    for (const s of all.filter((x) => x.getAttribute("type") === "stop")) if (open.has(nameOf(s))) open.delete(nameOf(s)); else end(s);
    for (const s of all.filter((x) => x.getAttribute("type") === "start")) { const old = open.get(nameOf(s)); if (old) end(old); open.set(nameOf(s), s); }
  }
  for (const s of open.values()) end(s);
}

/** What was doubtful before and still is, for the new score. `settled` are notes that somebody has decided. */
export function carryDoubts(reading: Reading, was: Score, now: Score, settled: Set<string>, title: string, scoreSha256: string): Reading {
  const old = new Map(was.notes.map((n) => [n.id, n])), sung = now.notes.filter((n) => n.pitch), here = new Set(sung.map((n) => n.id)), places = new Set(now.measures.map((m) => m.id));
  const same = (id: string): boolean => { const a = old.get(id), b = now.notes.find((n) => n.id === id); return Boolean(a?.pitch && b?.pitch && pitchName(a.pitch) === pitchName(b.pitch) && a.voice === b.voice); };
  const sure: NoteReading = { confidence: { pitch: 1, rhythm: 1, voice: 1 } };
  const notes = Object.fromEntries(sung.map((n): [string, NoteReading] => {
    const r = reading.notes[n.id];
    // The original page is not part of a new version, so neither is a place on it.
    return [n.id, !r || settled.has(n.id) ? sure : { confidence: r.confidence, ...(r.alternatives && same(n.id) ? { alternatives: r.alternatives } : {}) }];
  }));
  const issues = reading.issues.flatMap((i): Issue[] => {
    if (i.measureId && !places.has(i.measureId)) return [];
    const { measureId } = i;
    if (!i.noteIds.length) return [i];
    if (i.kind === "measure-length" || i.kind === "missing-voice") {
      const m = now.measures.findIndex((x) => x.id === measureId), who = old.get(i.noteIds[0])?.voice, line = now.notes.filter((n) => n.measure === m && n.voice === who);
      const full = [...new Map(line.map((n) => [n.start, n.length])).values()].reduce((sum, l) => sum + l, 0) === now.measures[m]?.expected;
      return full && i.kind === "measure-length" ? [] : [{ ...i, noteIds: line.filter((n) => n.pitch).map((n) => n.id) }];
    }
    const noteIds = i.noteIds.filter((id) => here.has(id) && !settled.has(id));
    return noteIds.length ? [{ ...i, noteIds, message: noteIds.every(same) ? i.message : "This note was doubtful in the song that this version was made from." }] : [];
  });
  const words = reading.text.some((t) => t.role === "title") ? reading.text.map((t) => (t.role === "title" ? { ...t, text: title } : t)) : [{ role: "title", text: title, confidence: 1 }, ...reading.text];
  const { melodyLines, ...others } = reading, lines = melodyLines?.filter((l) => here.has(l.from) && here.has(l.to)).map(({ from, to }) => ({ from, to })) ?? [];
  return { ...others, ...(lines.length ? { melodyLines: lines } : {}), scoreSha256, text: words.map(({ page: _, box: __, ...t }) => t), notes, issues };
}

/** Names of chords and keys that a person gave and that the new version doesn't touch, and who has the melody where its measures are still there. All other corrections are in its score already. */
export function carryNames(edits: Edit[], was: Score, now: Score, touched: Set<string>): Edit[] {
  return edits.filter((e) => {
    if (isApplied(e) && e.field === "arranger") return true;
    if (!isApplied(e) || !["chord-name", "key", "melody"].includes(e.field ?? "") || !e.at) return false;
    const from = was.measures.findIndex((m) => m.id === e.at!.measureId);
    if (from < 0) return false;
    const end = was.measures[from].start + (quarters(e.at.offset) + quarters(e.duration ?? "0")) * was.ticksPerQuarter;
    return was.measures.slice(from).filter((m) => m === was.measures[from] || m.start < end - NEAR).every((m) => (e.field === "melody" || !touched.has(m.id)) && now.measures.some((x) => x.id === m.id));
  });
}

/** Puts a title into a score that has no reading beside it. */
export function retitle(xml: string, title: string): string {
  const doc = parseXml(xml), root = doc.documentElement;
  let work = child(root, "work");
  if (!work) { work = make(doc, "work"); root.insertBefore(work, root.firstChild); }
  const old = child(work, "work-title");
  if (old) old.textContent = title; else work.appendChild(make(doc, "work-title", title));
  for (const m of kids(root, "movement-title")) m.textContent = title;
  return toXml(doc);
}

export const isPitch = (name: string): boolean => { try { parsePitch(name); return true; } catch { return false; } };
