/** What the page prints about the order of singing, the speed and the loudness, and what it means.
 *  The rules are those of contract/README.md, and contract/performance-cases.json keeps this file and performance.py alike. */
import RULES from "../../contract/performance.json" with { type: "json" };
import { child, drop, kids, make, num, text } from "./xml.ts";

/** A printed text such as "rit." or "mf". The place is in quarter notes from the start of the measure. */
export interface Mark { at: number; part: string | null; text: string }
/** Speeds and levels from a place on, in quarter notes. */
export type Steps = [at: number, value: number][];
/** A measure as it is sung. `held` are the ends of fermatas and `onsets` the starts of notes. In a `compound` measure, such as 6/8, eighth notes are counted. */
export interface Bar { at: number; size: number; cut: boolean; compound?: boolean; marks: Mark[]; held: number[]; onsets: number[] }

/** Such as 4 and 4, or 6 and 8. */
export type Meter = [beats: number, unit: number];

interface Rule { pattern: string; kind?: string; times?: number; bpm?: number; add?: number; swing?: boolean }
const WEDGES: Record<string, string> = { crescendo: "crescendo hairpin", diminuendo: "diminuendo hairpin", stop: "hairpin ends" };
const JUMPS: Record<string, string> = { segno: "segno", coda: "coda", tocoda: "to-coda", fine: "fine", dacapo: "da-capo", dalsegno: "dal-segno" };
const ORDER = ["repeat-start", "ending", "repeat-end", ...Object.values(JUMPS)];
const LEVELS = RULES.levels as Record<string, number>, STRESS = RULES.stress as Record<string, number>;
export const LOUDNESS_SIGNS = [...new Set([...Object.keys(LEVELS), ...Object.keys(STRESS).filter((s) => !s.includes("accent"))])];
const QUARTERS: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5 };
/** Places are sums of fractions, so they are compared loosely. */
const NEAR = 1e-6;

// ---- What is printed

const rank = (sign: string): number => ORDER.findIndex((name) => new RegExp(`^${name}(-\\d+)*$`).test(sign));
export const signsText = (signs: string[]): string => [...signs].sort((a, b) => rank(a) - rank(b)).join(" ");

interface Found { signs: string[]; marks: (Mark & { el: Element })[]; }

