/**
 * The whole song map on one landscape page, for singers who study it without the app. On paper nothing opens on a tap, so every note and
 * every text about a section stands there in full.
 *
 * `layoutMap` decides where everything goes, and `mapPdf` draws it. The song runs in one line across the page as long as its words stay
 * readable. A longer one goes on in further lines below, like music does.
 */
import { h } from "./dom.ts";
import { type Sounding, tensionLine } from "./tension.ts";
import { heightAt, type Melody, type Plan, type PlanNote, POINTS } from "./plan.ts";

export type Paper = "letter" | "legal" | "tabloid" | "a4" | "a3";
/** Pages lying on their long side, in points. */
export const PAPERS: Record<Paper, { name: string; about: string; width: number; height: number }> = {
  letter: { name: "Letter", about: "8.5 × 11 inches", width: 792, height: 612 },
  legal: { name: "Legal", about: "8.5 × 14 inches", width: 1008, height: 612 },
  tabloid: { name: "Tabloid", about: "11 × 17 inches, for a large map", width: 1224, height: 792 },
  a4: { name: "A4", about: "210 × 297 mm", width: 841.89, height: 595.28 },
  a3: { name: "A3", about: "297 × 420 mm, for a large map", width: 1190.55, height: 841.89 },
};

type Style = "normal" | "bold";
export type Measure = (words: string, style: Style, size: number) => number;
export type Shape =
  | { kind: "text"; x: number; y: number; words: string; style: Style; size: number; color: string }
  | { kind: "box"; x: number; y: number; width: number; height: number; color: string; round?: number }
  | { kind: "line"; points: [number, number][]; color: string; width: number; dash?: boolean }
  /** A smooth curve through the points. */
  | { kind: "curve"; points: [number, number][]; color: string; width: number }
  | { kind: "dot"; x: number; y: number; r: number; color: string }
  | { kind: "area"; points: [number, number][]; color: string };
export interface MapPage { shapes: Shape[]; /** How many lines the song takes. */ lines: number; /** The size of the smallest words about the song, in points. */ smallest: number }
export interface MapSheet { title: string; credits: string; song: Melody; plan: Plan; /** Left out, the page has no line for the chords. */ chords?: Sounding[] }

const INK = "#1c2126", MUTED = "#55606a", RED = "#c22b3c", LEATHER = "#6b1a29", CHORDS = "#1f6f5c";
const LETTERS: Record<string, [tint: string, deep: string]> = { A: ["#dce9f7", "#175499"], B: ["#fbdfe2", "#a51f2f"], C: ["#dff0e2", "#22683a"], D: ["#ece2f6", "#64379a"], E: ["#fbe7d3", "#8f4a00"], F: ["#d9f0f0", "#0b5f63"] };
const lettered = (letter: string): [string, string] => LETTERS[letter] ?? ["#e8ebee", INK];
/** Half as strong, behind the line. */
const pale = (hex: string): string => `#${hex.match(/[0-9a-f]{2}/g)!.map((c) => Math.round((parseInt(c, 16) + 255) / 2).toString(16).padStart(2, "0")).join("")}`;
const CARDS = { story: "#ffe58a", singing: "#bcd9f8" }, DOTS = { story: "#c98a00", singing: "#175499" };
/** Sizes in points, before the whole map is made smaller to fit. */
const WORDS = 9.5, NOTES = 9, LEAD = 1.2, MARGIN = 28, BAR = 16, MELODY = 38, FLAG = 26, GAP = 14, FOOT = 18;
/** No text about the song gets smaller than this unless there is no other way, and no column narrower. */
const READABLE = 7, NARROWEST = 46;

