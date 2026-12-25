/** Draws the score with Verovio and adds chord names and note numbers. */
import type { Chord } from "./contract.ts";
import { respellMeasure } from "./edits.ts";
import { shade, strength } from "./balance.ts";
import { pretty } from "./pitch.ts";
import { child, insertBefore, kids, make, num, parseXml, toXml } from "./xml.ts";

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
export function forDrawing(xml: string, labels: Label[]): string {
  const doc = parseXml(xml);
  for (const part of kids(doc.documentElement, "part")) for (const m of kids(part, "measure")) respellMeasure(doc, m, new Set());
  for (const part of kids(doc.documentElement, "part")) liftWords(part);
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

/** Where both singers on a staff have their own words, the upper singer's go above the staff, as barbershop prints them. */
function liftWords(part: Element): void {
  const measures = kids(part, "measure").map((m) => kids(m, "note").filter((n) => child(n, "lyric")).map((n) => ({ n, voice: num(child(n, "voice")) })));
  const upper = Math.min(...measures.flat().map((x) => x.voice));
  const both = measures.map((m) => m.some((x) => x.voice === upper) && m.some((x) => x.voice !== upper));
  measures.forEach((m, i) => {
    if (both[i - 1] || both[i] || both[i + 1]) for (const { n, voice } of m) if (voice === upper) for (const l of kids(n, "lyric")) l.setAttribute("placement", "above");
  });
}

export interface DrawOptions { width: number; scale: number; labels: Label[]; spacing?: number }

/** Returns one SVG as tall as the music needs. */
export async function draw(xml: string, { width, scale, labels, spacing = 0.46 }: DrawOptions): Promise<string> {
  const tk = await engine();
  tk.setOptions({
    pageWidth: Math.max(600, Math.round((width * 100) / scale)), pageHeight: 60000, scale, adjustPageHeight: true, svgViewBox: true, breaks: "auto", header: "none", footer: "none",
    pageMarginLeft: 20, pageMarginRight: 20, pageMarginTop: 20, pageMarginBottom: 20, spacingLinear: spacing, spacingNonLinear: 0.6, spacingSystem: 10, topMarginHarm: 2, lyricSize: 4.8, mnumInterval: 1, xmlIdSeed: 1,
  });
  if (!tk.loadData(forDrawing(xml, labels))) throw new Error("The score could not be drawn.");
  return tk.renderToSVG(1);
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
  /** How loud each note begins, in decibels below the loudest of its chord. Left out, nothing is drawn. */
  levels?: Map<string, number>;
}

const NUMBER = 470;
/** The size of a measure number: half as large again as Verovio draws it. */
const MEASURE = 518;

interface Box { left: number; right: number; top: number; bottom: number }

/** What a measure number must not touch. */
const SOLID = ["notehead", "stem", "flag", "beam", "accid", "dots", "ledgerLines", "clef", "keySig", "meterSig", "artic", "breath", "fermata", "tie", "slur", "ending", "dir", "dynam", "hairpin", "tempo", "reh", "repeatMark", "tuplet", "syl", "rest", "mRest"].map((c) => `g.${c}`).join() + ", text.chord-name, text.degree";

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

/** Writes the chord names and note numbers into a drawn score. */
export function annotate(svg: Element, { labels, degrees, doubtful, corrected, reworded, levels }: Marks): void {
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
    if (reworded?.has(note.id)) for (const verse of note.querySelectorAll("g.verse")) verse.classList.add("reworded");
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
