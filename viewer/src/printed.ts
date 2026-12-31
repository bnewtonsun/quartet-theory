/** What is printed around the music: the credits, the copyright, and notes at the top or bottom of any page. */
import type { Box, PageText, Reading } from "./contract.ts";

/** A piece of text in a PDF. Its box is in fractions of the page. */
export interface Piece { text: string; box: Box }
/** Where the notes of a page begin and end, as fractions of its height. */
export type Spans = Map<number, { top: number; bottom: number }>;

export type Printed = PageText & { page: number; box: Box };
/** `head` and `foot` belong to the first page of the music. `rest` holds everything else, page by page. */
export interface Sorted { head: Printed[]; foot: Printed[]; rest: { page: number; where: "end" | "top" | "bottom" | "page"; lines: Printed[] }[] }

const ROLES: [string, RegExp][] = [
  ["copyright", /©|\(c\)|copyright|all rights|reserved|permission|\bcopying\b|reproduc|prosecution/i], ["performance-note", /\bnote:|contest|motto|sung|intention/i],
  ["arranger", /\barr(\.|angement|anged|anger)?\b/i], ["lyricist", /\b(words|lyrics?|lyricist)\b/i], ["composer", /\b(music|composed|composer|traditional|trad\.)/i], ["tempo", /^(freely|moderato|moderately|slowly|allegro|a tempo|rit)/i],
];
/** Arrangers write a date at the end of the music. */
const DATE = /\b\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b|^\W*(1[6-9]|20)\d\d\W*$/;
const tokens = (s: string): string[] => s.split(/[\s=]+/).filter(Boolean);
/** A line in letters alone, without a page number, to find it again on another page. */
const letters = (s: string): string => s.toLowerCase().replace(/\b(p|pg|page)\b\.?\s*\d*\s*$/, "").replace(/[^\p{L}]/gu, "");

export function spansOf(reading: Reading | null): Spans {
  const out: Spans = new Map();
  for (const { page, box } of Object.values(reading?.notes ?? {})) if (page && box) {
    const was = out.get(page) ?? { top: 1, bottom: 0 };
    out.set(page, { top: Math.min(was.top, box[1]), bottom: Math.max(was.bottom, box[1] + box[3]) });
  }
  return out;
}

