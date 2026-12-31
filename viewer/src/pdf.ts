/** Saves the music as PDF: the original pages with chords written on them, or a clean new copy. */
import type { Box, Chord, Reading } from "./contract.ts";
import { shade, strength } from "./balance.ts";
import { annotate, crowded, draw, type Label, type Marks, MELODY, placeLogo, uprightSigns } from "./engrave.ts";
import { asPdf } from "./pages.ts";
import { pretty } from "./pitch.ts";
import type { Printed, Sorted } from "./printed.ts";
import type { Block } from "./songnotes.ts";
import regularUrl from "../assets/BarbershopSans-Regular.ttf?url";
import boldUrl from "../assets/BarbershopSans-Bold.ttf?url";

const NAME_COLOR = [0.42, 0.1, 0.16] as const, NUMBER_COLOR = [0.09, 0.33, 0.6] as const;
const font = async (url: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(url)).arrayBuffer());

/** Groups note boxes into systems, reading left to right: a new one starts where the notes jump back to the left. */
export function systemTops(chords: { page: number; x: number; top: number }[]): number[] {
  const groups: number[][] = [];
  chords.forEach((c, i) => {
    const before = chords[i - 1];
    if (!before || c.page !== before.page || c.x < before.x - 0.1) groups.push([]);
    groups.at(-1)!.push(i);
  });
  const out: number[] = [];
  for (const g of groups) { const top = Math.min(...g.map((i) => chords[i].top)); for (const i of g) out[i] = top; }
  return out;
}

const NAME_SIZE = 0.0145, NUMBER_SIZE = 0.0142;

/** Finds the height above a system where the names cover the least print, such as words over the staff. Closer is better. */
export function clearLine(image: { data: Uint8ClampedArray; width: number; height: number } | null, names: { x: number; width: number }[], top: number): number {
  const usual = Math.max(0.02, top - 0.026);
  if (!image) return usual;
  let best = usual, least = Infinity;
  for (let y = top - 0.016; y > Math.max(0.014, top - 0.08); y -= 0.0012) {
    let ink = 0;
    for (const n of names) {
      const [x1, x2] = [n.x, n.x + n.width].map((x) => Math.min(image.width - 1, Math.round(x * image.width)));
      const [y1, y2] = [y - NAME_SIZE * 0.8, y + NAME_SIZE * 0.2].map((v) => Math.max(0, Math.min(image.height - 1, Math.round(v * image.height))));
      for (let j = y1; j <= y2; j++) for (let i = x1; i <= x2; i++) if (image.data[4 * (j * image.width + i)] < 140) ink++;
    }
    const cost = ink / names.length + (top - y) * image.height * 0.35;
    if (cost < least) { least = cost; best = y; }
  }
  return best;
}

/** Boxes are fractions of the page as seen, so this undoes the page's rotation. */
function seen(box: { x: number; y: number; width: number; height: number }, angle: number, fx: number, fy: number): { x: number; y: number } {
  const { width: W, height: H } = box, r = ((angle % 360) + 360) % 360;
  const [x, y] = r === 90 ? [fy * W, fx * H] : r === 180 ? [(1 - fx) * W, fy * H] : r === 270 ? [(1 - fy) * W, (1 - fx) * H] : [fx * W, (1 - fy) * H];
  return { x: box.x + x, y: box.y + y };
}