/** The signs and marks of every measure, in the order of the measures. */
export function readSigns(parts: Element[]): Found[] {
  const out: Found[] = [];
  for (const part of parts) {
    let divisions = 1, open = "";
    const name = part.getAttribute("id") ?? "";
    kids(part, "measure").forEach((m, index) => {
      const mine = out[index] ??= { signs: [], marks: [] };
      const add = (sign: string): void => { if (!mine.signs.includes(sign)) mine.signs.push(sign); };
      let t = 0, closes = false;
      const note = (at: number, words: string, el: Element): void => { if (words && !mine.marks.some((x) => x.part === name && x.text === words && Math.abs(x.at - at) < NEAR)) mine.marks.push({ at, part: name, text: words, el }); };
      for (const el of kids(m)) {
        const ticks = num(child(el, "duration")) / divisions;
        if (el.tagName === "attributes") divisions = num(child(el, "divisions")) || divisions;
        else if (el.tagName === "backup") t -= ticks;
        else if (el.tagName === "forward") t += ticks;
        else if (el.tagName === "note" && !child(el, "grace") && !child(el, "chord")) t += ticks;
        else if (el.tagName === "barline") {
          const repeat = child(el, "repeat"), ending = child(el, "ending"), times = repeat?.getAttribute("times") || "2";
          if (repeat) add(repeat.getAttribute("direction") === "forward" ? "repeat-start" : `repeat-end${times === "2" ? "" : `-${times}`}`);
          if (ending?.getAttribute("type") === "start") open = `ending-${(ending.getAttribute("number")?.match(/\d+/g) ?? ["1"]).join("-")}`;
          else if (ending) closes = true;
        }
        const sound = el.tagName === "sound" ? el : el.tagName === "direction" ? child(el, "sound") : undefined;
        const jumps = Object.keys(JUMPS).filter((k) => sound?.getAttribute(k));
        for (const k of jumps) add(JUMPS[k]);
        const speed = sound?.getAttribute("tempo");
        if (el.tagName === "sound") { if (speed) note(t, `= ${Math.round(Number(speed))}`, el); continue; }
        if (el.tagName !== "direction" || jumps.length) continue;
        const types = kids(el, "direction-type");
        if (types.some((d) => child(d, "segno"))) add("segno");
        const metronome = types.map((d) => child(d, "metronome")).find(Boolean), rate = text(child(metronome, "per-minute")).replace(/[^0-9.]/g, "");
        let words = types.flatMap((d) => kids(d, "words")).map(text).join(" ") || types.flatMap((d) => kids(d, "dynamics")).flatMap((d) => kids(d)).map((d) => d.tagName).filter((d) => LOUDNESS_SIGNS.includes(d)).join(" ")
          || (types.flatMap((d) => kids(d, "wedge")).map((w) => WEDGES[w.getAttribute("type") ?? ""]).find(Boolean) ?? "");
        if (speed) words = `${words} = ${Math.round(Number(speed))}`.trim();
        else if (rate) words = `${words} = ${Math.round(Number(rate) * (QUARTERS[text(child(metronome, "beat-unit"))] ?? 1) * (child(metronome, "beat-unit-dot") ? 1.5 : 1))}`.trim();
        note(t + num(child(el, "offset")) / divisions, words, el);
      }
      if (open) add(open);
      if (closes) open = "";
    });
  }
  for (const m of out) { m.signs = signsText(m.signs).split(" ").filter(Boolean); m.marks.sort((a, b) => a.at - b.at); }
  return out;
}

// ---- Changing it

const PRINTED: Record<string, string> = { "to-coda": "To Coda", fine: "Fine", "da-capo": "D.C.", "dal-segno": "D.S." };

/** Puts these signs on one measure in place of the ones it has. */
export function writeSigns(doc: Document, parts: Element[], index: number, wanted: string[]): void {
  const all = readSigns(parts).map((m) => m.signs);
  all[index] = wanted;
  const ending = (i: number): string => all[i]?.find((s) => s.startsWith("ending")) ?? "";
  for (const part of parts) kids(part, "measure").forEach((m, i) => {
    for (const b of kids(m, "barline")) {
      // An ending can reach over several measures, so all of them are drawn again.
      for (const old of [...kids(b, "ending"), ...(i === index ? kids(b, "repeat") : [])]) drop(old);
      if (i === index && kids(b).every((k) => k.tagName === "bar-style") && /heavy-light|light-heavy/.test(text(child(b, "bar-style"))) && i < all.length - 1) drop(b);
      else if (!kids(b).length) drop(b);
    }
    if (i === index) for (const d of [...kids(m, "direction"), ...kids(m, "sound")]) {
      const sound = d.tagName === "sound" ? d : child(d, "sound");
      if (Object.keys(JUMPS).some((k) => sound?.getAttribute(k)) || kids(d, "direction-type").some((x) => child(x, "segno"))) drop(d);
    }
  });
  const measures = kids(parts[0], "measure");
  const barline = (m: Element, location: "left" | "right"): Element => {
    const old = kids(m, "barline").find((b) => (b.getAttribute("location") ?? "right") === location);
    if (old) return old;
    const b = make(doc, "barline", "", { location });
    m.insertBefore(b, location === "right" ? null : kids(m).find((k) => k.tagName !== "print" && k.tagName !== "attributes") ?? null);
    return b;
  };
  measures.forEach((m, i) => {
    const mine = ending(i);
    if (!mine) return;
    const number = mine.split("-").slice(1).join(",");
    if (ending(i - 1) !== mine) { const b = barline(m, "left"); b.insertBefore(make(doc, "ending", "", { number, type: "start" }), child(b, "repeat") ?? null); }
    if (ending(i + 1) !== mine) { const b = barline(m, "right"); b.insertBefore(make(doc, "ending", "", { number, type: "stop" }), child(b, "repeat") ?? null); }
  });
  const m = measures[index];
  for (const sign of wanted) {
    const start = sign === "repeat-start", times = sign.match(/^repeat-end(?:-(\d))?$/);
    if (start || times) {
      const b = barline(m, start ? "left" : "right");
      if (!child(b, "bar-style")) b.insertBefore(make(doc, "bar-style", start ? "heavy-light" : "light-heavy"), b.firstChild);
      b.appendChild(make(doc, "repeat", "", { direction: start ? "forward" : "backward", ...(times?.[1] ? { times: times[1] } : {}) }));
      continue;
    }
    const name = Object.keys(JUMPS).find((k) => JUMPS[k] === sign);
    if (!name) continue;
    const el = make(doc, "direction", "", { placement: "above" }), type = make(doc, "direction-type");
    type.appendChild(PRINTED[sign] ? make(doc, "words", PRINTED[sign]) : make(doc, sign));
    el.appendChild(type);
    el.appendChild(make(doc, "sound", "", { [name]: /segno|coda/.test(name) ? name.replace(/^(to|dal)/, "") : "yes" }));
    m.insertBefore(el, sign === "segno" || sign === "coda" ? firstMusic(m) : kids(m, "barline").find((b) => (b.getAttribute("location") ?? "right") === "right") ?? null);
  }
}

