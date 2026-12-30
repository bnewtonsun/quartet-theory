/** Puts right a key signature that was misread, and the notes under it. contract/README.md has the rules under "The key signature".
 *  contract/signature.py follows the same ones, and contract/signature-cases.json keeps the two alike. */
import { respellMeasure } from "./accidentals.ts";
import type { Edit } from "./contract.ts";
import { keyAlter, pitchName } from "./pitch.ts";
import { child, drop, insertBefore, kids, make, num, parseXml, text, toXml } from "./xml.ts";

const applied = (e: Edit): boolean => (e.status ?? "applied") === "applied";
export const isSignature = (e: Edit): boolean => e.field === "key-signature" && e.op === "set" && applied(e) && e.at !== undefined;

/** A note that sounds different under the new signature. */
export interface Resigned { id: string; measureId: string; from: string; to: string }

/** The signature in each measure of a part, as the file has it. A change inside a measure counts for all of it. */
function written(measures: Element[]): number[] {
  let now = 0;
  return measures.map((m) => { for (const a of kids(m, "attributes")) for (const k of kids(a, "key")) if (child(k, "fifths")) now = num(child(k, "fifths")); return now; });
}

/** The signature of each measure after the corrections. */
function wanted(ids: string[], old: number[], edits: Edit[]): number[] {
  const said = new Map(edits.filter(isSignature).map((e) => [e.at!.measureId, Number(e.after)]));
  let now: number | undefined;
  return ids.map((id, i) => {
    if (said.has(id)) now = said.get(id); else if (i > 0 && old[i] !== old[i - 1]) now = undefined;
    return now ?? old[i];
  });
}

/** The signature of each measure after the corrections. */
export function signaturesOf(xml: string, edits: Edit[]): number[] {
  const part = kids(parseXml(xml).documentElement, "part")[0], measures = part ? kids(part, "measure") : [];
  return wanted(measures.map((m) => m.getAttribute("id") ?? ""), written(measures), edits);
}

export function correctSignatures(xml: string, edits: Edit[]): { xml: string; changed: Resigned[] } {
  // One that was undone counts here too, because a note may have been corrected while it held.
  if (!edits.some((e) => e.field === "key-signature")) return { xml, changed: [] };
  /** What the first correction of a note found there. The note has to be that, or the correction would not fit. */
  const found = new Map<string, string>();
  for (const e of edits) if (e.noteId && e.field === "pitch" && applied(e) && (e.op === "set" || e.op === "confirm") && e.before && !found.has(e.noteId)) found.set(e.noteId, e.before);
  const doc = parseXml(xml), changed: Resigned[] = [];
  let same = true;
  for (const part of kids(doc.documentElement, "part")) {
    const measures = kids(part, "measure"), old = written(measures), now = wanted(measures.map((m) => m.getAttribute("id") ?? ""), old, edits);
    const moves = now.some((n, i) => n !== old[i]);
    if (moves) same = false;
    /** What each singer's tied notes were and are, as they go on. */
    const held = new Map<string, { was: number; is: number }>();
    measures.forEach((m, i) => {
      const timed: { at: number; note: Element }[] = [];
      let t = 0, last = 0;
      for (const el of kids(m)) {
        const d = num(child(el, "duration"));
        if (el.tagName === "backup") t -= d; else if (el.tagName === "forward") t += d;
        else if (el.tagName === "note") { const at = child(el, "chord") ? last : t; timed.push({ at, note: el }); if (!child(el, "chord") && !child(el, "grace")) { last = t; t += d; } }
      }
      const signed = new Map<string, number>(), marked = ({ note }: { note: Element }): number => Number(!child(note, "accidental"));
      for (const { note } of timed.sort((a, b) => a.at - b.at || marked(a) - marked(b))) {
        const p = child(note, "pitch");
        if (!p) continue;
        const step = text(child(p, "step")), octave = num(child(p, "octave")), was = num(child(p, "alter")), id = note.getAttribute("id") ?? "", grace = child(note, "grace") !== undefined;
        const line = `${text(child(note, "staff"))}/${step}${octave}`, own = `${text(child(note, "voice"))}/${step}${octave}`, before = held.get(own);
        let is = was;
        const settled = found.get(id)?.match(/^([A-G])([#b]*)(\d)$/);
        if (before?.was === was && !child(note, "accidental") && !grace) is = before.is;
        else if (child(note, "accidental") || was !== (signed.get(line) ?? keyAlter(step, old[i]))) { if (!grace) signed.set(line, was); }
        else if (!signed.has(line)) is = keyAlter(step, now[i]);
        if (settled && settled[1] === step && Number(settled[3]) === octave) is = settled[2].length * (settled[2].startsWith("b") ? -1 : 1);
        if (!grace) { held.delete(own); if (kids(note, "tie").some((x) => x.getAttribute("type") === "start")) held.set(own, { was, is }); }
        if (is === was) continue;
        same = false;
        drop(child(p, "alter"));
        if (is) p.insertBefore(make(doc, "alter", String(is)), child(p, "octave")!);
        if (!grace) changed.push({ id, measureId: m.getAttribute("id") ?? "", from: pitchName({ step, alter: was, octave }), to: pitchName({ step, alter: is, octave }) });
      }
      if (!moves) return;
      // A signature is written where it changes, and one that only says the same again would look like a change.
      for (const a of kids(m, "attributes")) { for (const k of kids(a, "key")) drop(k); if (!kids(a).length) drop(a); }
      if (i && now[i] === now[i - 1]) return;
      const key = make(doc, "key");
      key.appendChild(make(doc, "fifths", String(now[i])));
      let into = kids(m, "attributes")[0];
      if (!into || kids(m).slice(0, kids(m).indexOf(into)).some((x) => ["note", "backup", "forward"].includes(x.tagName))) m.insertBefore(into = make(doc, "attributes"), kids(m).find((x) => x.tagName !== "print") ?? null);
      insertBefore(into, key, ["time", "staves", "part-symbol", "instruments", "clef", "staff-details", "transpose", "directive", "measure-style"]);
    });
    measures.forEach((m, i) => { if (now[i] !== old[i] || changed.some((n) => n.measureId === m.getAttribute("id"))) respellMeasure(doc, m, new Set(kids(m, "note"))); });
  }
  return same ? { xml, changed } : { xml: toXml(doc), changed };
}