/** Writes names and numbers on the original pages. Nothing printed there is moved, covered or removed. */
export async function annotateOriginal(original: Uint8Array, reading: Reading, chords: Chord[], labels: Label[], degrees: Map<string, string>, levels: Map<string, number> | undefined, melody: Marks["melody"], picture: (page: number) => Promise<ImageData | null>): Promise<Uint8Array<ArrayBuffer>> {
  const [{ PDFDocument, BlendMode, LineCapStyle, LineJoinStyle, setLineJoin, TextRenderingMode, degrees: turn, rgb }, { default: fontkit }] = await Promise.all([import("@cantoo/pdf-lib"), import("@pdf-lib/fontkit")]);
  const pdf = await PDFDocument.load(await asPdf(original), { ignoreEncryption: true });
  pdf.registerFontkit(fontkit);
  const bold = await pdf.embedFont(await font(boldUrl)); // already cut down to the letters needed
  const pages = pdf.getPages();

  const write = (page: number, fx: number, fy: number, size: number, words: string, color: readonly [number, number, number], edge = false): void => {
    const p = pages[page - 1];
    if (!p) return;
    const box = p.getCropBox(), r = ((p.getRotation().angle % 360) + 360) % 360;
    const how = { ...seen(box, r, fx, fy), size: size * (r % 180 ? box.width : box.height), font: bold, rotate: turn(r) };
    // The edge lets the print behind it show through, so that a dot or a stem close by can still be read.
    if (edge) p.drawText(words, { ...how, color: rgb(1, 1, 1), strokeColor: rgb(1, 1, 1), strokeWidth: how.size * 0.16, renderMode: TextRenderingMode.FillAndOutline, opacity: 0.7 });
    p.drawText(words, { ...how, color: rgb(...color) });
  };

  const placed = chords.flatMap((chord) => {
    const spots = chord.members.map((m) => reading.notes[m.noteId]).filter((n) => n?.box && n.page);
    // Notes held from an earlier chord sit further left, so the newest note marks the spot.
    const newest = spots.reduce<(typeof spots)[number] | null>((best, n) => (!best || n.box![0] > best.box![0] ? n : best), null);
    return newest ? [{ chord, page: newest.page!, x: newest.box![0], top: Math.min(...spots.filter((n) => n.page === newest.page).map((n) => n.box![1])) }] : [];
  });
  const named = new Map(labels.map((l) => [l.chord.id, l]));
  const tops = systemTops(placed);
  const names = placed.flatMap((p, i) => {
    const l = named.get(p.chord.id);
    if (!l) return [];
    const words = pretty(p.chord.name) + (l.doubtful ? "?" : ""), page = pages[p.page - 1];
    const sideways = page && page.getRotation().angle % 180 !== 0;
    const { width: W, height: H } = page?.getCropBox() ?? { width: 612, height: 792 };
    const [w, h] = sideways ? [H, W] : [W, H];
    return [{ ...p, top: tops[i], words, size: NAME_SIZE, width: (bold.widthOfTextAtSize(words, NAME_SIZE * h) / w) }];
  });
  for (const line of Map.groupBy(names, (n) => `${n.page}/${n.top}`).values()) {
    line.forEach((n, i) => {
      const next = line[i + 1], room = next ? next.x - n.x - 0.004 : 1 - n.x;
      const shrink = Math.min(1, Math.max(0.62, room / n.width));
      n.size *= shrink;
      n.width *= shrink;
    });
    const y = clearLine(await picture(line[0].page), line, line[0].top);
    for (const n of line) write(n.page, n.x, y, n.size, n.words, NAME_COLOR);
  }
  // The line through the melody, along the dashed lines on the page and broken where the music goes on in another line.
  const ids = new Set(melody?.map((n) => n.id)), printed = new Map((reading.melodyLines ?? []).filter((l) => ids.has(l.from)).map((l) => [l.to, l.printed ?? []]));
  const line = (melody ?? []).flatMap(({ id, voice }, i) => {
    const n = reading.notes[id], before = melody![i - 1];
    if (!n?.box || !n.page) return [];
    const pieces = before && before.voice !== voice ? printed.get(id) ?? [] : [];
    return [...pieces.flatMap((p) => [p.from, p.to].map(([x, y]) => ({ page: p.page, x, y, thick: 0 }))), { page: n.page, x: n.box[0] + n.box[2] / 2, y: n.box[1] + n.box[3] / 2, thick: n.box[3] * 1.1 }];
  }).filter((n) => pages[n.page - 1]);
  // A dashed line can begin a little before the middle of its note, which is no new line of music.
  const goesOn = (a: (typeof line)[number], b: (typeof line)[number]): boolean => a.page === b.page && b.x > a.x - 0.02;
  for (const run of line.reduce<(typeof line)[]>((runs, n) => { const last = runs.at(-1)?.at(-1); if (last && goesOn(last, n)) runs.at(-1)!.push(n); else runs.push([n]); return runs; }, [])) {
    const p = pages[run[0].page - 1], box = p.getCropBox(), angle = p.getRotation().angle, places = run.map((n) => seen(box, angle, n.x, n.y));
    const thick = (run.some((n) => n.thick) ? run : line).map((n) => n.thick).filter(Boolean).sort((a, b) => a - b)[0] * (angle % 180 ? box.width : box.height), hex = MELODY.match(/[0-9a-f]{2}/g)!.map((c) => parseInt(c, 16) / 255) as [number, number, number];
    // pdf-lib counts a path downward from its start, and the page upward.
    const path = places.map(({ x, y }, i) => `${i ? "L" : "M"}${x} ${-y}`).join("") + (places.length > 1 ? "" : `L${places[0].x + 0.1} ${-places[0].y}`);
    p.pushOperators(setLineJoin(LineJoinStyle.Round));
    p.drawSvgPath(path, { x: 0, y: 0, borderColor: rgb(...hex), borderWidth: thick, borderLineCap: LineCapStyle.Round, blendMode: BlendMode.Multiply });
  }
  for (const [id, level] of levels ?? []) {
    const n = reading.notes[id], p = n?.page ? pages[n.page - 1] : undefined;
    if (!n?.box || !p) continue;
    const box = p.getCropBox(), [x, y, w, h] = n.box, place = seen(box, p.getRotation().angle, x + w / 2, y + h / 2);
    const sideways = p.getRotation().angle % 180 !== 0, [W, H] = sideways ? [box.height, box.width] : [box.width, box.height];
    const grow = 1.2 + 0.6 * strength(level), rx = (w * W * grow) / 2, ry = (h * H * grow) / 2;
    // Multiplying the colors keeps the printed note as dark as it was.
    p.drawEllipse({ ...place, xScale: sideways ? ry : rx, yScale: sideways ? rx : ry, color: rgb(...(shade(level).match(/\d+/g)!.map((c) => Number(c) / 255) as [number, number, number])), blendMode: BlendMode.Multiply });
  }
  const used = new Set<string>(), numbers: { page: number; x: number; y: number; words: string }[] = [];
  for (const [id, degree] of degrees) {
    const n = reading.notes[id];
    if (!n?.box || !n.page) continue;
    const [x, y, w, h] = n.box;
    const key = `${n.page}/${x.toFixed(3)}/${y.toFixed(3)}/${degree}`;
    if (used.has(key)) continue;
    used.add(key);
    numbers.push({ page: n.page, x: x + w * 1.28, y: y + h / 2, words: degree === "non-chord" ? "×" : pretty(degree) });
  }
  // The two singers on a staff can be closer together than the height of a number.
  for (const [i, a] of numbers.entries()) for (const b of numbers.slice(i + 1)) {
    if (a.page !== b.page || Math.abs(a.x - b.x) > 0.012) continue;
    const push = (NUMBER_SIZE * 0.78 - Math.abs(a.y - b.y)) / 2;
    if (push <= 0) continue;
    const [high, low] = a.y <= b.y ? [a, b] : [b, a];
    high.y -= push;
    low.y += push;
  }
  for (const n of numbers) write(n.page, n.x, n.y + NUMBER_SIZE * 0.35, NUMBER_SIZE, n.words, NUMBER_COLOR, true);
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}