interface Run { words: string; style: Style; color: string }
/** Breaks words into lines. A word longer than the line is broken too. */
function wrap(runs: Run[], width: number, size: number, measure: Measure): Run[][] {
  const lines: Run[][] = [];
  let line: Run[] = [], used = 0;
  const end = (): void => { lines.push(line); line = []; used = 0; };
  const add = (words: string, run: Run, wide: number, space: number): void => {
    const last = line.at(-1);
    if (last && last.style === run.style && last.color === run.color) last.words += (space ? " " : "") + words;
    else line.push({ ...run, words: (space ? " " : "") + words });
    used += space + wide;
  };
  for (const run of runs) run.words.split("\n").forEach((part, i) => {
    if (i) end();
    for (let word of part.split(/\s+/).filter(Boolean)) {
      let wide = measure(word, run.style, size);
      const space = used ? measure(" ", run.style, size) : 0;
      if (used + space + wide <= width) { add(word, run, wide, space); continue; }
      if (used) end();
      while (wide > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && measure(word.slice(0, n), run.style, size) > width) n--;
        add(word.slice(0, n), run, 0, 0);
        end();
        word = word.slice(n);
        wide = measure(word, run.style, size);
      }
      add(word, run, wide, 0);
    }
  });
  if (line.length || !lines.length) end();
  return lines;
}

/** Whether no word has to be broken in a column this wide. */
const whole = (runs: Run[], width: number, size: number, measure: Measure): boolean => runs.every((r) => r.words.split(/\s+/).every((w) => measure(w, r.style, size) <= width));

interface Part { section: number; from: number; to: number; first: boolean }
/** Cuts the song into lines of about the same length, where a section begins or, if need be, a phrase. Null when it can't be cut so often. */
function cut(sheet: MapSheet, lines: number): Part[][] | null {
  const { song, plan } = sheet, starts = plan.sections.map((s) => s.at), cuts = [0];
  for (let i = 1; i < lines; i++) {
    const ideal = (song.length * i) / lines, near = (all: number[]): number | undefined => all.filter((x) => x > cuts.at(-1)! + 1 && x < song.length - 1).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
    const section = near(starts), place = section !== undefined && Math.abs(section - ideal) < (0.2 * song.length) / lines ? section : near([...starts, ...song.phrases.map((p) => p.from)]);
    if (place === undefined) return null;
    cuts.push(place);
  }
  cuts.push(song.length);
  return cuts.slice(1).map((to, i) => plan.sections.flatMap((s, k) => {
    const [a, b] = [Math.max(s.at, cuts[i]), Math.min(plan.sections[k + 1]?.at ?? song.length, to)];
    return b > a + 0.01 ? [{ section: k, from: a, to: b, first: a === s.at }] : [];
  }));
}

/** Gives each section the width that its longest word needs, taken from the ones that have more than that. */
function columns(widths: number[], needs: number[]): number[] {
  const all = widths.reduce((a, b) => a + b, 0), wanted = needs.reduce((a, b) => a + b, 0), least = needs.map((n) => n * Math.min(1, all / wanted));
  const lack = widths.reduce((sum, w, i) => sum + Math.max(0, least[i] - w), 0), spare = widths.reduce((sum, w, i) => sum + Math.max(0, w - least[i]), 0);
  return widths.map((w, i) => (w <= least[i] ? least[i] : w - ((w - least[i]) * lack) / spare));
}

interface Card { note: PlanNote; left: number; lane: number; width: number; height: number; lines: Run[][] }
/** Every note gets a card close to its place, in as few rows as that takes. The first row is the one nearest to the line. */
function placeCards(notes: PlanNote[], x: (at: number) => number, width: number, measure: Measure): { cards: Card[]; lanes: number[] } {
  const sized = [...notes].sort((a, b) => a.at - b.at).map((note) => {
    const runs = [{ words: note.text, style: "normal" as const, color: INK }];
    for (const most of [96, 140, 200, 300, 440]) {
      const lines = wrap(runs, most - 12, NOTES, measure);
      if (lines.length > 5 && most < 440 && most * 1.4 < width) continue;
      const wide = Math.min(most, 12 + Math.max(14, ...lines.map((l) => l.reduce((sum, r) => sum + measure(r.words, r.style, NOTES), 0))));
      return { note, lines, width: wide, height: lines.length * NOTES * LEAD + 7 };
    }
    throw new Error("no width");
  });
  for (let rows = 1; ; rows++) {
    const ends = Array<number>(rows).fill(-6), cards: Card[] = [];
    for (const c of sized) {
      const wanted = Math.max(0, Math.min(x(c.note.at) - 10, width - c.width));
      const [lane, left] = ends.map((e, i) => [i, Math.max(e + 6, wanted)] as const).sort((a, b) => a[1] - b[1] || a[0] - b[0])[0];
      if (rows < sized.length && (left - wanted > 34 || left + c.width > width + 0.5)) break;
      ends[lane] = left + c.width;
      cards.push({ ...c, left, lane });
    }
    if (cards.length === sized.length) return { cards, lanes: ends.map((_, i) => Math.max(0, ...cards.filter((c) => c.lane === i).map((c) => c.height + 5))).filter(Boolean) };
  }
}

