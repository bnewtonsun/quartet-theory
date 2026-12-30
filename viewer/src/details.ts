/** Corrects what the app got wrong about the whole song: its title, arranger, key, tempo and style. Everything becomes an edit,
 *  as contract/README.md says, so that it is saved, played and sung like any other correction. */
import type { Analysis, Edit, PageText } from "./contract.ts";
import { h } from "./dom.ts";
import { applyEdits, isApplied } from "./edits.ts";
import { pretty } from "./pitch.ts";
import { decideMark, nextId, signatureName } from "./review.ts";
import { readScore, type Score } from "./score.ts";
import { correctSignatures, isSignature, type Resigned, signaturesOf } from "./signature.ts";
import { namedSpeed, STRAIGHT, swingOf, swingWords, withSpeed, withSwing } from "./signs.ts";
import { notesBox } from "./songnotes.ts";
import { type Listen, type Place, swingPage, type SwingRow } from "./swing.ts";
import { child, insertBefore, kids, make, parseXml, toXml } from "./xml.ts";

/** Quarter notes a minute that the app can play. */
export const SLOWEST = 20, FASTEST = 240;
const LINE = ["Fb", "Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"];
const majorOf = (fifths: number): string => LINE[fifths + 8], minorOf = (fifths: number): string => LINE[fifths + 11];
/** The usual signatures, from the simplest on. */
const SIGNATURES = [0, -1, -2, -3, -4, -5, -6, -7, 1, 2, 3, 4, 5, 6, 7];
const KEYS = SIGNATURES.flatMap((f) => [`${majorOf(f)} major`, `${minorOf(f)} minor`]);
const by = { kind: "person" as const };

// ---- The title and the arranger

const NAMES = ["title", "arranger"] as const;
type NameField = typeof NAMES[number];
const said = (edits: Edit[], field: NameField): string | undefined => edits.findLast((e) => e.field === field && e.op === "set" && isApplied(e))?.after;

/** Where a corrected title goes on the clean copy. The reader may have found only scraps of it, so it gets the place of the widest one and room enough. */
function titlePlace(found: PageText[], words: string): PageText {
  const best = found.reduce((a, b) => ((b.box?.[2] ?? 0) > (a.box?.[2] ?? 0) ? b : a));
  if (!best.box) return best;
  const [x, y, w, h] = best.box, high = Math.max(h, 0.026), wide = Math.min(0.9, Math.max(w, words.length * high * 0.75)), left = x < 0.25 ? x : x + w / 2 - wide / 2;
  return { ...best, box: [Math.max(0.05, Math.min(0.95 - wide, left)), Math.max(0.01, y + h - high), wide, high] };
}

/** The words around the music with the corrected title and arranger in place of what was read. An empty one is left out. */
export function nameSong(texts: PageText[], edits: Edit[]): PageText[] {
  return NAMES.reduce((all, field) => {
    const now = said(edits, field);
    if (now === undefined) return all;
    const its = all.filter((t) => t.role === field), at = all.findIndex((t) => t.role === field), rest = all.filter((t) => t.role !== field);
    if (now) rest.splice(at < 0 ? (field === "title" ? 0 : rest.length) : at, 0, { ...(at < 0 ? {} : field === "title" ? titlePlace(its, now) : all[at]), role: field, text: now, confidence: 1, typed: true });
    return rest;
  }, texts);
}

export function decideName(edits: Edit[], field: NameField, before: string, after: string): Edit[] {
  const now = after.trim().replace(/\s+/g, " ");
  return now === before ? edits : [...edits, { id: nextId(edits), op: "set", field, before, after: now, by }];
}

