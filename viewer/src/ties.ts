/** Keeps ties true to the notes: one holds only while the singer's next note has the same sound and follows without a gap. */
import { after, child, drop, insertBefore, kids, make, num, text } from "./xml.ts";

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NEAR = 1e-6;

interface Sung { el: Element; start: number; end: number; sound: number }

function soundOf(note: Element): number {
  const p = child(note, "pitch")!;
  return SEMITONES[text(child(p, "step"))] + num(child(p, "alter")) + 12 * num(child(p, "octave"));
}

/** Writes both ends of every tie that holds and removes the rest. Gives the ids of notes whose tie led nowhere. */
export function settleTies(doc: Document): Set<string> {
  const loose = new Set<string>();
  const parts = kids(doc.documentElement, "part").map((part) => {
    let divisions = 1;
    return kids(part, "measure").map((m) => {
      for (const a of kids(m, "attributes")) divisions = num(child(a, "divisions")) || divisions;
      const lines = new Map<string, Sung[]>();
      let t = 0, last = 0, full = 0;
      for (const el of kids(m)) {
        const d = num(child(el, "duration")) / divisions;
        if (el.tagName === "backup") t -= d;
        else if (el.tagName === "forward") t += d;
        else if (el.tagName === "note" && !child(el, "grace")) {
          const start = child(el, "chord") ? last : t, line = text(child(el, "voice")) || "1";
          if (child(el, "pitch")) lines.set(line, [...(lines.get(line) ?? []), { el, start, end: start + d, sound: soundOf(el) }]);
          if (!child(el, "chord")) { last = t; t += d; }
          full = Math.max(full, start + d);
        }
      }
      return { lines, full };
    });
  });
  const count = Math.max(0, ...parts.map((p) => p.length));
  const full = Array.from({ length: count }, (_, i) => Math.max(0, ...parts.map((p) => p[i]?.full ?? 0)));
  for (const measures of parts) {
    const reached = new Set<Element>();
    measures.forEach(({ lines }, i) => {
      for (const [line, notes] of lines) for (const n of notes) {
        const marks = kids(n.el, "tie").filter((x) => x.getAttribute("type") === "start");
        if (!marks.length) { mark(doc, n.el, "start", false); continue; }
        const [there, start] = n.end >= full[i] - NEAR ? [measures[i + 1]?.lines.get(line), 0] : [notes, n.end];
        const next = there?.find((x) => Math.abs(x.start - start) < NEAR && x.sound === n.sound);
        if (next) reached.add(next.el); else loose.add(n.el.getAttribute("id") ?? "");
        mark(doc, n.el, "start", Boolean(next));
      }
    });
    for (const { lines } of measures) for (const notes of lines.values()) for (const n of notes) mark(doc, n.el, "stop", reached.has(n.el));
  }
  return loose;
}

/** Sets both the sign for the sound and the printed curve. */
function mark(doc: Document, note: Element, type: "start" | "stop", on: boolean): void {
  const has = (parent: Element, name: string): Element[] => kids(parent, name).filter((x) => x.getAttribute("type") === type);
  let notations = child(note, "notations");
  if (!on) {
    has(note, "tie").forEach(drop);
    if (notations) { has(notations, "tied").forEach(drop); if (!kids(notations).length) drop(notations); }
    return;
  }
  if (!has(note, "tie").length) insertBefore(note, make(doc, "tie", "", { type }), after("tie"));
  if (!notations) { notations = make(doc, "notations"); insertBefore(note, notations, after("notations")); }
  if (!has(notations, "tied").length) notations.insertBefore(make(doc, "tied", "", { type }), notations.firstChild);
}