/** Lays the map out on a page of this size, or gives null when it has no room there. */
function arrange(sheet: MapSheet, W: number, H: number, count: number, measure: Measure, strict: boolean): Shape[] | null {
  const { song, plan } = sheet, parts = cut(sheet, count);
  if (!parts) return null;
  const shapes: Shape[] = [], width = W - 2 * MARGIN, lead = WORDS * LEAD;
  const write = (lines: Run[][], x: number, top: number, size: number): void => lines.forEach((line, i) => {
    let at = x;
    for (const r of line) { shapes.push({ kind: "text", x: at, y: top + size * (0.93 + LEAD * i), words: r.words, style: r.style, size, color: r.color }); at += measure(r.words, r.style, size); }
  });

  // ---- The title, and the story of the whole song
  let top = MARGIN;
  const title = wrap([{ words: sheet.title, style: "bold", color: LEATHER }], width * 0.6, 18, measure);
  write(title, MARGIN, top, 18);
  const beside = MARGIN + measure(title[0].map((r) => r.words).join(""), "bold", 18) + 14;
  if (sheet.credits) {
    const credits = wrap([{ words: sheet.credits, style: "normal", color: MUTED }], W - MARGIN - beside, WORDS, measure);
    write(credits, beside, top + 7, WORDS);
    top += Math.max(title.length * 18 * LEAD, 7 + credits.length * lead);
  } else top += title.length * 18 * LEAD;
  const leads = plan.leads && (plan.leads === "story" ? "The story leads this song." : "The beat leads this song.");
  if (plan.story || leads) {
    const lines = wrap([...(plan.story ? [{ words: "Story:", style: "bold" as const, color: INK }, { words: plan.story, style: "normal" as const, color: INK }] : []), ...(leads ? [{ words: leads, style: "normal" as const, color: MUTED }] : [])], width, WORDS, measure);
    write(lines, MARGIN, top + 2, WORDS);
    top += 2 + lines.length * lead;
  }
  top += 8;

  // ---- What each line of the song needs
  const longest = Math.max(...parts.map((p) => p.at(-1)!.to - p[0].from)), beat = width / longest;
  let broken = false;
  const column = (runs: Run[], width: number, size: number): Run[][] => { broken ||= !whole(runs, width, size, measure); return wrap(runs, width, size, measure); };
  const hooked = (from: number): boolean => plan.hooks.some((x) => Math.abs(x - from) < 0.01);
  const rows = parts.map((all, r) => {
    const from = all[0].from, to = all.at(-1)!.to, x = (at: number): number => (at - from) * beat, wide = x(to), inside = (at: number): boolean => at >= from - 0.01 && (at < to - 0.01 || r === parts.length - 1);
    const { cards, lanes } = placeCards(plan.notes.filter((n) => inside(n.at) && n.text.trim()), x, wide, measure);
    const styled = (p: { from: number; words: string }): Run => ({ words: p.words, style: hooked(p.from) ? "bold" : "normal", color: hooked(p.from) ? RED : INK });
    const phrases = song.phrases.filter((p) => inside(p.from) && p.words), sung = all.map((p) => phrases.filter((q) => q.from >= p.from - 0.01 && q.from < p.to - 0.01).map(styled));
    const texts = all.map((p) => {
      const s = plan.sections[p.section], back = plan.sections.findIndex((o) => o.letter === s.letter) < p.section;
      return p.first ? ([["Story:", s.happens, "#fff3c4"], ["New:", back ? s.change : "", "#eee3fa"]] as const).flatMap(([name, words, color]) => (words ? [{ color, runs: [{ words: name, style: "bold", color: INK }, { words, style: "normal", color: INK }] as Run[] }] : [])) : [];
    });
    const widest = (runs: Run[], size: number): number => Math.max(0, ...runs.flatMap((r) => r.words.split(/\s+/).map((w) => measure(w, r.style, size))));
    const wides = columns(all.map((p) => x(p.to) - x(p.from)), all.map((_, i) => Math.max(NARROWEST, widest(sung[i], WORDS) + 7.5, ...texts[i].map((t) => widest(t.runs, NOTES) + 10.5)))), lefts = wides.map((_, i) => wides.slice(0, i).reduce((a, b) => a + b, 0));
    const told = texts.map((boxes, i) => boxes.map((b) => ({ color: b.color, lines: column(b.runs, wides[i] - 10, NOTES) })));
    const band = Math.max(0, ...told.map((t) => t.reduce((sum, b) => sum + b.lines.length * NOTES * LEAD + 8, 0)));
    // The words: each under its note if there is room, or else by phrase, or by section.
    let words: { x: number; lines: Run[][] }[] | null = [], end = -9;
    for (const n of song.notes.filter((n) => inside(n.at) && n.word)) {
      const at = Math.max(x(n.at), end + (n.word === "-" ? 0 : 3)), phrase = song.phrases.findLast((p) => p.from <= n.at + 0.01), run = styled({ from: phrase?.from ?? -9, words: n.word });
      if (at - x(n.at) > 5) { words = null; break; }
      words!.push({ x: at, lines: [[run]] });
      end = at + measure(n.word, run.style, WORDS);
    }
    if (!words) {
      const boxes = phrases.map((p, i) => ({ x: x(p.from), wide: x(Math.min(to, phrases[i + 1]?.from ?? to)) - x(p.from) - 6, p }));
      if (boxes.every((b) => b.wide >= NARROWEST && whole([styled(b.p)], b.wide, WORDS, measure))) words = boxes.map((b) => ({ x: b.x, lines: wrap([styled(b.p)], b.wide, WORDS, measure) }));
      if (!words || words.some((w) => w.lines.length > 4)) words = all.map((_, i) => ({ x: lefts[i], lines: sung[i].length ? column(sung[i], wides[i] - 7, WORDS) : [] }));
    }
    const lines = Math.max(0, ...words.map((w) => w.lines.length));
    return { all, from, to, x, wide, cards, lanes, wides, lefts, told, band, words, narrow: Math.min(...wides), height: lanes.reduce((a, b) => a + b, 0) + FLAG + BAR + band + MELODY + lines * lead };
  });
  if (strict && (broken || rows.some((r) => r.narrow < NARROWEST - 0.5))) return null;
  const spare = H - MARGIN - FOOT - top - rows.reduce((sum, r) => sum + r.height, 0) - GAP * (rows.length - 1), plot = spare / rows.length;
  if (plot < (count > 1 ? 72 : 100)) return null;

  // ---- The drawing
  const steps = song.notes.map((n) => n.step), low = Math.min(...steps), high = Math.max(...steps), gap = Math.min(2.6, (MELODY - 10) / Math.max(1, high - low)), middle = (low + high) / 2;
  for (const row of rows) {
    const X = (at: number): number => MARGIN + row.x(at), over = row.lanes.reduce((a, b) => a + b, 0), zero = top + over + FLAG, bottom = zero + plot, Y = (v: number): number => zero + (1 - v) * (plot - 6);
    for (const p of row.all) shapes.push({ kind: "box", x: X(p.from), y: top, width: X(p.to) - X(p.from), height: bottom - top, color: pale(lettered(plan.sections[p.section].letter)[0]) });
    const bars = song.bars.filter((b) => b.at > row.from + 0.01 && b.at < row.to - 0.01);
    if ((song.bars[0]?.length ?? 0) * beat > 5) for (const b of bars) shapes.push({ kind: "line", points: [[X(b.at), zero - 6], [X(b.at), bottom]], color: "#d3dae0", width: 0.5 });
    for (const p of row.all.slice(1)) shapes.push({ kind: "line", points: [[X(p.from), top], [X(p.from), bottom]], color: "#8a959e", width: 0.7, dash: true });
    const heightOf = (at: number): number => Y(heightAt(plan.line, at) ?? 0.5), skip = Math.max(1, Math.round((3 / beat) * POINTS));
    for (const { points, doubtful } of sheet.chords ? tensionLine(sheet.chords, Math.max(0.5, 6 / beat)) : []) {
      // Straight from point to point, which is smooth enough this close together, and can be dotted.
      const own = points.filter((p, i) => p.at >= row.from - 0.01 && p.at <= row.to + 0.01 && (i % Math.max(1, Math.round((1.5 / beat) * POINTS)) === 0 || i === points.length - 1)).map((p): [number, number] => [X(p.at), Y(p.value)]);
      if (own.length > 1) shapes.push({ kind: "line", points: own, color: CHORDS, width: 1.4, dash: doubtful });
    }
    let run: [number, number][] = [];
    const flush = (): void => { if (run.length) shapes.push({ kind: "curve", points: run, color: RED, width: 2.6 }); run = []; };
    const [first, last] = [Math.ceil(row.from * POINTS - 0.01), Math.min(plan.line.length - 1, Math.floor(row.to * POINTS + 0.01))];
    for (let i = first; i <= last; i++) {
      const v = plan.line[i] ?? null;
      if (v === null) { flush(); continue; }
      if (i % skip === 0 || i === first || i === last || plan.line[i + 1] == null || plan.line[i - 1] == null) run.push([X(i / POINTS), Y(v)]);
    }
    flush();
    const bases = row.lanes.map((_, i) => top + over - row.lanes.slice(0, i).reduce((a, b) => a + b, 0));
    for (const c of row.cards) shapes.push({ kind: "line", points: [[Math.max(MARGIN + c.left + 5, Math.min(MARGIN + c.left + c.width - 5, X(c.note.at))), bases[c.lane] - 5], [X(c.note.at), heightOf(c.note.at)]], color: "#8f979d", width: 0.8 });
    for (const [at, words, chords] of [[zero - 7, "Strong feeling", "Dissonant"], [bottom - 13, "Calm", "Consonant"]] as const) {
      const wide = measure(words, "normal", 7.5), more = sheet.chords ? measure(chords, "normal", 7.5) + 6 : 0;
      shapes.push({ kind: "box", x: MARGIN + 3, y: at, width: wide + more + 6, height: 10.5, color: "#ffffff", round: 2 });
      write([[{ words, style: "normal", color: MUTED }]], MARGIN + 6, at + 1, 7.5);
      if (more) write([[{ words: chords, style: "normal", color: CHORDS }]], MARGIN + 12 + wide, at + 1, 7.5);
    }
    for (const c of row.cards) shapes.push({ kind: "dot", x: X(c.note.at), y: heightOf(c.note.at), r: 3.4, color: DOTS[c.note.kind] });
    if (plan.peak !== undefined && plan.peak >= row.from - 0.01 && (plan.peak < row.to - 0.01 || row === rows.at(-1))) {
      const [px, py] = [X(plan.peak), heightOf(plan.peak)], wide = measure("High point", "bold", WORDS), way = px + wide + 20 > W - MARGIN ? -1 : 1;
      shapes.push({ kind: "line", points: [[px, py], [px, py - 23]], color: LEATHER, width: 1.6 }, { kind: "dot", x: px, y: py, r: 3, color: LEATHER });
      shapes.push({ kind: "area", points: [[px, py - 23], [px + way * 10, py - 23], [px + way * 6.5, py - 18.5], [px + way * 10, py - 14], [px, py - 14]], color: LEATHER });
      write([[{ words: "High point", style: "bold", color: LEATHER }]], way > 0 ? px + 13 : px - 13 - wide, py - 24, WORDS);
    }
    for (const c of row.cards) {
      const y = bases[c.lane] - 5 - c.height;
      shapes.push({ kind: "box", x: MARGIN + c.left, y, width: c.width, height: c.height, color: CARDS[c.note.kind], round: 2 });
      write(c.lines, MARGIN + c.left + 6, y + 3, NOTES);
    }
    let y = bottom;
    row.all.forEach((p) => {
      const s = plan.sections[p.section], [tint, deep] = lettered(s.letter), left = X(p.from), wide = X(p.to) - left;
      shapes.push({ kind: "box", x: left, y, width: wide - 1, height: BAR, color: tint });
      const letter = measure(s.letter, "bold", 10);
      if (wide > letter + 4) write([[{ words: s.letter, style: "bold", color: deep }]], left + Math.min(5, (wide - letter) / 2), y + 2, 10);
      const name = [s.name, p.first ? "" : "(goes on)"].filter(Boolean).join(" "), size = Math.min(10, (10 * (wide - letter - 14)) / Math.max(1, measure(name, "normal", 10)));
      if (name && size >= 7) write([[{ words: name, style: "normal", color: deep }]], left + letter + 10, y + 2 + (10 - size) * 0.8, size);
    });
    y += BAR;
    row.told.forEach((boxes, i) => {
      let at = y + 3;
      for (const b of boxes) {
        const height = b.lines.length * NOTES * LEAD + 5;
        shapes.push({ kind: "box", x: MARGIN + row.lefts[i] + 1, y: at, width: row.wides[i] - 3, height, color: b.color, round: 2 });
        write(b.lines, MARGIN + row.lefts[i] + 5, at + 2, NOTES);
        at += height + 3;
      }
    });
    y += row.band;
    const Z = (step: number): number => y + MELODY / 2 - (step - middle) * gap;
    for (const s of [23, 25, 27, 29, 31]) shapes.push({ kind: "line", points: [[MARGIN, Z(s)], [MARGIN + row.wide, Z(s)]], color: "#c3cad0", width: 0.5 });
    for (const n of song.notes.filter((n) => n.at >= row.from - 0.01 && n.at < row.to - 0.01)) shapes.push({ kind: "box", x: X(n.at), y: Z(n.step) - gap, width: Math.max(0.8, (Math.min(n.at + n.length, row.to) - n.at) * beat - (beat > 6 ? 1 : 0.3)), height: gap * 2, color: INK, round: Math.min(1.2, beat / 4) });
    y += MELODY;
    for (const w of row.words) write(w.lines, MARGIN + w.x + 1, y, WORDS);
    top += row.height + plot + GAP;
  }

  // ---- What the colors mean, and where the map is from
  const foot = H - MARGIN;
  let at = MARGIN;
  if (plan.notes.length) for (const [kind, words] of [["story", "Note about the story"], ["singing", "Note about the singing"]] as const) {
    shapes.push({ kind: "box", x: at, y: foot - 8, width: 11, height: 8, color: CARDS[kind], round: 1.5 });
    write([[{ words, style: "normal", color: MUTED }]], at + 15, foot - 9, 8);
    at += 15 + measure(words, "normal", 8) + 16;
  }
  const from = "Song map made with Quartet Theory";
  if (sheet.chords) {
    const short = "How dissonant the chords sound to listeners (Bowling, Purves and Gill, 2018)", long = `${short}, dashed where a note may be misread`;
    const words = sheet.chords.some((c) => c.doubtful) && at + 40 + measure(long, "normal", 8) + measure(from, "normal", 8) < W - MARGIN ? long : short;
    shapes.push({ kind: "line", points: [[at, foot - 4], [at + 14, foot - 4]], color: CHORDS, width: 1.4 });
    write([[{ words, style: "normal", color: MUTED }]], at + 18, foot - 9, 8);
  }
  write([[{ words: from, style: "normal", color: MUTED }]], W - MARGIN - measure(from, "normal", 8), foot - 9, 8);
  return shapes;
}