/** Writes the corrected names into a MusicXML file that leaves the app. The score in the song file keeps what was read. */
export function nameInXml(xml: string, edits: Edit[]): string {
  const title = said(edits, "title"), arranger = said(edits, "arranger");
  if (title === undefined && arranger === undefined) return xml;
  const doc = parseXml(xml), root = doc.documentElement;
  if (title !== undefined) {
    let work = child(root, "work");
    if (!work) root.insertBefore(work = make(doc, "work"), root.firstChild);
    const old = child(work, "work-title");
    if (old) old.textContent = title; else work.appendChild(make(doc, "work-title", title));
    for (const m of kids(root, "movement-title")) m.textContent = title;
  }
  if (arranger !== undefined) {
    let about = child(root, "identification");
    if (!about) insertBefore(root, about = make(doc, "identification"), ["defaults", "credit", "part-list"]);
    for (const c of kids(about, "creator")) if (c.getAttribute("type") === "arranger") about.removeChild(c);
    if (arranger) insertBefore(about, make(doc, "creator", arranger, { type: "arranger" }), ["rights", "encoding", "source", "relation", "miscellaneous"]);
  }
  return toXml(doc);
}

// ---- The key

/** Takes back what was decided before about the same place. */
const without = (edits: Edit[], gone: (e: Edit) => boolean): Edit[] => edits.map((e) => (isApplied(e) && gone(e) ? { ...e, status: "undone" as const } : e));

/** Says how many sharps the signature at a measure has, or flats below 0. `xml` is the score as it was read. */
export function decideSignature(xml: string, edits: Edit[], score: Score, measure: number, fifths: number): Edit[] {
  const { id } = score.measures[measure], before = signaturesOf(xml, edits)[measure];
  if (before === fifths) return edits;
  const cleared = without(edits, (e) => isSignature(e) && e.at!.measureId === id);
  return signaturesOf(xml, cleared)[measure] === fifths ? cleared : [...cleared, { id: nextId(cleared), op: "set", field: "key-signature", at: { measureId: id, offset: "0" }, before: String(before), after: String(fifths), by }];
}

const namesKeyAt = (e: Edit, measureId: string): boolean => e.field === "key" && e.at?.measureId === measureId && e.at.offset === "0" && isApplied(e) && e.op !== "reject";
/** Names the key from a measure on. An empty name leaves it to what the app hears. */
export function decideKey(edits: Edit[], measureId: string, before: string, after: string): Edit[] {
  const cleared = without(edits, (e) => namesKeyAt(e, measureId));
  return after ? [...cleared, { id: nextId(cleared), op: "set", field: "key", at: { measureId, offset: "0" }, before, after, by }] : cleared;
}

