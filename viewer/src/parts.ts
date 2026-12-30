/** Draws only the parts that a person wants to see. The song itself keeps all of them. */
import type { Score } from "./score.ts";
import { sharedWords } from "./shared.ts";
import { after, child, drop, insertBefore, kids, make, num, parseXml, text, toXml } from "./xml.ts";

export interface SomeParts {
  xml: string;
  /** Words printed for a hidden singer that stand under another one's note now: the note they belong to, and the note they are drawn at. */
  lent: Map<string, string>;
}

const lineOf = (note: Element): string => text(child(note, "voice")) || "1";
/** What moves to the new top staff when the staff that had it is hidden: signs above the music, and what stands at the barlines. */
const FOR_ALL = ["direction", "barline"];

/** A copy of the score with only the voices in `shown`. A staff that has none of them is left out. */
export function onlyVoices(xml: string, score: Score, shown: Set<string>): SomeParts {
  const doc = parseXml(xml), lent = lendWords(doc, score, shown);
  const parts = kids(doc.documentElement, "part"), seen = (part: Element): Set<string> => new Set(score.voices.filter((v) => v.part === part.getAttribute("id") && shown.has(v.id)).map((v) => v.voice));
  const staying = parts.filter((p) => seen(p).size);
  if (!staying.length) return { xml, lent: new Map() };
  if (staying[0] !== parts[0]) moveSigns(parts[0], staying[0]);
  for (const part of parts) {
    if (staying.includes(part)) {
      thin(doc, part, seen(part));
      const its = score.voices.filter((v) => v.part === part.getAttribute("id")), names = its.filter((v) => shown.has(v.id)).map((v) => v.name);
      const named = names.length < its.length && kids(doc.documentElement, "part-list").flatMap((list) => kids(list, "score-part")).find((el) => el.getAttribute("id") === part.getAttribute("id"));
      if (named) for (const el of kids(named, "part-name")) if (text(el)) el.textContent = names.join(" / ");
      continue;
    }
    drop(part);
    // A bracket around staves would lose one of its ends.
    for (const list of kids(doc.documentElement, "part-list")) for (const el of kids(list)) if (el.tagName === "part-group" || el.getAttribute("id") === part.getAttribute("id")) drop(el);
  }
  return { xml: toXml(doc), lent };
}

/** Where words are printed for one singer and sung by several, they go to the first singer in view when the one who has them is hidden. */
function lendWords(doc: Document, score: Score, shown: Set<string>): Map<string, string> {
  const lent = new Map<string, string>(), elements = new Map<string, Element>();
  for (const part of kids(doc.documentElement, "part")) for (const m of kids(part, "measure")) for (const n of kids(m, "note")) elements.set(n.getAttribute("id") ?? "", n);
  const byMeasure = Map.groupBy(score.notes, (n) => n.measure);
  for (const [measure, notes] of byMeasure) {
    const given = new Set<number>(), here = { ...score, notes };
    for (const { id: voice } of score.voices) {
      if (!shown.has(voice)) continue;
      const from = sharedWords(here, measure, voice)?.voice;
      if (!from || shown.has(from)) continue;
      for (const n of notes) {
        const source = n.voice === voice && n.pitch && !n.tieStop && !given.has(n.start) ? notes.find((x) => x.voice === from && x.start === n.start && x.lyrics.some(Boolean)) : undefined;
        const into = elements.get(n.id), words = source && elements.get(source.id);
        if (!into || !words) continue;
        for (const l of kids(words, "lyric")) {
          const copy = l.cloneNode(true) as Element;
          copy.removeAttribute("placement");
          copy.removeAttribute("default-y");
          insertBefore(into, copy, after("lyric"));
        }
        given.add(n.start);
        lent.set(source!.id, n.id);
      }
    }
  }
  return lent;
}

/** The elements of a measure, each with the time at which it begins, in quarter notes. */
function timeline(measure: Element, divisions: number): { all: { el: Element; at: number }[]; divisions: number } {
  let now = 0, last = 0;
  const all: { el: Element; at: number }[] = [];
  for (const el of kids(measure)) {
    if (el.tagName === "attributes") divisions = num(child(el, "divisions")) || divisions;
    const length = num(child(el, "duration")) / divisions;
    if (el.tagName === "backup") { now -= length; continue; }
    if (el.tagName === "forward") { now += length; continue; }
    all.push({ el, at: child(el, "chord") ? last : now });
    if (el.tagName === "note" && !child(el, "chord")) { last = now; now += length; }
  }
  return { all, divisions };
}