/** Joins the pieces of a page that stand on one line. `shape` is the height of the page divided by its width. */
export function linesOf(pieces: Piece[], shape: number): Piece[] {
  const lines: Piece[] = [];
  for (const { text, box: [x, y, w, h] } of pieces.filter((p) => p.text.trim()).sort((a, b) => a.box[0] - b.box[0])) {
    const near = lines.filter(({ box: [lx, ly, lw, lh] }) => {
      const high = Math.min(h, lh), gap = x - lx - lw;
      return Math.abs(ly + lh / 2 - y - h / 2) < 0.3 * high && Math.max(h, lh) < 1.5 * high && gap < 1.6 * high * shape && gap > -high * shape;
    })[0];
    if (!near) { lines.push({ text, box: [x, y, w, h] }); continue; }
    const [lx, ly, lw, lh] = near.box, apart = x - lx - lw > 0.1 * h * shape;
    near.text += (apart && !/\s$/.test(near.text) && !/^\s/.test(text) ? " " : "") + text;
    const top = Math.min(ly, y);
    near.box = [lx, top, Math.max(lx + lw, x + w) - lx, Math.max(ly + lh, y + h) - top];
  }
  return lines.map((l) => ({ ...l, text: l.text.trim().replace(/\s+/g, " ") })).sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

/** Readers before 0.9 mixed up the lines of a PDF's own text. */
export const isMixedUp = ({ reader, source }: Reading): boolean => source.kind === "engraved-pdf" && reader.name.startsWith("barbershop reader") && Number(reader.version.split(".")[0]) === 0 && Number(reader.version.split(".")[1]) < 9;

/** The name that is printed below a line such as "Arranged by". */
const nameBelow = <T extends Piece>({ text, box: [x, y, w, h] }: Piece, lines: T[]): T | undefined =>
  /\bby:?$/i.test(text) ? lines.find((o) => /\p{L}{2}/u.test(o.text) && o.box[1] > y + 0.4 * h && o.box[1] < y + 2 * h && o.box[0] < x + w && o.box[0] + o.box[2] > x) : undefined;

/** The text of such a reading, line by line. The reader told these words from those that are sung, so its words say which lines count. */
export function sortOut(texts: PageText[], pages: Map<number, Piece[]>, spans: Spans): PageText[] {
  const out: PageText[] = [];
  for (const [page, lines] of pages) {
    const its = texts.filter((t) => t.page === page), known = new Set(its.flatMap((t) => tokens(t.text)));
    const span = spans.get(page), middle = (l: Piece): number => l.box[1] + l.box[3] / 2;
    const mine = lines.filter((l) => {
      const words = tokens(l.text), told = words.filter((w) => known.has(w)).length;
      return (/\p{L}.*\p{L}/u.test(l.text) || DATE.test(l.text)) && told >= 0.75 * words.length && !(span && middle(l) > span.top && middle(l) < span.bottom);
    });
    // A name below "Arranged by" that stands close to the music can have been taken for sung words.
    for (const l of [...mine]) {
      const name = nameBelow(l, lines);
      if (name && !mine.includes(name)) mine.splice(mine.indexOf(l) + 1, 0, name);
    }
    // A page whose words are not found again keeps what the reader gave.
    const found = new Set(mine.flatMap((l) => tokens(l.text))), real = [...known].filter((w) => /\p{L}{3}/u.test(w));
    if (real.filter((w) => found.has(w)).length < 0.6 * real.length) { out.push(...its); continue; }
    const above = mine.filter((l) => !span || middle(l) < span.top), tall = Math.max(0, ...above.map((l) => l.box[3])), usual = mine.map((l) => l.box[3]).sort((a, b) => a - b)[mine.length >> 1];
    for (const l of mine) {
      let role = ROLES.find(([, is]) => is.test(l.text))?.[0] ?? "other";
      // A title can hold words such as "Music". It is larger than the credits.
      const large = l.box[3] > 1.3 * usual && ["composer", "lyricist", "arranger"].includes(role) && !/\bby\b|^arr/i.test(l.text);
      if (page === 1 && above.includes(l) && (role === "other" || role === "performance-note" || large) && l.box[3] > 0.8 * tall) role = /^\(.*\)$/.test(l.text) && above.length > 1 ? "subtitle" : "title";
      out.push({ role, text: l.text, confidence: 0.99, page, box: l.box.map((v) => Number(Math.min(1, Math.max(0, v)).toFixed(5))) as Box });
    }
  }
  return out;
}

/** A score that was not read from a page has credits without places, so they get the usual ones. */
function placed(texts: PageText[]): Printed[] {
  let [middle, right, low, notes] = [0.04, 0.09, 0.93, 0.55];
  return texts.map((t) => {
    if (t.box) return { ...t, page: t.page ?? 1, box: t.box };
    const wide = Math.min(0.86, t.text.length * 0.0085);
    if (t.role === "copyright") return { ...t, page: 1, box: [0.5 - wide / 2, (low += 0.014) - 0.014, wide, 0.014] };
    if (["lyricist", "composer", "arranger", "date"].includes(t.role)) return { ...t, page: 1, box: [0.93 - wide, (right += 0.018) - 0.018, wide, 0.018] };
    if (["other", "performance-note"].includes(t.role)) return { ...t, page: 1, box: [0.07, (notes += 0.018) - 0.018, 0.86, 0.018] };
    const high = t.role === "title" ? 0.035 : 0.02, its = Math.min(0.86, wide * (t.role === "title" ? 1.8 : 1));
    middle += high;
    right = Math.max(right, middle + 0.005);
    return { ...t, page: 1, box: [0.5 - its / 2, middle - high, its, high] };
  });
}

/**
 * Says where each printed line goes in a new copy. Nothing is left out but the title that is repeated at the top of each page, lines
 * that stand on several pages, what the music itself shows (`marks`, such as "Chorus"), and sung words that the reader could not place.
 */
export function sortPrinted(texts: PageText[], title: string, spans: Spans, sung: Set<string>, marks: string[]): Sorted {
  const all = placed(texts), first = Math.min(...spans.keys()), last = Math.max(...spans.keys());
  const begin = Number.isFinite(first) ? first : 1, end = Number.isFinite(last) ? last : 1;
  const drawn = new Set(marks.flatMap((m) => tokens(m.toLowerCase()))), headings = [title, all.filter((t) => t.role === "title").map((t) => t.text).join(" ")].map(letters), out: Sorted = { head: [], foot: [], rest: [] }, seen = new Set<string>(), names = new Set(all.map((t) => nameBelow(t, all.filter((o) => o.page === t.page))));
  for (const t of all.sort((a, b) => a.page - b.page || a.box[1] - b.box[1] || a.box[0] - b.box[0])) {
    const span = spans.get(t.page), middle = t.box[1] + t.box[3] / 2, above = span ? middle < span.top : t.page === 1 && !spans.size && middle < 0.5, words = tokens(t.text), key = letters(t.text);
    const close = span && middle > span.top - 0.09 && middle < span.bottom + 0.09;
    if (close && !names.has(t) && words.every((w) => /^\W+$/.test(w) || sung.has(w))) continue;
    if (close && above && words.every((w) => drawn.has(w.toLowerCase()))) continue;
    if (t.page > begin && (above || t.box[1] < 0.1) && key && headings.some((it) => key === it || it.length > 5 && (key.includes(it) && key.length < it.length + 6 || it.includes(key) && key.length > 0.5 * it.length))) continue;
    if (t.page > begin && above && key.length > 3 && seen.has(key)) continue;
    seen.add(key);
    if (t.page === begin && above) out.head.push(t);
    // Notes can stand right below the music, and the copyright below those.
    else if (t.page === begin && (t.box[1] > 0.84 || t.role === "copyright")) out.foot.push(t);
    else {
      const where = !spans.size ? "end" : !span ? "page" : above ? "top" : t.page === end ? "end" : "bottom", group = out.rest.find((r) => r.page === t.page && r.where === where);
      if (group) group.lines.push(t); else out.rest.push({ page: t.page, where, lines: [t] });
    }
  }
  // The same copyright at the bottom of every page is needed once.
  const told = new Set([...out.head, ...out.foot].map((t) => letters(t.text)));
  out.rest = out.rest.filter((r) => { const more = r.lines.some((t) => !told.has(letters(t.text)) || !letters(t.text)); for (const t of r.lines) told.add(letters(t.text)); return more || r.where === "page"; });
  return out;
}