const list = (all: string[]): string => (all.length < 2 ? all.join() : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
/** What another signature did to the notes, in words. Nothing when no note has changed. */
export function notesInWords(now: Resigned[], before: Resigned[], score: Score): string {
  const was = new Map(before.map((n) => [n.id, n.to])), fresh = [...now.filter((n) => was.get(n.id) !== n.to).map((n) => ({ ...n, from: was.get(n.id) ?? n.from })), ...before.filter((n) => !now.some((x) => x.id === n.id)).map((n) => ({ ...n, from: n.to, to: n.from }))];
  if (!fresh.length) return "";
  const letter = (p: string): string => pretty(p.slice(0, -1)), kinds = new Set(fresh.map((n) => `${letter(n.from)} becomes ${letter(n.to)}`));
  const numbers = score.measures.filter((m) => fresh.some((n) => n.measureId === m.id)).map((m) => m.number), shown = numbers.length > 12 ? [...numbers.slice(0, 11), `${numbers.length - 11} more`] : numbers;
  return `${fresh.length} ${fresh.length === 1 ? "note follows" : "notes follow"} the signature: ${list([...kinds])}, in ${numbers.length === 1 ? "measure" : "measures"} ${list(shown)}.`;
}

// ---- The tempo and the style

/** A place where the speed is named. `at` counts quarter notes from the start of the measure. */
export interface SpeedMark { measure: number; at: number; bpm: number; words: string }
/** The measures that count as the start of the song. After a pickup, the first marks can stand at the first full measure. */
const opening = (score: Score): number => (score.measures[0]?.pickup && score.measures.length > 1 ? 1 : 0);
const NEAR = 1e-6;

/** Every place that names a speed, in the order of the page. Marks at both staves count once. */
export function speeds(score: Score): SpeedMark[] {
  const out: SpeedMark[] = [];
  score.measures.forEach((m, measure) => {
    for (const mark of m.marks) {
      const bpm = namedSpeed(mark.text, m.cut), same = out.findIndex((s) => s.measure === measure && Math.abs(s.at - mark.at) < NEAR);
      if (bpm === undefined) continue;
      // Of two at one place, the later one holds.
      if (same >= 0) out[same] = { measure, at: mark.at, bpm, words: mark.text }; else out.push({ measure, at: mark.at, bpm, words: mark.text });
    }
  });
  return out;
}

/** The speed at the start, as the page names it, and the changes after it. */
export function tempos(score: Score): { start: SpeedMark | null; later: SpeedMark[] } {
  const all = speeds(score), first = opening(score);
  return { start: all.find((s) => s.measure <= first) ?? null, later: all.filter((s) => s.measure > first) };
}

function remark(score: Score, edits: Edit[], measure: number, at: number | null, change: (words: string) => string | null): Edit[] {
  return score.measures[measure].marks.reduce((all, m) => {
    const now = at === null || Math.abs(m.at - at) < NEAR ? change(m.text) : null;
    return now === null || now === m.text ? all : decideMark(score, all, measure, m.at, m.text, now);
  }, edits);
}

/** Sets the speed at the start of the song. Changes later in the song keep theirs. */
export function decideStart(score: Score, edits: Edit[], bpm: number): Edit[] {
  const { start } = tempos(score);
  if (!start) return decideMark(score, edits, 0, 0, "", `= ${bpm}`);
  return Array.from({ length: opening(score) + 1 }, (_, i) => i).reduce((all, i) => remark(score, all, i, null, (w) => (namedSpeed(w, score.measures[i].cut) === undefined ? null : withSpeed(w, bpm))), edits);
}

/** Gives the song a new speed from a place on, or takes that change away with null. */
export function decideSpeed(score: Score, edits: Edit[], measure: number, at: number, bpm: number | null): Edit[] {
  const { cut, marks } = score.measures[measure];
  if (!marks.some((m) => Math.abs(m.at - at) < NEAR && namedSpeed(m.text, cut) !== undefined)) return bpm === null ? edits : decideMark(score, edits, measure, at, "", `= ${bpm}`);
  return remark(score, edits, measure, at, (w) => (namedSpeed(w, cut) === undefined ? null : bpm === null ? "" : withSpeed(w, bpm)));
}

/**
 * The first speed that a page names is the one the song begins with. So a new speed in the middle of a song that names none before it
 * would change the beginning too. This writes down the speed that the song has begun with so far.
 */
export const keepStart = (score: Score, edits: Edit[], measure: number, bpm: number): Edit[] =>
  measure > opening(score) && !tempos(score).start && !speeds(score).some((s) => s.measure < measure) ? decideMark(score, edits, 0, 0, "", `= ${bpm}`) : edits;

/** How much the song swings at the start, and the places where that changes. An amount is the share of the beat for the first of two eighths. */
export function styleOf(score: Score): { swing: number; later: { measure: number; at: number; share: number; words: string }[] } {
  const first = opening(score), marks = score.measures.flatMap((m, measure) => m.marks.flatMap((x) => { const share = swingOf(x.text); return share === undefined ? [] : [{ measure, at: x.at, share, words: x.text }]; }));
  return { swing: marks.filter((m) => m.measure <= first).at(-1)?.share ?? STRAIGHT, later: marks.filter((m) => m.measure > first).filter((m, i, all) => !all.slice(i + 1).some((x) => x.measure === m.measure && Math.abs(x.at - m.at) < NEAR)) };
}

const alike = (a: number | null, b: number | null): boolean => a === b || a !== null && b !== null && swingWords(a) === swingWords(b);
/** Sets how much the song swings at its start. */
export function decideStyle(score: Score, edits: Edit[], share: number): Edit[] {
  if (alike(styleOf(score).swing, share)) return edits;
  const all = Array.from({ length: opening(score) + 1 }, (_, i) => i), printed = all.some((i) => score.measures[i].marks.some((m) => swingOf(m.text) !== undefined));
  if (!printed) return decideMark(score, edits, 0, 0, "", swingWords(share));
  return all.reduce((now, i) => remark(score, now, i, null, (w) => (swingOf(w) === undefined ? null : withSwing(w, share))), edits);
}

/** Sets how much the song swings from a place on, or takes that change away with null. */
export function decideSwing(score: Score, edits: Edit[], { measure, at, share }: SwingRow): Edit[] {
  if (!score.measures[measure].marks.some((m) => Math.abs(m.at - at) < NEAR && swingOf(m.text) !== undefined)) return share === null ? edits : decideMark(score, edits, measure, at, "", swingWords(share));
  return remark(score, edits, measure, at, (w) => (swingOf(w) === undefined ? null : withSwing(w, share)));
}

// ---- Everything at once

export interface Row { measure: number; at: number; bpm: number | null }
export interface KeyRow { measure: number; fifths: number; /** The name that a person gives it, or nothing to go by what the app hears. */ name: string }
export interface Details { title: string; arranger: string; keys: KeyRow[]; start: number; changes: Row[]; /** How much the song swings at the start. */ swing: number; swings: SwingRow[] }

/** The song in the key of the page. */
export interface DetailsOf { xml: string; edits: Edit[]; score: Score; analysis: Analysis; texts: PageText[]; /** The speed that the song begins with now. */ bpm: number }

export function detailsOf(s: DetailsOf): Details {
  const signs = signaturesOf(s.xml, s.edits), text = (role: string): string => s.texts.find((t) => t.role === role)?.text ?? "", { start, later } = tempos(s.score);
  const places = signs.flatMap((fifths, measure) => (!measure || fifths !== signs[measure - 1] || s.edits.some((e) => namesKeyAt(e, s.score.measures[measure].id)) ? [{ measure, fifths, name: s.edits.findLast((e) => namesKeyAt(e, s.score.measures[measure].id))?.after ?? "" }] : []));
  const style = styleOf(s.score);
  return { title: text("title"), arranger: text("arranger"), keys: places, start: Math.round(start?.bpm ?? s.bpm), changes: later.map(({ measure, at, bpm }) => ({ measure, at, bpm: Math.round(bpm) })), swing: style.swing, swings: style.later.map(({ measure, at, share }) => ({ measure, at, share })) };
}

/** The key that the app hears where a measure begins, or soon after it. */
export function heardAt(s: Pick<DetailsOf, "score" | "analysis">, measure: number): string {
  const at = (id: string): number => s.score.measures.findIndex((m) => m.id === id), key = s.analysis.keys.findLast((k) => at(k.measureId) <= measure) ?? s.analysis.keys[0];
  return key ? `${key.tonic} ${key.mode}` : "";
}

/** The edits that turn the details as they are into those that a person wants. Together they are one decision. */
export function decideDetails(s: DetailsOf, want: Details): { edits: Edit[]; tempo: boolean; style: boolean } {
  const now = detailsOf(s), { score } = s;
  let edits = NAMES.reduce((all, f) => decideName(all, f, now[f], want[f]), s.edits);
  for (const k of want.keys) edits = decideSignature(s.xml, edits, score, k.measure, k.fifths);
  for (const k of want.keys) if (k.name !== (now.keys.find((x) => x.measure === k.measure)?.name ?? "")) edits = decideKey(edits, score.measures[k.measure].id, heardAt(s, k.measure), k.name);
  const beforeTempo = edits, changes = want.changes.filter((c) => { const was = now.changes.find((x) => x.measure === c.measure && Math.abs(x.at - c.at) < NEAR); return was ? was.bpm !== c.bpm : c.bpm !== null; });
  if (want.start !== now.start || changes.length && !tempos(score).start) edits = decideStart(score, edits, want.start);
  for (const c of changes) edits = decideSpeed(score, edits, c.measure, c.at, c.bpm);
  const beforeStyle = edits;
  // The style can stand in the same mark as the speed, which may just have changed.
  const timed = readScore(applyEdits(s.xml, edits, score.voices).xml, score.voices);
  edits = decideStyle(timed, edits, want.swing);
  for (const c of want.swings) if (!alike(now.swings.find((x) => x.measure === c.measure && Math.abs(x.at - c.at) < NEAR)?.share ?? null, c.share)) edits = decideSwing(timed, edits, c);
  const old = new Set(s.edits.map((e) => e.id)), fresh = edits.filter((e) => !old.has(e.id)), group = fresh.length > 1 ? { group: `g-${fresh[0].id}` } : {};
  return { edits: edits.map((e) => (old.has(e.id) ? e : { ...e, ...group })), tempo: beforeStyle !== beforeTempo, style: edits !== beforeStyle };
}

// ---- The window

/** Where a new tempo is to begin, when a person asked for one at a place in the music. */
export interface Spot { measure: number; at: number }

/** Shows the details and lets a person change them. Gives null when they cancel. */
export function askDetails(root: HTMLElement, s: DetailsOf, more: { spot?: Spot; transposed?: string; notes: string; listen: Omit<Listen, "song"> & { song(want: Details, measure: number): Promise<void> } }): Promise<(Details & { notes: string }) | null> {
  const now = detailsOf(s), { score } = s, { measures } = score, first = opening(score) + 1;
  return new Promise((resolve) => {
    const title = h("input", { type: "text", id: "details-title", value: now.title, autocomplete: "off", maxlength: 200 }), arranger = h("input", { type: "text", id: "details-arranger", value: now.arranger, autocomplete: "off", maxlength: 200, placeholder: "Arranged by" });
    const measureList = (id: string, chosen: number, label: string, from = 1): HTMLSelectElement => h("select", { id, "aria-label": label }, ...measures.map((m, i) => (i >= from ? h("option", { value: i, selected: i === chosen }, `Measure ${m.number}`) : null)));
    const remove = (label: string, act: () => void): HTMLElement => h("button", { type: "button", class: "small", "aria-label": label, onclick: act }, "Remove");

    // The key: a signature and a name for each stretch of the song.
    const keyRows = h("div", { class: "detail-rows" }), effect = h("p", { class: "hint", role: "status", id: "details-effect" });
    let keys: { of: () => KeyRow; gone: boolean }[] = [], count = 0;
    const wanted = (): KeyRow[] => {
      const out: KeyRow[] = [];
      // A change that is removed goes on with the signature before it.
      for (const k of keys.map((x) => ({ ...x.of(), gone: x.gone })).sort((a, b) => a.measure - b.measure)) out.push({ measure: k.measure, fifths: k.gone ? out.at(-1)!.fifths : k.fifths, name: k.gone ? "" : k.name });
      return out;
    };
    const before = correctSignatures(s.xml, s.edits).changed;
    const tellNotes = (): void => {
      const edits = wanted().reduce((all, k) => decideSignature(s.xml, all, score, k.measure, k.fifths), s.edits), words = edits === s.edits ? "" : notesInWords(correctSignatures(s.xml, edits).changed, before, score);
      effect.textContent = words && `${words} Notes with a sign of their own stay as they are.`;
    };
    function addKey(k: KeyRow, fresh: boolean): HTMLElement {
      const n = ++count, where = fresh ? measureList(`details-key-at-${n}`, k.measure, "Where the key changes") : null, place = k.measure ? `From measure ${measures[k.measure].number}` : "From the start";
      const signature = h("select", { id: n === 1 ? "details-signature" : `details-signature-${n}`, "aria-label": `Key signature, ${place.toLowerCase()}`, onchange: () => tellNotes() },
        ...SIGNATURES.map((f) => h("option", { value: f, selected: f === k.fifths }, `${signatureName(f).replace(/^n/, "N")} (${pretty(majorOf(f))} major, ${pretty(minorOf(f))} minor)`)));
      const heard = heardAt(s, k.measure), name = h("select", { id: n === 1 ? "details-key" : `details-key-${n}`, "aria-label": `Key, ${place.toLowerCase()}` },
        h("option", { value: "" }, fresh || !heard || k.name ? "As the app hears it" : `As heard: ${pretty(heard)}`), ...KEYS.map((x) => h("option", { value: x, selected: x === k.name }, pretty(x))));
      signature.addEventListener("change", () => { name.options[0].textContent = "As the app hears it"; });
      const row = { gone: false, of: (): KeyRow => ({ measure: where ? Number(where.value) : k.measure, fifths: Number(signature.value), name: name.value }) };
      where?.addEventListener("change", tellNotes);
      keys.push(row);
      const line = h("div", { class: "detail-row key", role: "group", "aria-label": place }, where ?? h("strong", {}, place), signature, name, k.measure > 0 && remove(`Remove the key change, ${place.toLowerCase()}`, () => {
        if (fresh) keys = keys.filter((x) => x !== row); else row.gone = true;
        line.remove();
        tellNotes();
      }));
      keyRows.append(line);
      return line;
    }
    for (const k of now.keys) addKey(k, false);

    const named = (c: { measure: number; at: number }): string => `measure ${measures[c.measure].number}${c.at ? `, beat ${Number((c.at + 1).toFixed(2))}` : ""}`;
    /** Where something begins: fields for a new change, or the name of a place that is kept. */
    function place(kind: "tempo" | "swing", c: { measure: number; at: number }, fresh: boolean): Place {
      if (!fresh) return { name: `from ${named(c)}`, nodes: [h("strong", {}, `From ${named(c)}`)], of: () => ({ measure: c.measure, at: c.at }) };
      const n = ++count, where = measureList(`details-${kind}-at-${n}`, c.measure, `Measure where the ${kind} changes`, first), beat = h("select", { id: `details-${kind}-beat-${n}`, "aria-label": `Beat where the ${kind} changes` });
      const beats = (): void => { const m = measures[Number(where.value)], chosen = beat.value || String(c.at); beat.replaceChildren(...Array.from({ length: Math.max(1, Math.round(m.length / score.ticksPerQuarter)) }, (_, i) => h("option", { value: i, selected: String(i) === chosen }, `beat ${i + 1}`))); };
      beats();
      where.addEventListener("change", beats);
      return { name: "from a measure", nodes: [where, beat], of: () => ({ measure: Number(where.value), at: Number(beat.value) }) };
    }

    // The tempo: how fast the song begins, and the places where that changes.
    const unit = h("select", { id: "details-unit", "aria-label": "What is counted", onchange: () => { for (const f of fields) f.show(); } }, h("option", { value: 1 }, "quarter notes a minute"), h("option", { value: 2, selected: measures[0]?.cut }, "half notes a minute"), h("option", { value: 1.5 }, "dotted quarters a minute"));
    const fields: { show(): void; of(): number }[] = [];
    /** A speed that is shown in the chosen unit and kept in quarter notes. */
    function speedField(id: string, label: string, bpm: number | null): { input: HTMLInputElement; of(): number } {
      const input = h("input", { type: "number", id, "aria-label": label, step: "any", required: true });
      let kept = bpm;
      const each = (): number => Number(unit.value), field = {
        input, of: () => kept ?? 0,
        show() { input.min = String(Math.ceil(SLOWEST / each())); input.max = String(Math.floor(FASTEST / each())); input.value = kept === null ? "" : String(Number((kept / each()).toFixed(1))); },
      };
      input.addEventListener("input", () => { kept = input.value ? Math.round(Number(input.value) * each()) : null; });
      field.show();
      fields.push(field);
      return field;
    }
    const start = speedField("details-tempo", "Tempo from the start", now.start), tempoRows = h("div", { class: "detail-rows" }, h("div", { class: "detail-row" }, h("strong", {}, "From the start"), start.input, unit));
    let changes: (() => Row)[] = [];
    function addSpeed(c: Row, fresh: boolean): HTMLInputElement {
      const n = ++count, there = place("tempo", c, fresh), words = fresh ? "" : tempos(score).later.find((x) => x.measure === c.measure && x.at === c.at)?.words ?? "";
      const field = speedField(`details-tempo-${n}`, `Tempo ${fresh ? "from there" : there.name} on`, c.bpm), row = (): Row => ({ ...there.of(), bpm: field.of() });
      changes.push(row);
      const line = h("div", { class: "detail-row", role: "group", "aria-label": `Tempo ${there.name} on` }, ...there.nodes, field.input, words && !/^=/.test(words) && h("small", {}, `“${words}”`), remove(`Remove the tempo change${fresh ? "" : ` ${there.name}`}`, () => {
        changes = changes.filter((x) => x !== row);
        if (!fresh) changes.push(() => ({ ...c, bpm: null }));
        line.remove();
      }));
      tempoRows.append(line);
      return field.input;
    }
    for (const c of now.changes) addSpeed(c, false);

    const later = measures.length > first, next = Math.min(measures.length - 1, Math.max(first, more.spot?.measure ?? first));
    const notes = notesBox(more.notes);
    const all = (): Details => ({ title: title.value, arranger: arranger.value, keys: wanted(), start: start.of(), changes: changes.map((c) => c()), ...swing.of() });
    const swing = swingPage({ score, swing: now.swing, swings: now.swings, bpm: () => start.of() || now.start, place: later ? (fixed) => place("swing", fixed ?? { measure: next, at: 0 }, !fixed) : null, listen: { ...more.listen, song: (measure) => more.listen.song(all(), measure) } });

    const pages: { id: string; name: string; nodes: (Node | string | null | false | undefined)[] }[] = [
      { id: "info", name: "Title and notes", nodes: [
        h("label", { class: "field", for: "details-title" }, "Title", title), h("label", { class: "field", for: "details-arranger" }, "Arranger", arranger),
        h("p", { class: "credit-note", id: "details-credit" }, "Please give credit where it is due: name the people who made this music as the page does. Correcting a name here doesn't change who owns the song or the arrangement, and copyright still applies when you copy, share or perform it."),
        notes.el] },
      { id: "key", name: "Key signature", nodes: [
        h("p", { class: "hint" }, "Go by what is printed at the start of each line."), more.transposed && h("p", { class: "hint" }, more.transposed), keyRows, effect,
        measures.length > 1 && h("div", { class: "row" }, h("button", { type: "button", class: "small", id: "details-add-key", onclick: () => { addKey({ measure: Math.max(1, more.spot?.measure ?? 1), fifths: wanted().findLast((k) => k.measure <= Math.max(1, more.spot?.measure ?? 1))!.fifths, name: "" }, true).querySelector("select")!.focus(); } }, "Add a key change"),
          ...explained("details-key-help", "What does this do?", [
            "It tells the app about a new key signature that is printed on the page and that the app missed.",
            "No note moves on the staff, and none gets a new ♯ or ♭ of its own. From that measure on, the notes follow the new signature: with one flat, for example, every B without a sign of its own sounds as B♭. The chords are then named again.",
            "To move the music higher or lower, use “Transpose” under Control instead."]))] },
      { id: "tempo", name: "Tempo", nodes: [h("p", { class: "hint" }, "A new tempo holds until the next one. Playing and new singing both follow it."), tempoRows, later && h("button", { type: "button", class: "small", id: "details-add-tempo", onclick: () => addSpeed({ measure: next, at: 0, bpm: null }, true).focus() }, "Add a tempo change")] },
      { id: "swing", name: "Swing", nodes: swing.nodes },
    ];
    const tabs = pages.map(({ id, name }, i) => h("button", { type: "button", role: "tab", id: `details-tab-${id}`, "aria-controls": `details-page-${id}`, onclick: () => open(i), onkeydown: ((e: KeyboardEvent) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i + pages.length - 1, Home: 0, End: pages.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      open(to % pages.length);
      tabs[to % pages.length].focus();
    }) as EventListener }, name));
    const panels = pages.map(({ id, nodes }) => h("div", { role: "tabpanel", id: `details-page-${id}`, class: "details-page", "aria-labelledby": `details-tab-${id}` }, ...nodes));
    function open(at: number): void {
      tabs.forEach((t, i) => { t.setAttribute("aria-selected", String(i === at)); t.setAttribute("tabindex", i === at ? "0" : "-1"); });
      panels.forEach((p, i) => { p.hidden = i !== at; });
    }
    open(more.spot ? 2 : 0);

    const form = h("form", { method: "dialog" }, h("div", { class: "details-tabs", role: "tablist", "aria-label": "Song details" }, ...tabs), h("div", { class: "details-pages" }, ...panels),
      h("div", { class: "row end" }, h("button", { class: "plain", value: "cancel", formnovalidate: true }, "Cancel"), h("button", { class: "strong", value: "commit" }, "Commit these details")));
    const dialog = h("dialog", { class: "ask details", "aria-labelledby": "details-heading" }, h("h2", { id: "details-heading" }, "Song details"), form);
    // Enter in a field commits, where a browser would press the first button, which cancels.
    form.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); form.requestSubmit(form.querySelector<HTMLButtonElement>(".row.end button.strong")); } });
    // A field that needs an answer may be on another page, where the browser could not show it.
    form.addEventListener("invalid", (e) => { if (e.target === form.querySelector(":invalid")) open(panels.findIndex((p) => p.contains(e.target as Node))); }, true);
    dialog.addEventListener("close", () => {
      more.listen.stop();
      dialog.remove();
      resolve(dialog.returnValue === "commit" ? { ...all(), notes: notes.of() } : null);
    });
    root.append(dialog);
    dialog.showModal();
    tabs[more.spot ? 2 : 0].focus();
    if (more.spot) {
      const known = more.spot.measure < first;
      const field = known ? start.input : addSpeed({ measure: more.spot.measure, at: Math.floor(more.spot.at + NEAR), bpm: null }, true);
      field.focus();
      field.scrollIntoView({ block: "center" });
    }
  });
}

