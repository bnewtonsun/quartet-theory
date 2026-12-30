/** Draws the score with Verovio and adds chord names and note numbers. */
import type { Chord } from "./contract.ts";
import { respellMeasure } from "./accidentals.ts";
import { shade, strength } from "./balance.ts";
import { pretty } from "./pitch.ts";
import { after, child, drop, insertBefore, kids, make, num, parseXml, text, toXml } from "./xml.ts";

type Toolkit = InstanceType<typeof import("verovio/esm").VerovioToolkit>;
let toolkit: Promise<Toolkit> | undefined;

const engine = (): Promise<Toolkit> => (toolkit ??= (async () => {
  const [{ default: create }, { VerovioToolkit, ...log }] = await Promise.all([import("verovio/wasm"), import("verovio/esm")]);
  const module = await create();
  // Its type file leaves out these two. Without them, every tight line of music fills the console with warnings.
  const { enableLog, LOG_ERROR } = log as unknown as { enableLog(level: number, module: unknown): void; LOG_ERROR: number };
  enableLog(LOG_ERROR, module);
  return new VerovioToolkit(module);
})());

export interface Label { chord: Chord; doubtful: boolean }

/** The chords whose names get printed: only where the name changes, and never "N.C.". */
export function printedChords(chords: Chord[]): Chord[] {
  let last = "";
  return chords.filter((c) => {
    if (c.root === null || c.name === last) return false;
    last = c.name;
    return true;
  });
}

/**
 * Prepares a copy of the score for Verovio, which draws only the sharps, flats and naturals that the file asks for. Many
 * files give the pitch and leave out the sign, so missing ones are added. Chord symbols are added as placeholders, so that
 * there is room for the names above the top staff.
 */
export function forDrawing(xml: string, labels: Label[], indent = "", lines: number[] = []): string {
  const doc = parseXml(xml);
  if (lines.length) for (const part of kids(doc.documentElement, "part")) kids(part, "measure").forEach((m, i) => {
    for (const p of kids(m, "print")) for (const sign of ["new-system", "new-page"]) p.removeAttribute(sign);
    if (lines.includes(i)) m.insertBefore(make(doc, "print", "", { "new-system": "yes" }), m.firstChild);
  });
  if (indent) for (const p of kids(child(doc.documentElement, "part-list")!, "score-part")) { 
    let name = child(p, "part-name");
    if (!name) insertBefore(p, (name = make(doc, "part-name")), ["part-name-display", "part-abbreviation", "part-abbreviation-display", "group", "score-instrument", "player", "midi-device", "midi-instrument"]);
    name.textContent = indent + name.textContent;
  }
  for (const part of kids(doc.documentElement, "part")) for (const m of kids(part, "measure")) respellMeasure(doc, m, new Set());
  for (const part of kids(doc.documentElement, "part")) { liftWords(part); bracketTuplets(doc, part); }
  // A pickup, or the second half of a split measure, has no number of its own.
  for (const part of kids(doc.documentElement, "part")) for (const m of kids(part, "measure")) if (m.getAttribute("implicit") === "yes") m.setAttribute("number", "0");
  const top = kids(doc.documentElement, "part")[0];
  let divisions = 1;
  const byMeasure = Map.groupBy(labels, (l) => l.chord.measureId);
  for (const m of kids(top, "measure")) {
    for (const a of kids(m, "attributes")) divisions = num(child(a, "divisions")) || divisions;
    for (const { chord } of byMeasure.get(m.getAttribute("id") ?? "") ?? []) {
      const [a, b = "1"] = chord.offset.split("/");
      const harmony = make(doc, "harmony", "", { placement: "above" });
      const root = make(doc, "root");
      root.appendChild(make(doc, "root-step", chord.root![0]));
      harmony.appendChild(root);
      harmony.appendChild(make(doc, "kind", "major", { text: `${chord.name.slice(1)}mm` }));
      harmony.appendChild(make(doc, "offset", String(Math.round((Number(a) * divisions) / Number(b)))));
      insertBefore(m, harmony, ["note", "backup", "forward"]);
    }
  }
  return toXml(doc);
}

interface Timed { el: Element; start: number; length: number }

/**
 * Marks where each triplet begins and ends, so that Verovio draws its bracket and number. The reader and corrections give such
 * notes only their lengths. Marks that a file brings along stay where they are, unless a correction left them without a partner.
 */
