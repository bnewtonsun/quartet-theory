/** Saves the music as PDF: the original pages with chords written on them, or a clean new copy. */
import type { Box, Chord, PageText, Reading } from "./contract.ts";
import { shade, strength } from "./balance.ts";
import { annotate, draw, type Label, type Marks, MELODY, uprightSigns } from "./engrave.ts";
import { asPdf } from "./pages.ts";
import { pretty } from "./pitch.ts";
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

/** Points on US letter paper. */
const PAPER = { width: 612, height: 792, side: 42, top: 40, bottom: 46 };

/** Draws the music again on new pages, with every text of the original. `musicTop` is how far down its first page the music began. */
export async function cleanCopy(xml: string, title: string, texts: PageText[], marks: Marks, musicTop: number, moved = ""): Promise<Uint8Array<ArrayBuffer>> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
  for (const [url, style] of [[regularUrl, "normal"], [boldUrl, "bold"]]) {
    pdf.addFileToVFS(`${style}.ttf`, base64(await font(url)));
    pdf.addFont(`${style}.ttf`, "Barbershop Sans", style);
  }
  const inner = PAPER.width - 2 * PAPER.side;
  const lines = (words: string, size: number): string[] => { pdf.setFontSize(size); return pdf.splitTextToSize(words, inner) as string[]; };
  const of = (...roles: string[]): string[] => [...new Set(texts.filter((t) => roles.includes(t.role)).map((t) => t.text))];

  let y = PAPER.top;
  const put = (words: string, size: number, style: "normal" | "bold", align: "left" | "center" | "right"): void => {
    pdf.setFont("Barbershop Sans", style);
    for (const line of lines(words, size)) {
      y += size * 1.25;
      pdf.text(line, align === "left" ? PAPER.side : align === "center" ? PAPER.width / 2 : PAPER.width - PAPER.side, y, { align });
    }
  };
  put(of("title")[0] ?? title, 20, "bold", "center");
  const above = (t: PageText): boolean => (t.page ?? 1) === 1 && (t.box?.[1] ?? 1) < musicTop;
  const notes = texts.filter((t) => ["performance-note", "other"].includes(t.role));
  for (const t of [...of("title").slice(1), ...of("subtitle"), ...notes.filter(above).map((x) => x.text)]) put(t, 11, "normal", "center");
  y += 4;
  for (const t of of("lyricist", "composer", "arranger", "date")) put(t, 9.5, "normal", "right");
  if (moved) put(moved, 9.5, "normal", "right");
  for (const t of of("tempo")) put(t, 10, "bold", "left");
  y += 8;
  const foot = of("copyright");
  const footHeight = foot.reduce((sum, t) => sum + lines(t, 8).length * 10.5, 0);

  const holder = document.createElement("div");
  holder.style.cssText = "position:absolute;left:-99999px;top:0;width:1000px";
  document.body.append(holder);
  try {
    holder.innerHTML = await draw(xml, { width: 1000, scale: 46, labels: marks.labels });
    const svg = holder.querySelector("svg")!;
    uprightSigns(svg);
    annotate(svg, { ...marks, doubtful: new Set(), corrected: new Set(), reworded: undefined, misread: undefined });
    for (const t of svg.querySelectorAll(".chord-name")) t.setAttribute("fill", "#6b1a29");
    for (const t of svg.querySelectorAll(".degree")) t.setAttribute("fill", "#175499");
    const drawing = svg.querySelector<SVGSVGElement>("svg.definition-scale")!;
    const systems = [...drawing.querySelectorAll<SVGGElement>("g.system")].map((g) => { const b = g.getBBox(); return { top: b.y - 130, bottom: b.y + b.height + 330 }; });
    const full = drawing.viewBox.baseVal.width, scale = inner / full;

    let from = 0, page = 1;
    while (from < systems.length) {
      const room = (PAPER.height - PAPER.bottom - (page === 1 ? footHeight : 0) - y) / scale;
      let to = from + 1;
      while (to < systems.length && systems[to].bottom - systems[from].top <= room) to++;
      const height = systems[to - 1].bottom - systems[from].top;
      const part = svg.cloneNode(true) as SVGSVGElement;
      const music = part.querySelector<SVGSVGElement>("svg.definition-scale")!;
      [...music.querySelectorAll("g.system")].forEach((g, i) => { if (i < from || i >= to) g.remove(); });
      music.setAttribute("viewBox", `0 ${systems[from].top} ${full} ${height}`);
      part.setAttribute("viewBox", `0 0 ${full} ${height}`);
      music.setAttribute("width", String(full));
      music.setAttribute("height", String(height));
      holder.append(part);
      await svg2pdf(part, pdf, { x: PAPER.side, y, width: inner, height: height * scale });
      part.remove();
      y += height * scale;
      from = to;
      if (page === 1) {
        let fy = PAPER.height - PAPER.bottom - footHeight + 14;
        pdf.setFont("Barbershop Sans", "normal");
        for (const t of foot) for (const line of lines(t, 8)) { pdf.text(line, PAPER.width / 2, (fy += 10.5), { align: "center" }); }
      }
      if (from < systems.length) { pdf.addPage(); page++; y = PAPER.top; }
    }
  } finally { holder.remove(); }

  const extra = notes.filter((t) => !above(t)).map((t) => t.text);
  if (extra.length) {
    y += 14;
    for (const t of extra) {
      if (y + lines(t, 9).length * 12 > PAPER.height - PAPER.bottom) { pdf.addPage(); y = PAPER.top; }
      put(t, 9, "normal", "left");
    }
  }
  return new Uint8Array(pdf.output("arraybuffer"));
}

/** True when the reader recorded where the notes are, so that the original can be written on. */
export const canAnnotate = (reading: Reading | null): boolean => Object.values(reading?.notes ?? {}).some((n): n is typeof n & { box: Box } => Boolean(n.box && n.page));