const base64 = (bytes: Uint8Array): string => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

/** Gives a new PDF the app's font. */
/** The notes in a tempo such as "♩ = 96" come from a music font that the PDF doesn't have. This draws them instead, and keeps the words where they are. */
function drawNotes(text: SVGTextElement): void {
  const runs = [...text.querySelectorAll("tspan")].filter((t) => !t.children.length && t.textContent);
  if (!runs.some((t) => t.getAttribute("font-family") === "Leipzig")) return;
  const make = (name: string, attributes: Record<string, string | number>): SVGElement => { const el = document.createElementNS("http://www.w3.org/2000/svg", name); for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v)); return el; };
  const parts = runs.flatMap((run) => {
    const { x, y } = run.getStartPositionOfChar(0), style = getComputedStyle(run), size = parseFloat(run.getAttribute("font-size") ?? style.fontSize);
    if (run.getAttribute("font-family") !== "Leipzig") {
      const words = make("text", { x, y, "font-size": size, "font-weight": style.fontWeight, "font-style": style.fontStyle, "font-family": "times" });
      words.textContent = run.textContent;
      return [words];
    }
    const space = size / 4, at = (i: number): number => run.getStartPositionOfChar(i).x;
    return [...run.textContent!].flatMap((c, i) => {
      const point = c.codePointAt(0)!, code = point - (point >= 0xeca0 ? 0xeca0 : 0xe1d0), left = at(i), stem = left + 1.13 * space;
      if (code === 0x17) return [make("circle", { cx: left + 0.25 * space, cy: y, r: 0.2 * space })];
      if (code < 3 || code > 9) return [];
      const open = code === 3, head = make("ellipse", { cx: left + 0.6 * space, cy: y, rx: (open ? 0.5 : 0.62) * space, ry: (open ? 0.3 : 0.42) * space, transform: `rotate(-24 ${left + 0.6 * space} ${y})`, fill: open ? "none" : "#000", stroke: "#000", "stroke-width": open ? 0.17 * space : 0 });
      const lines = [make("path", { d: `M${stem} ${y - 0.15 * space}V${y - 3.4 * space}`, stroke: "#000", "stroke-width": 0.13 * space, fill: "none" })];
      if (code >= 7) lines.push(make("path", { d: `M${stem} ${y - 3.4 * space}q${0.1 * space} ${0.8 * space} ${0.8 * space} ${1.3 * space}`, stroke: "#000", "stroke-width": 0.2 * space, fill: "none" }));
      return [head, ...lines];
    });
  });
  text.replaceWith(...parts);
}