function bracketTuplets(doc: Document, part: Element): void {
  let divisions = 1;
  for (const m of kids(part, "measure")) {
    const lines = new Map<string, Timed[]>();
    let now = 0;
    for (const el of kids(m)) {
      if (el.tagName === "attributes") divisions = num(child(el, "divisions")) || divisions;
      const length = num(child(el, "duration")) / divisions;
      if (el.tagName === "backup") now -= length;
      if (el.tagName === "forward") now += length;
      if (el.tagName !== "note" || child(el, "chord") || child(el, "grace")) continue;
      const voice = text(child(el, "voice")) || "1";
      lines.set(voice, [...(lines.get(voice) ?? []), { el, start: now, length }]);
      now += length;
    }
    // The upper voice has its brackets above the notes and the lower one below, clear of each other.
    const voices = [...lines.keys()].sort((a, b) => Number(a) - Number(b));
    for (const [voice, line] of lines) {
      if (marked(line)) continue;
      for (const { el } of line) for (const n of kids(el, "notations")) { for (const t of kids(n, "tuplet")) drop(t); if (!kids(n).length) drop(n); }
      for (const group of tuplets(line)) {
        const placement = voices.length < 2 ? undefined : voice === voices[0] ? "above" : "below";
        for (const [type, { el }] of [["start", group[0]], ["stop", group.at(-1)!]] as const) {
          let into = child(el, "notations");
          if (!into) insertBefore(el, (into = make(doc, "notations")), after("notations"));
          into.appendChild(make(doc, "tuplet", "", { type, number: "1", ...(type === "start" ? { bracket: group.length === 1 || group.every((n) => child(n.el, "beam")) ? "no" : "yes", ...(placement ? { placement } : {}) } : {}) }));
        }
      }
    }
  }
}

const ratioOf = ({ el }: Timed): string => { const t = child(el, "time-modification"); return t ? `${text(child(t, "actual-notes"))}:${text(child(t, "normal-notes"))}` : ""; };

/** Whether the file itself says where every tuplet of this line begins and ends. */
function marked(line: Timed[]): boolean {
  let open = 0, any = false;
  for (const note of line) {
    const signs = kids(note.el, "notations").flatMap((n) => kids(n, "tuplet")).map((t) => t.getAttribute("type"));
    const starts = signs.filter((s) => s === "start").length, stops = signs.filter((s) => s === "stop").length;
    if (starts) any = true;
    open += starts;
    if (open < stops || open > 0 !== Boolean(ratioOf(note))) return false;
    open -= stops;
  }
  return any && open === 0;
}

/** The notes that belong together: they follow one another in one ratio until they fill a plain length, such as a half note. */
function tuplets(line: Timed[]): Timed[][] {
  const out: Timed[][] = [];
  let group: Timed[] = [], ratio = "";
  const close = (): void => { if (group.length) out.push(group); group = []; };
  const full = (end: number): boolean => {
    const length = end - group[0].start, [actual, normal] = ratio.split(":").map(Number);
    if (actual !== 3) { const least = Math.min(...group.map((n) => n.length)) * actual; return length > least - 1e-4 && Math.abs(length / least - Math.round(length / least)) < 1e-4 && normal > 0; }
    // A dotted note of a triplet is as long as a plain note, but does not make a triplet alone.
    return (group.length > 1 || !child(group[0].el, "dot")) && Math.abs(length * 16 - Math.round(length * 16)) < 1e-3;
  };
  for (const note of line) {
    const its = ratioOf(note);
    // A gap in an open triplet stands for a note that the reader missed.
    if (group.length && (its !== ratio || full(note.start))) close();
    if (!its) continue;
    ratio = its;
    group.push(note);
    if (full(note.start + note.length)) close();
  }
  close();
  return out;
}

/** Where both singers on a staff have their own words, the upper singer's go above the staff, as barbershop prints them. */
function liftWords(part: Element): void {
  const measures = kids(part, "measure").map((m) => kids(m, "note").filter((n) => child(n, "lyric")).map((n) => ({ n, voice: num(child(n, "voice")) })));
  const upper = Math.min(...measures.flat().map((x) => x.voice));
  const both = measures.map((m) => m.some((x) => x.voice === upper) && m.some((x) => x.voice !== upper));
  measures.forEach((m, i) => {
    if (both[i - 1] || both[i] || both[i + 1]) for (const { n, voice } of m) if (voice === upper) for (const l of kids(n, "lyric")) l.setAttribute("placement", "above");
  });
}