/** One line for the whole song if its words can be read then, or else more lines. Only a map with more text than any of that holds gets smaller. */
export function layoutMap(sheet: MapSheet, paper: { width: number; height: number }, measure: Measure): MapPage {
  const smallest = Math.min(WORDS, NOTES), most = smallest / READABLE;
  const attempt = (lines: number, scale: number, strict: boolean): MapPage | null => {
    const shapes = arrange(sheet, paper.width * scale, paper.height * scale, lines, measure, strict);
    return shapes && { shapes: shapes.map((s) => shrink(s, 1 / scale)), lines, smallest: smallest / scale };
  };
  for (let lines = 1; lines <= 4; lines++) for (const scale of [1, 1.07, 1.14, 1.21, most]) { const page = attempt(lines, scale, true); if (page) return page; }
  for (const scale of [1.38, 1.5, 1.65]) for (const lines of [2, 3, 4, 1]) { const page = attempt(lines, scale, true); if (page) return page; }
  for (let scale = most; ; scale *= 1.06) for (const lines of [2, 3, 1]) { const page = attempt(lines, scale, false); if (page) return page; }
}
function shrink(s: Shape, by: number): Shape {
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === "number" ? v * by : k === "points" ? (v as [number, number][]).map(([x, y]) => [x * by, y * by]) : v])) as unknown as Shape;
}