/** A button that explains something in a small window beside it, when one points at it, moves to it or presses it. */
function explained(id: string, name: string, words: string[]): HTMLElement[] {
  const tip = h("div", { id, class: "explained", role: "tooltip", popover: "manual" }, ...words.map((w) => h("p", {}, w)));
  let waiting = 0;
  const shown = (): boolean => tip.matches(":popover-open");
  const show = (): void => {
    clearTimeout(waiting);
    if (shown()) return;
    tip.showPopover();
    const at = button.getBoundingClientRect(), { width, height } = tip.getBoundingClientRect(), above = at.bottom + 8 + height > innerHeight && at.top > height + 8;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, at.left))}px`;
    tip.style.top = `${above ? at.top - height - 8 : Math.max(8, Math.min(innerHeight - height - 8, at.bottom + 8))}px`;
  };
  const hide = (): void => { clearTimeout(waiting); if (shown()) tip.hidePopover(); };
  // One can move the pointer onto the text without losing it.
  const soon = (): void => { clearTimeout(waiting); waiting = window.setTimeout(hide, 200); };
  const button = h("button", { type: "button", class: "link", "aria-describedby": id, onmouseenter: show, onmouseleave: soon, onfocus: show, onblur: hide, onclick: show, onkeydown: ((e: KeyboardEvent) => { if (e.key === "Escape" && shown()) { e.preventDefault(); e.stopPropagation(); hide(); } }) as EventListener }, name);
  tip.addEventListener("mouseenter", () => clearTimeout(waiting));
  tip.addEventListener("mouseleave", soon);
  return [button, tip];
}