export async function addFonts(pdf: import("jspdf").jsPDF): Promise<void> {
  for (const [url, style] of [[regularUrl, "normal"], [boldUrl, "bold"]]) {
    pdf.addFileToVFS(`${style}.ttf`, base64(await font(url)));
    pdf.addFont(`${style}.ttf`, "Barbershop Sans", style);
  }
}

/** Points on US letter paper. */
const PAPER = { width: 612, height: 792, side: 42, top: 40, bottom: 40 };

export interface CleanCopy {
  xml: string;
  title: string;
  /** Everything printed around the music, as `sortPrinted` gives it. */
  printed: Sorted;
  marks: Marks;
  /** The chord names to leave room for, also when `marks` has none. The numbers beside the notes need that room too. */
  room: Label[];
  /** Said under the credits, such as the key that the song was transposed from. */
  moved: string;
  /** What the person asked to have changed in the music, for the section about the app's additions. */
  changes: string[];
  /** What the person wrote about the whole song. */
  notes: Block[];
  logo: string;
  /** A page of the original and the height of a page divided by its width. Left out for music that was not read from a page. */
  original?: { picture(page: number): Promise<HTMLCanvasElement>; shape(page: number): Promise<number>; /** Its words were recognized from a picture, which can go wrong, so they are shown as pictures. */ scanned: boolean };
}