/** Asks for the size of the page, and starts with the one that was chosen last on this computer. */
export function askPaper(root: HTMLElement): Promise<Paper | null> {
  return new Promise((resolve) => {
    let last: string | null = null;
    try { last = localStorage.getItem("barbershop.mapPaper"); } catch { /* The usual one. */ }
    const sizes = Object.entries(PAPERS) as [Paper, (typeof PAPERS)[Paper]][], first = sizes.some(([id]) => id === last) ? last : "letter";
    const dialog = h("dialog", { class: "ask", "aria-labelledby": "paper-title" }, h("h2", { id: "paper-title" }, "Which page size?"),
      h("form", { method: "dialog" }, h("p", { class: "hint" }, "The whole song map goes on one landscape page, with every note and everything you wrote about the sections."),
        ...sizes.map(([id, { name, about }]) => h("label", { class: "tick" }, h("input", { type: "radio", name: "paper", value: id, id: `paper-${id}`, checked: id === first }), h("span", {}, h("strong", {}, name), h("small", {}, about)))),
        h("div", { class: "row end" }, h("button", { class: "plain" }, "Cancel"), h("button", { class: "strong", value: "save", autofocus: true }, "Export PDF"))));
    dialog.addEventListener("close", () => {
      const paper = dialog.querySelector<HTMLInputElement>("input:checked")!.value as Paper;
      dialog.remove();
      if (dialog.returnValue !== "save") return resolve(null);
      try { localStorage.setItem("barbershop.mapPaper", paper); } catch { /* It lasts for this time only. */ }
      resolve(paper);
    });
    root.append(dialog);
    dialog.showModal();
  });
}