export interface DrawOptions { width: number; scale: number; labels: Label[]; spacing?: number; /** Keeps room for the logo in front of the first measure, see `placeLogo`. */ logo?: boolean; /** The measures that begin a line, counted from 0, see `crowded`. After the last of them, Verovio chooses. */ lines?: number[] }

/** Returns one SVG as tall as the music needs. */
export async function draw(xml: string, { width, scale, labels, spacing = 0.46, logo, lines = [] }: DrawOptions): Promise<string> {
  const tk = await engine();
  tk.setOptions({
    pageWidth: Math.max(600, Math.round((width * 100) / scale)), pageHeight: 60000, scale, adjustPageHeight: true, svgViewBox: true, breaks: lines.length ? "smart" : "auto", breaksSmartSb: 0, header: "none", footer: "none",
    pageMarginLeft: 20, pageMarginRight: 20, pageMarginTop: 20, pageMarginBottom: 20, spacingLinear: spacing, spacingNonLinear: 0.6, spacingSystem: 10, topMarginHarm: 2, lyricSize: 4.8, mnumInterval: 1, xmlIdSeed: 1,
  });
  if (!tk.loadData(forDrawing(xml, labels, logo ? LOGO_ROOM : "", lines))) throw new Error("The score could not be drawn.");
  return tk.renderToSVG(1);
}

/** Verovio has no option for the room before the first measure, but it makes room for the names of the parts. Seven wide spaces and a half one fit the logo. */
const LOGO_ROOM = "\u2003".repeat(7) + "\u2002";
const LOGO = { left: 330, size: 2700 };

/**
 * Where the lines should begin so that no words run into each other, up to the first line where they do, or null if all is well.
 * Verovio squeezes a line rather than break it earlier, above all the first one, where it doesn't count the names of the parts.
 */
export function crowded(root: Element): number[] | null {
  let first = 0;
  const begin: number[] = [];
  for (const system of root.querySelectorAll("g.system")) {
    if (first) begin.push(first);
    const measures = system.querySelectorAll("g.measure").length, rows = new Map<string, DOMRect[]>();
    for (const word of system.querySelectorAll("g.syl > text:not([text-anchor])")) {
      const box = word.getBoundingClientRect(), row = word.getAttribute("y")!;
      if (box.width) rows.set(row, [...rows.get(row) ?? [], box]);
    }
    // Closer than a plain space between two words.
    const tight = [...rows.values()].some((boxes) => boxes.sort((x, y) => x.left - y.left).some((box, i) => i > 0 && box.left - boxes[i - 1].right < box.height * 0.24));
    if (tight && measures > 1) return [...begin, first + measures - 1];
    first += measures;
  }
  return null;
}

/** Puts the logo in the room before the first measure, halfway between the top line of the upper staff and the bottom line of the lower one. */
export function placeLogo(root: Element, url: string): void {
  const system = root.querySelector("g.system"), staves = [...system?.querySelector("g.measure")?.querySelectorAll(":scope > g.staff") ?? []];
  const height = (path: Element | undefined): number => Number(/^M\s*[-\d.]+[ ,]+([-\d.]+)/.exec(path?.getAttribute("d") ?? "")?.[1]);
  const lines = staves.flatMap((s) => [...s.querySelectorAll(":scope > path")]).map(height).filter(Number.isFinite);
  if (!system || staves.length < 2 || !lines.length) return;
  const image = document.createElementNS(SVG, "image"), middle = (Math.min(...lines) + Math.max(...lines)) / 2;
  for (const [k, v] of Object.entries({ class: "logo", href: url, x: LOGO.left, y: middle - LOGO.size / 2, width: LOGO.size, height: LOGO.size, "aria-hidden": "true" })) image.setAttribute(k, String(v));
  system.before(image);
}

const SVG = "http://www.w3.org/2000/svg";
const at = (use: Element | null): [number, number] => {
  const m = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(use?.getAttribute("transform") ?? "");
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
};