/** A line of the original cut out of a picture of its page, on white. */
function cutOut(page: HTMLCanvasElement, [x, y, w, h]: Box): { url: string; box: Box } | null {
  const [dx, dy] = [0.15 * h * page.height / page.width, 0.2 * h], left = Math.max(0, x - dx), top = Math.max(0, y - dy), box: Box = [left, top, Math.min(1, x + w + dx) - left, Math.min(1, y + h + dy) - top];
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(box[2] * page.width));
  out.height = Math.max(1, Math.round(box[3] * page.height));
  const pen = out.getContext("2d", { willReadFrequently: true })!;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, out.width, out.height);
  pen.drawImage(page, -box[0] * page.width, -box[1] * page.height);
  const image = pen.getImageData(0, 0, out.width, out.height), grays = new Uint8Array(image.data.length / 4);
  for (let i = 0; i < grays.length; i++) grays[i] = 0.3 * image.data[4 * i] + 0.59 * image.data[4 * i + 1] + 0.11 * image.data[4 * i + 2];
  // The paper of a scan can be gray or yellow. Most of a line of text is paper, so its middle shade becomes white.
  const paper = grays.toSorted()[grays.length >> 1], [dark, light] = [paper * 0.35, paper * 0.88];
  grays.forEach((g, i) => { const v = Math.max(0, Math.min(255, (255 * (g - dark)) / (light - dark))); image.data.set([0, 0, 0, 255 - v], 4 * i); }); // see-through, because lines can be so close that their pictures overlap
  pen.putImageData(image, 0, 0);
  // Nothing there, or as much at an edge as in the middle, which means letters cut through: then the place is wrong, and the words that were read are better.
  const ink = (from: number, to: number): number => { let n = 0; for (let i = from * out.width; i < to * out.width; i++) if (image.data[4 * i + 3] > 128) n++; return n / ((to - from) * out.width); };
  if (ink(0, out.height) < 0.01 || Math.max(ink(0, 1), ink(out.height - 1, out.height)) > 0.6 * ink(0, out.height)) return null;
  return { url: out.toDataURL("image/png"), box };
}

const RULES = 24;

