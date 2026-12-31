/** The sharps, flats and naturals that a measure needs in print. */
import { keyAlter } from "./pitch.ts";
import { after, child, drop, insertBefore, kids, make, num, text } from "./xml.ts";

export const SIGNS: Record<number, string> = { [-2]: "flat-flat", [-1]: "flat", 0: "natural", 1: "sharp", 2: "double-sharp" };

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