const firstMusic = (m: Element): Element | null => kids(m).find((k) => !["print", "attributes"].includes(k.tagName) && !(k.tagName === "barline" && k.getAttribute("location") === "left")) ?? null;

/** Adds, changes or removes one printed mark. Gives the reason when it cannot. */
export function writeMark(doc: Document, parts: Element[], index: number, at: number, before: string, after: string): string {
  const old = before ? readSigns(parts)[index].marks.find((x) => x.text === before && Math.abs(x.at - at) < NEAR) : undefined;
  if (before && !old) return `The mark ${before} is not at that place.`;
  if (after && !isKnown(after)) return `The app does not know the mark ${after}.`;
  if (old) drop(old.el);
  if (!after) return "";
  const part = parts.find((p) => p.getAttribute("id") === old?.part) ?? parts[0];
  let divisions = 1, half = false;
  const measures = kids(part, "measure");
  for (const m of measures.slice(0, index + 1)) for (const a of kids(m, "attributes")) { divisions = num(child(a, "divisions")) || divisions; if (child(a, "time")) half = num(child(a, "time", "beat-type")) === 2; }
  const el = make(doc, "direction", "", { placement: "above" }), type = make(doc, "direction-type");
  const speed = /^([\w .,'%-]*?) ?= (\d{2,3})$/.exec(after);
  const wedge = Object.keys(WEDGES).find((k) => WEDGES[k] === after);
  if (wedge) type.appendChild(make(doc, "wedge", "", { type: wedge }));
  else if (LOUDNESS_SIGNS.includes(after)) { const d = make(doc, "dynamics"); d.appendChild(make(doc, after)); type.appendChild(d); } else if (speed?.[1]) type.appendChild(make(doc, "words", speed[1]));
  else if (!speed) type.appendChild(make(doc, "words", after));
  if (kids(type).length) el.appendChild(type);
  if (speed) { // drawn as a note and a number, with a half note where halves are counted
    const beats = Number(speed[2]), inHalves = half && beats % 2 === 0, inside = make(doc, "direction-type"), metronome = make(doc, "metronome");
    metronome.appendChild(make(doc, "beat-unit", inHalves ? "half" : "quarter"));
    metronome.appendChild(make(doc, "per-minute", String(inHalves ? beats / 2 : beats)));
    inside.appendChild(metronome);
    el.appendChild(inside);
  }
  if (at) el.appendChild(make(doc, "offset", String(Math.round(at * divisions))));
  measures[index].insertBefore(el, firstMusic(measures[index]));
  return "";
}

// ---- The order of the measures

/** The measures in the order they are sung, following repeats, endings, D.C., D.S., codas and Fine. */
export function playOrder(signs: string[][]): number[] {
  const endings = signs.map((mine) => mine.find((s) => s.startsWith("ending"))?.split("-").slice(1).map(Number));
  const times = signs.map((mine) => { const s = mine.find((x) => x.startsWith("repeat-end")); return s ? Number(s.split("-")[2] ?? 2) : 0; });
  const out: number[] = [];
  let i = 0, section = 0, turn = 1, jumped = false;
  while (i < signs.length && out.length < 5000) {
    const has = (name: string): boolean => signs[i].includes(name);
    if (has("repeat-start") && i !== section) { section = i; turn = 1; }
    if (endings[i]) {
      let end = i;
      while (end < signs.length && endings[end]?.join() === endings[i]!.join()) end++;
      // After a D.C. or D.S. the repeats are not taken again, so only the last ending is sung.
      if (jumped ? endings[end] : !endings[i]!.includes(turn)) { i = end; continue; }
    } else if (i > 0 && endings[i - 1] && !has("repeat-start")) { section = i; turn = 1; }
    out.push(i);
    if (jumped && has("fine")) break;
    const coda = signs.findIndex((s, k) => k > i && s.includes("coda"));
    if (jumped && has("to-coda") && coda > 0) { i = coda; continue; }
    if (times[i] && !jumped) {
      let most = times[i];
      for (let k = i; endings[k]; k++) most = Math.max(most, ...endings[k]!);
      if (turn < most) { turn++; i = section; continue; }
      section = i + 1;
      turn = 1;
    }
    const back = has("da-capo") ? 0 : has("dal-segno") ? signs.findLastIndex((s, k) => k <= i && s.includes("segno")) : -1;
    if (back >= 0 && !jumped) { jumped = true; i = back; continue; }
    i++;
  }
  return out;
}

// ---- Speed and loudness

const meaning = (words: string, group: "pace" | "feel" | "loudness"): Rule | undefined => (RULES[group] as Rule[]).find((r) => new RegExp(r.pattern, "i").test(words));
/** The speed that a mark names itself, such as "Slowly" or "= 92", or nothing for others such as "rit.". */
export function namedSpeed(words: string, cut: boolean): number | undefined {
  const rule = meaning(words, "pace");
  return rule?.kind === "number" || rule?.kind === "steady" ? speedOf(rule, words, cut) : undefined;
}
/** The share of the beat that a mark gives to the first of two eighths: 0.5 for straight ones, more for swing. Nothing when it is about something else. */
export function swingOf(words: string): number | undefined {
  const feel = meaning(words, "feel"), percent = /(\d{2}(?:\.\d+)?) ?%/.exec(words);
  if (!feel) return undefined;
  return !feel.swing ? STRAIGHT : percent ? Math.min(RULES.swingMost, Math.max(STRAIGHT, Number(percent[1]) / 100)) : RULES.swingFirst;
}
/** Whether eighth notes are counted. They already come in threes there or stand alone, so nothing swings. */
export const isCompound = ([, unit]: Meter): boolean => unit >= 8;
export const STRAIGHT = 0.5, SWING = RULES.swingFirst;
/** The same mark with another speed. Its words stay. */
export const withSpeed = (words: string, bpm: number): string => `${words.replace(/[^\sA-Za-z%]*\s*= ?\d{2,3}\b/, "").trim()} = ${bpm}`.trim();
/** How a mark names an amount of swing, such as "Swing 60%". */
export const swingWords = (share: number): string => (share <= STRAIGHT ? "Straight" : Math.abs(share - SWING) < 0.001 ? "Swing" : `Swing ${Number((share * 100).toFixed(1))}%`);
/** The same mark with another feel, or without any. What it says about the speed stays. */
export function withSwing(words: string, share: number | null): string {
  const rest = words.replace(/\b(straight|swing|shuffle)\w*( eighths)?|\beven eighths|\d{2}(\.\d+)? ?%/gi, "").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
  return share === null ? (isKnown(rest) ? rest : "") : `${swingWords(share)} ${rest}`.trim();
}
export const isKnown = (words: string): boolean => Boolean(meaning(words, "pace") ?? meaning(words, "feel") ?? meaning(words, "loudness")) || words.split(" ").some((w) => LOUDNESS_SIGNS.includes(w));
const speedOf = (rule: Rule, words: string, cut: boolean): number => (rule.kind === "number" ? Number(/= ?(\d{2,3})/.exec(words)![1]) : rule.bpm! * (cut ? RULES.cutTime : 1));

/** The first speed that the page names, or `usual`. */
export function mainSpeed(bars: { cut: boolean; marks: Mark[] }[], usual: number): number {
  for (const b of bars) for (const m of b.marks) {
    const rule = meaning(m.text, "pace");
    if (rule?.kind === "number" || rule?.kind === "steady") return speedOf(rule, m.text, b.cut);
  }
  return usual;
}

/** Where a gradual change that begins at `start` ends, and its steps of one quarter note, each with its share of the change. */
function stretch(start: number, stops: number[]): { end: number; steps: [number, number][] } {
  const end = Math.min(...[...stops, start + RULES.longestGradual].filter((s) => s > start + NEAR)), count = Math.ceil(end - start - NEAR);
  return { end, steps: Array.from({ length: count }, (_, k) => [start + k, (k + 1) / count]) };
}

/** A step function whose places are compared loosely. */
class Course {
  readonly steps: Steps = [];
  set(at: number, value: number): void {
    const i = this.steps.findIndex(([x]) => x > at - NEAR);
    if (i >= 0 && Math.abs(this.steps[i][0] - at) < NEAR) this.steps[i][1] = value; else this.steps.splice(i < 0 ? this.steps.length : i, 0, [at, value]);
  }
  has(at: number): boolean { return this.steps.some(([x]) => Math.abs(x - at) < NEAR); }
  get(at: number): number { return this.steps.findLast(([x]) => x <= at + NEAR)![1]; }
  /** Without the steps that change nothing. */
  done(round: (value: number) => number): Steps {
    const out: Steps = [];
    for (const [at, value] of this.steps) if (!out.length || out.at(-1)![1] !== round(value)) out.push([at, round(value)]);
    return out;
  }
}

const finishOf = (bars: Bar[]): number => bars.at(-1)!.at + bars.at(-1)!.size;

/** The speed in quarter notes a minute, through the measures as they are sung. */
export function paces(bars: Bar[], usual: number): Steps {
  const finish = finishOf(bars), course = new Course(), held = bars.flatMap((b) => b.held.map((x) => b.at + x));
  // A mark that is printed at both staves of a measure counts once.
  const events = bars.flatMap((b) => b.marks.flatMap((m, i) => {
    const rule = meaning(m.text, "pace");
    return rule && !b.marks.slice(0, i).some((x) => x.part !== m.part && meaning(x.text, "pace") === rule) ? [{ at: b.at + m.at, rule, text: m.text, cut: b.cut }] : [];
  }));
  course.set(bars[0].at, usual);
  let steady = usual, now = usual;
  events.forEach(({ at, rule, text: words, cut }, i) => {
    if (rule.kind === "gradual") {
      if (at >= finish) return;
      const next = events.slice(i + 1).find((e) => e.at > at + NEAR)?.at, { end, steps } = stretch(at, [...(next === undefined ? [] : [next]), ...held, finish]), before = now;
      for (const [place, share] of steps) course.set(place, now = before * (1 + (rule.times! - 1) * share));
      if (next === undefined || Math.abs(end - next) > NEAR) course.set(end, now = before);
      return;
    }
    if (rule.kind === "number" || rule.kind === "steady") steady = speedOf(rule, words, cut);
    course.set(at, now = steady * (rule.times ?? 1));
  });
  let share = STRAIGHT;
  for (const b of bars) for (let beat = 0; beat < Math.floor(b.size + NEAR); beat++) {
    for (const m of b.marks) { if (m.at >= beat - NEAR && m.at < beat + 1 - NEAR) share = swingOf(m.text) ?? share; }
    const inside = b.onsets.map((x) => x - beat).filter((x) => x > NEAR && x < 1 - NEAR);
    if (share === STRAIGHT || b.compound || !inside.length || inside.some((x) => Math.abs(x - 0.5) > NEAR)) continue;
    // The first of two eighths lasts longer, and the beat keeps its length.
    const here = b.at + beat, base = course.get(here), after = course.get(here + 1);
    if (!course.has(here + 1)) course.set(here + 1, after);
    course.set(here, (base * 0.5) / share);
    course.set(here + 0.5, (base * 0.5) / (1 - share));
  }
  return course.done((x) => Math.round(Math.min(400, Math.max(10, x)) * 1000) / 1000).filter(([at]) => at < finish - NEAR);
}

const levelIn = (words: string): number | undefined => words.split(" ").map((w) => LEVELS[w]).find((x) => x !== undefined);
/** A mark at one staff counts for all, unless the other staff has its own in that measure. */
const forPart = (marks: Mark[], part: string): Mark[] => { const own = marks.filter((m) => m.part === part); return own.length ? own : marks; };

/** The end of a hairpin only stops the change. */
const isEnd = (words: string): boolean => levelIn(words) === undefined && meaning(words, "loudness")?.kind === "end";

/** Decibels compared with mf for one part, through the measures as they are sung. */
export function loudness(bars: Bar[], part: string): Steps {
  const finish = finishOf(bars), course = new Course();
  const events = bars.flatMap((b) => forPart(b.marks.filter((m) => levelIn(m.text) !== undefined || meaning(m.text, "loudness")), part).map((m) => ({ at: b.at + m.at, text: m.text })));
  course.set(bars[0].at, 0);
  let now = 0;
  events.forEach(({ at, text: words }, i) => {
    const level = levelIn(words);
    if (level !== undefined) { course.set(at, now = level); return; }
    if (at >= finish || isEnd(words)) return;
    const later = events.slice(i + 1), next = later.find((e) => e.at > at + NEAR)?.at, { end, steps } = stretch(at, [...(next === undefined ? [] : [next]), finish]), before = now;
    const wait = later.some((e) => Math.abs(e.at - end) < NEAR && isEnd(e.text)) ? 1 : 0;
    const following = later.find((e) => e.at > end - NEAR && e.at < end + wait + NEAR && (levelIn(e.text) !== undefined || (e.at > end + NEAR && !isEnd(e.text))));
    const levels = Object.values(LEVELS);
    now = (following && levelIn(following.text)) ?? Math.min(Math.max(...levels), Math.max(Math.min(...levels), before + meaning(words, "loudness")!.add!));
    for (const [place, share] of steps) course.set(place, before + (now - before) * share);
  });
  return course.done((x) => Math.round(x * 100) / 100);
}

/** Decibels for signs such as sfz that stress the notes that begin there. */
export function stress(bars: Bar[], part: string): Steps {
  return bars.flatMap((b) => forPart(b.marks.filter((m) => m.text.split(" ").some((w) => STRESS[w])), part).map((m): [number, number] => [b.at + m.at, Math.max(...m.text.split(" ").map((w) => STRESS[w] ?? 0))]));
}

/** What the small signs at a note do: decibels, and the share of its length that sounds. */
export const touch = (signs: string[]): { db: number; short: number } => ({
  db: Math.max(0, ...signs.map((s) => STRESS[s] ?? 0)), short: Math.min(1, ...signs.map((s) => (RULES.short as Record<string, number>)[s] ?? 1)),
});