/** Draws the music again on new pages, with everything that is printed around it, what the app added, and room for notes by hand. */
export async function cleanCopy({ xml, title, printed, marks, room, moved, changes, notes, logo, original }: CleanCopy): Promise<Uint8Array<ArrayBuffer>> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  await addFonts(pdf);
  const write = (style: "normal" | "bold", size: number, gray = 0): void => { pdf.setFont("Barbershop Sans", style); pdf.setFontSize(size); pdf.setTextColor(gray); };
  const inner = PAPER.width - 2 * PAPER.side, low = PAPER.height - PAPER.bottom;
  let y = PAPER.top, pageNumber = 1;
  const newPage = (): void => {
    pdf.addPage();
    pageNumber++;
    write("normal", 9, 90);
    pdf.text(`${title}, p. ${pageNumber}`, PAPER.width / 2, 28, { align: "center" });
    y = PAPER.top;
  };

  // ---- What the original prints around the music

  const known = (words: string): boolean => { const { characterToGlyph } = pdf.getFont().metadata as { characterToGlyph?(code: number): number }; return !characterToGlyph || [...words].every((c) => /\s/.test(c) || (pdf.getFont().metadata as { characterToGlyph(code: number): number }).characterToGlyph(c.codePointAt(0)!) > 0); };
  const heights = new Map<number, number>(), pictures = new Map<number, HTMLCanvasElement>();
  const everything = [...printed.head, ...printed.foot, ...printed.rest.flatMap((r) => r.lines)];
  for (const page of new Set(everything.map((t) => t.page))) heights.set(page, PAPER.width * (await original?.shape(page).catch(() => null) ?? PAPER.height / PAPER.width));
  write("normal", 10);
  const asPicture = new Set(original ? everything.filter((t) => !t.typed && (original.scanned || !known(t.text) || /(^|\s)[a-z]\.?\s?=/.test(t.text))) : []);
  const cuts = new Map<Printed, { url: string; box: Box }>();
  for (const t of asPicture) {
    if (!pictures.has(t.page)) { pictures.clear(); pictures.set(t.page, await original!.picture(t.page)); }
    const cut = cutOut(pictures.get(t.page)!, t.box);
    if (cut) cuts.set(t, cut);
  }
  const prose = new Set(printed.rest.flatMap((r) => r.lines)); // whole lines of it begin at the left
  const tallest = Math.max(0, ...printed.head.map((t) => t.box[3]));
  // In "q = 120" the q is a note in a music font.
  /** Puts a line as far from the left as on its page, and as large. `top` is where it begins. */
  const line = (t: Printed, top: number): void => {
    const high = heights.get(t.page)!, [x, , w, h] = t.box, cut = cuts.get(t);
    if (cut) {
      pdf.addImage(cut.url, "PNG", cut.box[0] * PAPER.width, top - (t.box[1] - cut.box[1]) * high, cut.box[2] * PAPER.width, cut.box[3] * high, undefined, "FAST");
      write("normal", Math.max(4, h * high * 0.8));
      if (known(t.text)) pdf.text(t.text, x * PAPER.width, top + h * high * 0.8, { renderingMode: "invisible" }); // for searching and copying
      return;
    }
    const bold = printed.head.includes(t) && (t.role === "title" || tallest > 0 && h > 0.8 * tallest && t.role !== "subtitle");
    write(bold ? "bold" : "normal", 100);
    const wide = pdf.getTextWidth(t.text) / 100, fits = (rows: number): number => (h * high) / (1.17 * rows);
    // The reader joins "Arranged by" and the name below it to one text with one box.
    const rows = wide * fits(1) > 1.5 * w * PAPER.width && fits(2) > 5.5 ? 2 : 1, size = Math.max(5, Math.min(fits(rows), rows > 1 ? Infinity : (1.06 * w * PAPER.width) / wide));
    pdf.setFontSize(size);
    const parts = rows > 1 ? pdf.splitTextToSize(t.text, Math.max(w * PAPER.width * 1.08, (wide * size) / 2 * 1.1)) as string[] : [t.text];
    const center = x + w / 2, align = Math.abs(center - 0.5) < 0.03 && (w < 0.6 || !prose.has(t)) ? "center" : center > 0.6 && x + w > 0.85 ? "right" : "left";
    const at = align === "center" ? center : align === "right" ? x + w : x;
    parts.forEach((words, i) => pdf.text(words, at * PAPER.width, top + size * (0.93 + 1.17 * i), { align }));
  };
  /** Lays out lines as they stand to each other on their page, and gives where each begins, counted from the first. Wide gaps get narrower. */
  const layout = (lines: Printed[], widest: number): { tops: number[]; height: number } => {
    const tops: number[] = [];
    let down = 0, shift = 0;
    lines.forEach((t, i) => {
      const high = heights.get(t.page)!, top = (t.box[1] - lines[0].box[1]) * high;
      if (i && top - shift - down > widest) shift = top - down - widest;
      tops.push(Math.max(0, top - shift));
      down = Math.max(down, tops[i] + t.box[3] * high);
    });
    return { tops, height: down };
  };
  const heading = (words: string, size: number, gray = 0): void => { write(gray ? "normal" : "bold", size, gray); pdf.text(words, PAPER.side, y + size); y += size * 1.45; };

  if (!printed.head.some((t) => t.role === "title")) { write("bold", 20); pdf.text(title, PAPER.width / 2, y + 16, { align: "center", maxWidth: inner }); y += 28; }
  const head = layout(printed.head, 16);
  printed.head.forEach((t, i) => line(t, y + head.tops[i]));
  y += head.height;
  if (moved) { write("normal", 9.5); y += 12; pdf.text(moved, PAPER.width - PAPER.side, y, { align: "right" }); }
  y += 10;
  const foot = layout(printed.foot, 14), footTop = low + 8 - foot.height;
  printed.foot.forEach((t, i) => line(t, footTop + foot.tops[i]));

  // ---- The music

  const holder = document.createElement("div");
  holder.style.cssText = "position:absolute;left:-99999px;top:0;width:1000px";
  document.body.append(holder);
  try {
    const both = new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("part").length > 1;
    // As on the screen, a line that is too full gives its last measure to the next one.
    for (let lines: number[] | null = [], left = 30; lines; left--) {
      holder.innerHTML = await draw(xml, { width: 1000, scale: 46, labels: room, logo: both, lines });
      lines = left ? crowded(holder) : null;
    }
    const svg = holder.querySelector("svg")!;
    uprightSigns(svg);
    if (!marks.labels.length) for (const g of svg.querySelectorAll("g.harm")) g.remove();
    if (both) placeLogo(svg, logo);
    for (const t of svg.querySelectorAll("g.label tspan:not(:has(*))")) t.textContent = t.textContent!.trim(); // wide spaces kept the room for the logo
    annotate(svg, { ...marks, doubtful: new Set(), corrected: new Set(), reworded: undefined, misread: undefined });
    for (const t of svg.querySelectorAll(".chord-name")) t.setAttribute("fill", "#6b1a29");
    for (const t of svg.querySelectorAll(".degree")) t.setAttribute("fill", "#175499");
    const drawing = svg.querySelector<SVGSVGElement>("svg.definition-scale")!;
    for (const t of drawing.querySelectorAll<SVGTextElement>("text")) drawNotes(t);
    const systems = [...drawing.querySelectorAll<SVGGElement>("g.system")].map((g) => { const b = g.getBBox(); return { top: b.y - 130, bottom: b.y + b.height + 330 }; });
    const full = drawing.viewBox.baseVal.width, scale = inner / full;

    let from = 0;
    while (from < systems.length) {
      const room = ((pageNumber === 1 && foot.height ? footTop - 6 : low) - y) / scale;
      let to = from + 1;
      while (to < systems.length && systems[to].bottom - systems[from].top <= room) to++;
      const height = systems[to - 1].bottom - systems[from].top;
      // What is left of a full page goes between its lines of music.
      const apart = to < systems.length && to - from > 1 ? Math.max(0, Math.min(30 / scale, (room - height) / (to - from - 1))) : 0, whole = height + apart * (to - from - 1);
      const part = svg.cloneNode(true) as SVGSVGElement;
      const music = part.querySelector<SVGSVGElement>("svg.definition-scale")!;
      [...music.querySelectorAll("g.system")].forEach((g, i) => { if (i < from || i >= to) g.remove(); else if (apart) g.setAttribute("transform", `translate(0, ${apart * (i - from)})`); });
      if (from) music.querySelector("image.logo")?.remove();
      music.setAttribute("viewBox", `0 ${systems[from].top} ${full} ${whole}`);
      part.setAttribute("viewBox", `0 0 ${full} ${whole}`);
      music.setAttribute("width", String(full));
      music.setAttribute("height", String(whole));
      holder.append(part);
      pdf.setTextColor(0);
      pdf.setFont("times", "normal"); // words without a weight of their own take the one that was used last
      await svg2pdf(part, pdf, { x: PAPER.side, y, width: inner, height: whole * scale });
      part.remove();
      y += whole * scale;
      from = to;
      if (from < systems.length) newPage();
    }
  } finally { holder.remove(); }
  // Below the copyright there is no room.
  let end = pageNumber === 1 && foot.height ? footTop - 6 : low;
  const fresh = (): void => { newPage(); end = low; };

  // ---- Notes from the other pages, and from below the music

  for (const { page, where, lines } of printed.rest) {
    const { tops, height } = layout(lines, 18);
    y += 10;
    const label = where === "top" || where === "bottom" ? `At the ${where} of page ${page} of the original:` : "", extra = label ? 13 : 0;
    if (y + extra + Math.min(height, 0.5 * low) > end) fresh();
    if (label) heading(label, 8.5, 110);
    let start = y;
    lines.forEach((t, i) => {
      if (start + tops[i] + t.box[3] * heights.get(page)! > end && start + tops[i] > PAPER.top) { fresh(); start = y - tops[i]; }
      line(t, start + tops[i]);
      y = Math.max(y, start + tops[i] + t.box[3] * heights.get(page)!);
    });
  }

  // ---- What the app added

  const paragraph = (words: string, size: number, indent = 0): void => {
    write("normal", size);
    for (const row of pdf.splitTextToSize(words, inner - indent) as string[]) {
      if (y + size * 1.3 > end) { fresh(); write("normal", size); }
      pdf.text(row, PAPER.side + indent, y + size);
      y += size * 1.3;
    }
  };
  const additions = [
    ...(marks.labels.length ? [`Chord names above the music.${marks.labels.some((l) => l.doubtful) ? " A question mark after a name means that the app is not sure of it." : ""}`] : []),
    ...(marks.degrees.size ? ["Numbers beside the notes: the place of each note in its chord, such as 1 for the root and ♭7 for the seventh. A note marked × does not belong to the chord."] : []),
    ...(marks.levels ? ["Colors behind the notes: how loud each note is sung so that the chord is in balance."] : []),
    ...(marks.melody ? ["The yellow line: it follows the melody from singer to singer."] : []),
    "Measure numbers at every measure, the layout of the lines and pages, the page headings and the logo.",
    ...(moved ? [`${moved}.`] : []),
    ...(notes.length ? ["The text under “Notes” at the end, which the user wrote."] : []),
  ];
  y += 16;
  if (y + 90 > end) fresh();
  pdf.setDrawColor(150);
  pdf.setLineWidth(0.6);
  pdf.line(PAPER.side, y, PAPER.width - PAPER.side, y);
  y += 8;
  heading("Quartet Theory additions", 12);
  paragraph("The app Quartet Theory drew this copy. These things are not in the original:", 9);
  const item = (words: string): void => {
    if (y + 12 > end) fresh();
    write("normal", 9);
    pdf.text("•", PAPER.side + 4, y + 9);
    paragraph(words, 9, 14);
  };
  /** Words of a person, some of them bold, broken into lines. */
  const written = ({ kind, runs }: Block): void => {
    const size = kind === "heading" ? 11 : 10, left = PAPER.side + (kind === "item" ? 14 : 0), right = PAPER.width - PAPER.side;
    let x = left, first = true;
    const row = (): void => { y += size * 1.35; x = left; };
    const room = (): void => { if (y + size * 1.35 > end) fresh(); };
    if (kind === "heading") { y += 5; if (y + 34 > end) fresh(); } else room();
    if (kind === "item") { write("normal", size); pdf.text("•", PAPER.side + 4, y + size); }
    for (const { text, bold } of runs) for (const word of text.split(/(?<= )(?! )/)) {
      write(bold || kind === "heading" ? "bold" : "normal", size);
      // A word that is wider than the paper, such as an address, is broken where it has to be.
      for (const piece of pdf.getTextWidth(word.trimEnd()) > right - left ? pdf.splitTextToSize(word, right - left) as string[] : [word]) {
        if (!first && x + pdf.getTextWidth(piece.trimEnd()) > right) { row(); room(); write(bold || kind === "heading" ? "bold" : "normal", size); }
        pdf.text(piece, x, y + size);
        x += pdf.getTextWidth(piece);
        first = false;
      }
    }
    row();
  };
  for (const words of additions) item(words);
  y += 4;
  if (changes.length) {
    paragraph("Changed on purpose, so the music or the words differ from the original here:", 9);
    for (const words of changes) item(words);
  } else paragraph("The notes and words are meant to be those of the original, as the app read them and the user corrected them.", 9);

  // ---- What the person wrote, and half a page of lines to write on by hand

  const area = PAPER.height / 2 - PAPER.bottom;
  if (notes.length) {
    y += 14;
    if (y + 60 > end) fresh();
    heading("Notes", 12);
    for (const block of notes) written(block);
  }
  if (y + 14 + area > end) fresh(); // a page of its own is ruled as a whole
  else y = Math.max(y + 14, end - area);
  if (!notes.length) heading("Notes", 12);
  pdf.setDrawColor(170);
  pdf.setLineWidth(0.5);
  for (y += RULES - 6; y <= end; y += RULES) pdf.line(PAPER.side, y, PAPER.width - PAPER.side, y);
  return new Uint8Array(pdf.output("arraybuffer"));
}

/** True when the reader recorded where the notes are, so that the original can be written on. */
export const canAnnotate = (reading: Reading | null): boolean => Object.values(reading?.notes ?? {}).some((n): n is typeof n & { box: Box } => Boolean(n.box && n.page));