export interface Marks {
  labels: Label[];
  /** Each note's number in the chord that sounds as it begins. */
  degrees: Map<string, string>;
  doubtful: Set<string>;
  corrected: Set<string>;
  /** Notes with a changed word. */
  reworded?: Set<string>;
  /** Notes with a word that looks misread. */
  misread?: Set<string>;
  /** How loud each note begins, in decibels below the loudest of its chord. Left out, nothing is drawn. */
  levels?: Map<string, number>;
  /** The notes of the melody in their order. Left out, no line is drawn. */
  melody?: { id: string; voice: string }[];
}

/** The color of the line through the melody. */
export const MELODY = "#ffe082";
const NUMBER = 470;
/** The size of a measure number: half as large again as Verovio draws it. */
const MEASURE = 518;

interface Box { left: number; right: number; top: number; bottom: number }

/** What a measure number must not touch. */
const SOLID = ["notehead", "stem", "flag", "beam", "accid", "dots", "ledgerLines", "clef", "keySig", "meterSig", "artic", "breath", "fermata", "tie", "slur", "ending", "dir", "dynam", "hairpin", "tempo", "reh", "repeatMark", "tupletBracket", "tupletNum", "syl", "rest", "mRest"].map((c) => `g.${c}`).join() + ", text.chord-name, text.degree";

/** Makes the measure numbers larger and finds each a free spot above the barline, as low as it goes. Needs a drawing that is on the page. */
function numberMeasures(svg: Element): void {
  const all = [...svg.querySelectorAll<SVGGElement>("g.mNum")];
  for (const g of all) if (!/^\s*[1-9]\d*\s*$/.test(g.textContent ?? "")) g.remove();
  if (typeof (svg as SVGSVGElement).getBBox !== "function") return;
  const taken: Box[] = [];
  const box = (el: SVGGraphicsElement): Box => {
    const b = el.getBBox();
    // The box of a text also has room for accents and tails that it seldom has.
    const [over, under] = el.localName === "text" || el.matches("g.syl") ? [0.2, 0.18] : [0, 0];
    return { left: b.x, right: b.x + b.width, top: b.y + over * b.height, bottom: b.y + (1 - under) * b.height };
  };
  for (const el of svg.querySelectorAll<SVGGraphicsElement>(SOLID)) { const b = box(el); if (b.right > b.left) taken.push(b); }
  for (const g of all) {
    const text = g.querySelector("text"), lines = g.closest("g.measure")?.querySelector("g.staff")?.querySelectorAll<SVGPathElement>(":scope > path");
    if (!g.isConnected || !text || !lines?.length) continue;
    const words = g.textContent!.trim(), staff = lines[0].getBBox();
    text.textContent = words;
    text.setAttribute("font-size", `${MEASURE}px`);
    const half = text.getComputedTextLength() / 2, middle = Math.max(staff.x, half - 150);
    const spots: Box[] = [];
    for (let rise = 110; rise <= 2200; rise += 45) for (const shift of [0, half * 0.6, -half * 0.6, half + 40, -half - 40]) {
      const x = Math.max(middle + shift, half - 150), bottom = staff.y - rise;
      spots.push({ left: x - half, right: x + half, top: bottom - MEASURE * 0.68, bottom });
    }
    const near = taken.filter((b) => Math.abs((b.left + b.right) / 2 - middle) < 4 * half + (b.right - b.left) && b.bottom > staff.y - 3000 && b.top < staff.y + 100);
    const free = spots.find((s) => !near.some((b) => s.left < b.right + 45 && b.left < s.right + 45 && s.top < b.bottom + 45 && b.top < s.bottom + 45)) ?? spots[0];
    text.setAttribute("x", String((free.left + free.right) / 2));
    text.setAttribute("y", String(free.bottom));
    taken.push(free);
  }
}

/** The staff that a note stands on: which one it is in its measure, its ends and the height of its middle. */
function staffOf(note: Element, which?: number): { which: number; left: number; right: number; middle: number } {
  const all = [...note.closest("g.measure")!.querySelectorAll(":scope > g.staff")], i = which ?? all.indexOf(note.closest("g.staff")!);
  const rules = [...(all[i] ?? all[0]).querySelectorAll(":scope > path")].map((p) => (p.getAttribute("d") ?? "").match(/-?[\d.]+/g)!.map(Number)), heights = rules.map((r) => r[1]);
  return { which: i, left: rules[0][0], right: rules[0][2], middle: (Math.min(...heights) + Math.max(...heights)) / 2 };
}
/** The height at which a note of one line of music would stand in the line of music of another. */
const across = (from: { note: Element; y: number }, to: Element): number => { const { which, middle } = staffOf(from.note); return staffOf(to, which).middle + from.y - middle; };