function moveSigns(from: Element, to: Element): void {
  const into = kids(to, "measure");
  let theirs = 1, ours = 1;
  kids(from, "measure").forEach((m, i) => {
    const source = timeline(m, theirs);
    theirs = source.divisions;
    if (!into[i]) return;
    const target = timeline(into[i], ours);
    ours = target.divisions;
    for (const { el, at } of source.all) {
      if (!FOR_ALL.includes(el.tagName)) continue;
      drop(el);
      for (const old of ["staff", "voice"]) drop(child(el, old));
      const offset = child(el, "offset");
      if (offset) offset.textContent = String(Math.round((num(offset) * ours) / theirs));
      if (el.tagName === "barline") {
        const side = el.getAttribute("location") ?? "right", same = kids(into[i], "barline").find((b) => (b.getAttribute("location") ?? "right") === side);
        if (same) into[i].replaceChild(el, same); else into[i].insertBefore(el, side === "left" ? into[i].firstChild : null);
        continue;
      }
      // Before the first note that begins there or later, while the first singer's line goes on.
      const next = target.all.find((x) => x.el.tagName === "note" && x.at >= at - 1e-6);
      into[i].insertBefore(el, next?.el ?? target.all.find((x) => x.el.tagName === "note")?.el ?? null);
      if (!next) { drop(offset); el.appendChild(make(el.ownerDocument, "offset", String(Math.round(at * ours)))); }
    }
  });
}

/** Leaves only some voices on the staves of a part, and only the staves that they use. */
function thin(doc: Document, part: Element, voices: Set<string>): void {
  const all = kids(part, "measure").flatMap((m) => kids(m, "note")), lines = new Set(all.map(lineOf));
  if ([...lines].every((v) => voices.has(v))) return;
  const staffOf = (el: Element): string => text(child(el, "staff")) || "1";
  const staves = [...new Set(all.filter((n) => voices.has(lineOf(n)) && child(n, "pitch")).map(staffOf))].sort(), many = new Set(all.map(staffOf)).size > 1;
  let divisions = 1;
  for (const m of kids(part, "measure")) {
    const line = timeline(m, divisions), notes = line.all.filter((x) => x.el.tagName === "note");
    divisions = line.divisions;
    // A rest is often printed once for both singers of a staff.
    if (!notes.some((x) => voices.has(lineOf(x.el))) && notes.every((x) => child(x.el, "rest"))) {
      const one = lineOf(notes[0]?.el ?? m);
      for (const x of notes) if (lineOf(x.el) === one) child(x.el, "voice") ? (child(x.el, "voice")!.textContent = [...voices][0]) : insertBefore(x.el, make(doc, "voice", [...voices][0]), after("voice"));
    }
    for (const el of kids(m)) if (["backup", "forward", "note"].includes(el.tagName) && !(el.tagName === "note" && voices.has(lineOf(el)))) drop(el);
    let now = 0;
    for (const { el, at } of line.all) {
      if (el.parentNode !== m) continue;
      if (many) reduceStaves(el, staves);
      if (child(el, "chord")) continue;
      const away = Math.round((at - now) * divisions);
      if (away) {
        const move = make(doc, away > 0 ? "forward" : "backup");
        move.appendChild(make(doc, "duration", String(Math.abs(away))));
        m.insertBefore(move, el);
      }
      now = at + (el.tagName === "note" ? num(child(el, "duration")) / divisions : 0);
      // With a staff to itself, a line has its stems and rests where one voice has them.
      if (el.tagName !== "note" || new Set(voices).size > 1) continue;
      drop(child(el, "stem"));
      for (const place of ["display-step", "display-octave"]) drop(child(el, "rest", place));
    }
    for (const n of kids(m, "note")) if (voices.size === 1 && child(n, "chord")) drop(child(n, "stem"));
  }
}

/** Numbers the staves that stay from 1, and leaves out what belongs to the others. */
function reduceStaves(el: Element, staves: string[]): void {
  if (el.tagName === "attributes") {
    const count = child(el, "staves");
    if (count) count.textContent = String(staves.length);
    for (const k of kids(el)) {
      const its = k.getAttribute("number") ?? (k.tagName === "clef" ? "1" : null);
      if (its === null) continue;
      if (staves.includes(its)) k.setAttribute("number", String(staves.indexOf(its) + 1)); else drop(k);
    }
  }
  const staff = child(el, "staff");
  if (staff) staff.textContent = String(Math.max(0, staves.indexOf(text(staff))) + 1);
}