export async function mapPdf(sheet: MapSheet, paper: Paper): Promise<Uint8Array<ArrayBuffer>> {
  const [{ jsPDF }, { addFonts }] = await Promise.all([import("jspdf"), import("./pdf.ts")]), { width, height } = PAPERS[paper];
  const pdf = new jsPDF({ unit: "pt", format: [width, height], orientation: "landscape", compress: true });
  await addFonts(pdf);
  pdf.setProperties({ title: `${sheet.title}, song map` });
  const pen = document.createElement("canvas").getContext("2d")!;
  const css = (style: Style, size: number): string => `${style === "bold" ? 700 : 400} ${size}px "Barbershop Sans", "Segoe UI", system-ui, sans-serif`;
  /** The font holds the letters that songs need. Anything else that someone writes, such as an emoji, is drawn by the computer's own fonts. */
  const known = (words: string): boolean => { const font = pdf.getFont().metadata as { characterToGlyph(code: number): number }; return [...words].every((c) => c === " " || font.characterToGlyph(c.codePointAt(0)!) > 0); };
  const letters = new Intl.Segmenter();
  /** Cuts words where the font for them changes. */
  const pieces = (words: string): { words: string; ours: boolean }[] => {
    if (known(words)) return [{ words, ours: true }];
    const out: { words: string; ours: boolean }[] = [];
    for (const { segment } of letters.segment(words)) { const ours = known(segment), last = out.at(-1); if (last?.ours === ours) last.words += segment; else out.push({ words: segment, ours }); }
    return out;
  };
  const widths = new Map<string, number>();
  const measure: Measure = (words, style, size) => {
    const key = `${style} ${words}`;
    if (!widths.has(key)) {
      pdf.setFont("Barbershop Sans", style).setFontSize(100);
      pen.font = css(style, 100);
      widths.set(key, pieces(words).reduce((sum, p) => sum + (p.ours ? pdf.getTextWidth(p.words) : pen.measureText(p.words).width), 0) / 100);
    }
    return widths.get(key)! * size;
  };
  /** Draws what the font does not have as a small picture. */
  const picture = (words: string, x: number, y: number, s: { style: Style; size: number; color: string }): void => {
    const canvas = document.createElement("canvas"), fine = 5, c = canvas.getContext("2d")!;
    canvas.width = Math.ceil((measure(words, s.style, s.size) + 1) * fine);
    canvas.height = Math.ceil(s.size * 1.5 * fine);
    c.scale(fine, fine);
    c.font = css(s.style, s.size);
    c.fillStyle = s.color;
    c.fillText(words, 0, s.size * 1.1);
    pdf.addImage(canvas.toDataURL("image/png"), "PNG", x, y - s.size * 1.1, canvas.width / fine, canvas.height / fine, undefined, "FAST");
  };
  for (const s of layoutMap(sheet, PAPERS[paper], measure).shapes) {
    if (s.kind === "text") {
      let x = s.x;
      for (const p of (pdf.setFont("Barbershop Sans", s.style), pieces(s.words))) {
        const wide = measure(p.words, s.style, s.size);
        if (p.ours) pdf.setFont("Barbershop Sans", s.style).setFontSize(s.size).setTextColor(s.color).text(p.words, x, s.y); else picture(p.words, x, s.y, s);
        x += wide;
      }
    } else if (s.kind === "box") {
      pdf.setFillColor(s.color);
      if (s.round) pdf.roundedRect(s.x, s.y, s.width, s.height, Math.min(s.round, s.width / 2), Math.min(s.round, s.height / 2), "F"); else pdf.rect(s.x, s.y, s.width, s.height, "F");
    } else if (s.kind === "dot") {
      pdf.setFillColor(s.color).setDrawColor("#ffffff").setLineWidth(s.r * 0.35);
      pdf.circle(s.x, s.y, s.r, "FD");
    } else if (s.kind === "area") {
      pdf.setFillColor(s.color);
      pdf.path(s.points.map((p, i) => ({ op: i ? "l" : "m", c: p })));
      pdf.fill();
    } else {
      pdf.setDrawColor(s.color).setLineWidth(s.width).setLineCap("round").setLineJoin("round");
      pdf.setLineDashPattern(s.kind === "line" && s.dash ? [2, 3] : [], 0);
      const p = s.points.length > 1 ? s.points : [s.points[0], [s.points[0][0] + 0.1, s.points[0][1]] as [number, number]];
      pdf.path(p.map((e, i) => {
        if (!i || s.kind === "line") return { op: i ? "l" : "m", c: e };
        const [a, b, d] = [p[i - 2] ?? p[i - 1], p[i - 1], p[i + 1] ?? e];
        return { op: "c", c: [b[0] + (e[0] - a[0]) / 6, b[1] + (e[1] - a[1]) / 6, e[0] - (d[0] - b[0]) / 6, e[1] - (d[1] - b[1]) / 6, ...e] };
      }));
      pdf.stroke();
    }
  }
  return new Uint8Array(pdf.output("arraybuffer"));
}