/** Writes the chord names and note numbers into a drawn score. */
export function annotate(svg: Element, { labels, degrees, doubtful, corrected, reworded, misread, levels, melody }: Marks): void {
  const doc = svg.ownerDocument;
  const label = (parent: Element, className: string, x: number, y: number, size: number, words: string): SVGTextElement => {
    const el = doc.createElementNS(SVG, "text");
    for (const [k, v] of Object.entries({ class: className, x, y, "font-size": size, "font-family": "Barbershop Sans", "font-weight": "bold" })) el.setAttribute(k, String(v));
    el.textContent = words;
    parent.append(el);
    return el;
  };
  [...svg.querySelectorAll("g.harm")].forEach((g, i) => {
    const old = g.querySelector("text");
    if (!old || !labels[i]) return;
    const { chord, doubtful: unsure } = labels[i];
    const [x, y] = [Number(old.getAttribute("x")), Number(old.getAttribute("y"))];
    old.remove();
    g.setAttribute("data-chord", chord.id);
    label(g, unsure ? "chord-name unsure" : "chord-name", x, y, 480, pretty(chord.name) + (unsure ? "?" : ""));
  });
  const used = new Set<string>();
  const numbers: { el: SVGTextElement; x: number; y: number; staff: Element | null }[] = [];
  // Dots and rings lie behind everything in their line of music, so that none covers a note, a stem or a staff line of another singer.
  const behind = new Map<Element, SVGGElement>();
  const back = (note: Element): SVGGElement => {
    const system = note.closest("g.system") ?? note.parentElement!;
    let layer = behind.get(system);
    if (!layer) {
      layer = doc.createElementNS(SVG, "g");
      layer.setAttribute("class", "behind");
      layer.setAttribute("aria-hidden", "true");
      system.prepend(layer);
      behind.set(system, layer);
    }
    return layer;
  };
  for (const note of svg.querySelectorAll("g.note")) {
    const head = note.querySelector(":scope > g.notehead");
    const [x, y] = at(head?.querySelector("use") ?? null);
    if (!head) continue;
    if (misread?.has(note.id)) for (const verse of note.querySelectorAll("g.verse")) verse.classList.add("misread");
    else if (reworded?.has(note.id)) for (const verse of note.querySelectorAll("g.verse")) verse.classList.add("reworded");
    if (doubtful.has(note.id) || corrected.has(note.id)) {
      note.classList.add(doubtful.has(note.id) ? "doubtful" : "corrected");
      const ring = doc.createElementNS(SVG, "ellipse");
      for (const [k, v] of Object.entries({ class: doubtful.has(note.id) ? "ring" : "ring changed", cx: x + 110, cy: y, rx: 235, ry: 185 })) ring.setAttribute(k, String(v));
      back(note).prepend(ring);
    }
    const level = levels?.get(note.id);
    if (level !== undefined) {
      const glow = doc.createElementNS(SVG, "ellipse"), s = strength(level);
      for (const [k, v] of Object.entries({ class: "loudness", cx: x + 110, cy: y, rx: 140 + 65 * s, ry: 110 + 75 * s, fill: shade(level) })) glow.setAttribute(k, String(v));
      back(note).append(glow);
    }
    const degree = degrees.get(note.id);
    const place = `${x}/${y}/${degree}`;
    if (!degree || used.has(place)) continue; // two singers on one notehead share a number
    used.add(place);
    const dots = note.parentElement!.querySelectorAll(`:scope > g.note[id="${note.id}"] > g.dots`).length || (note.querySelector("g.dots ellipse, g.dots use") ? 1 : 0);
    const whole = /#(E0A2|E0A0)/.test(head.querySelector("use")!.getAttribute("xlink:href") ?? "") ? 90 : 0;
    const left = x + 285 + whole + dots * 110;
    numbers.push({ el: label(note, "degree", left, y + NUMBER * 0.35, NUMBER, degree === "non-chord" ? "×" : pretty(degree)), x: left, y, staff: note.closest("g.staff") });
  }
  // The melody is one broad line behind everything else, through each line of music.
  const lines = new Map<Element, string[]>();
  let last: { layer: Element; note: Element; voice: string; x: number; y: number } | null = null, apart = false;
  for (const { id, voice } of melody ?? []) {
    const note = svg.querySelector(`g.note[id="${id}"]`), use = note?.querySelector(":scope > g.notehead use"), [x, y] = at(use ?? null);
    // Where the singer of the melody is hidden, the line stops, and begins again with the next one in view.
    if (!note || !use) { last = null; apart = true; continue; }
    const layer = back(note);
    if (!lines.has(layer)) {
      lines.set(layer, []);
      // Where the melody goes to another singer over the end of a line of music, half of the way is drawn on each side, as arrangers do.
      if (last && last.voice !== voice) {
        const here = { note, y }, [out, into] = [staffOf(last.note), staffOf(note)];
        lines.get(last.layer)!.push(`${out.right} ${(last.y + across(here, last.note)) / 2}`);
        lines.get(layer)!.push(`${Math.max(into.left, x - 700)} ${(y + across(last, note)) / 2}`);
      }
    }
    last = { layer, note, voice, x: x + 110, y };
    // A line between two gaps can be a single note, which still shows as a dot.
    lines.get(layer)!.push(apart && lines.get(layer)!.length ? `M${x + 110} ${y}l1 0` : `${x + 110} ${y}`);
    apart = false;
  }
  for (const [layer, places] of lines) {
    const line = doc.createElementNS(SVG, "path");
    // The drawing has rules of its own for every path, so this one carries its style itself. A single note still shows as a dot.
    for (const [k, v] of Object.entries({ class: "melody", d: `M${places[0]}${places.length === 1 || places[1].startsWith("M") ? "l1 0" : ""}${places.slice(1).map((p) => (p.startsWith("M") ? p : `L${p}`)).join("")}`, style: `fill:none;stroke:${MELODY};stroke-width:230;stroke-linecap:round;stroke-linejoin:round` })) line.setAttribute(k, String(v));
    layer.prepend(line);
  }
  // The two singers on a staff can be a step apart, which is less than the height of a number, so such pairs move apart.
  for (const [i, a] of numbers.entries()) for (const b of numbers.slice(i + 1)) {
    if (a.staff !== b.staff || Math.abs(a.x - b.x) > 330) continue;
    const push = (NUMBER * 0.78 - Math.abs(a.y - b.y)) / 2;
    if (push <= 0) continue;
    const [high, low] = a.y <= b.y ? [a, b] : [b, a];
    high.y -= push;
    low.y += push;
    for (const n of [high, low]) n.el.setAttribute("y", String(n.y + NUMBER * 0.35));
  }
  // A white edge keeps the staff lines from running through a number.
  for (const { el } of numbers) {
    const edge = el.cloneNode(true) as SVGTextElement;
    for (const [k, v] of Object.entries({ class: "degree-edge", fill: "#fff", stroke: "#fff", "stroke-width": 70, "stroke-linejoin": "round", "aria-hidden": "true" })) edge.setAttribute(k, String(v));
    el.before(edge);
  }
  numberMeasures(svg);
}

/** A path upside down, or null when it uses commands that this does not know. */
export function flipped(d: string): string | null {
  const out: string[] = [];
  for (const [, command, numbers] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const n = (numbers.match(/-?[\d.]+/g) ?? []).map(Number);
    if (!"MLQCTSHVZ".includes(command)) return null;
    out.push(command, ...n.map((x, i) => String(command === "V" || command !== "H" && i % 2 ? -x || 0 : x)));
  }
  return out.join(" ");
}

/**
 * Verovio keeps its signs upside down and turns each with a transform. The PDF library forgets that transform when it works
 * out how large a sign is, and cuts off most of those that lie on one side of their line, such as fermatas and the 3 of a triplet.
 */
export function uprightSigns(svg: Element): void {
  for (const path of svg.querySelectorAll('defs path[transform="scale(1,-1)"]')) {
    const d = flipped(path.getAttribute("d") ?? "");
    if (d === null) continue;
    path.setAttribute("d", d);
    path.removeAttribute("transform");
  }
}
