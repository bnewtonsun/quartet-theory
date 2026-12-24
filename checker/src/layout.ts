/** Finds where each measure is on the page, from the places of its notes, and cuts the page into pictures for Claude. */
import type { Box, Reading } from "./contract.ts";
import type { Score } from "./score.ts";

/** Where the notes of a measure are, as fractions of the page. */
export interface Place { measure: string; left: number; right: number }

/** Some neighboring measures of one line of music, and the part of the page that shows them. */
export interface Region { page: number; area: Box; places: Place[] }

interface Found extends Place { page: number; top: number; bottom: number }

/** A line of music wider than this is shown in two pictures, so that the notes are large enough. */
const WIDEST = 0.6;

const middle = (values: number[]): number => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The measures of each printed line of music, in order. Measures without any place on the page are left out. */
function lines(score: Score, reading: Reading): Found[][] {
  const boxes = new Map<string, { page: number; box: Box }[]>();
  for (const [id, n] of score.notes) {
    const { page, box } = reading.notes[id] ?? {};
    if (page && box) boxes.set(n.measure, [...(boxes.get(n.measure) ?? []), { page, box }]);
  }
  const out: Found[][] = [];
  for (const { id } of score.measures) {
    const all = boxes.get(id);
    if (!all) continue;
    const mine = all.filter((b) => b.page === all[0].page).map((b) => b.box);
    const found: Found = {
      measure: id, page: all[0].page, left: Math.min(...mine.map((b) => b[0])), right: Math.max(...mine.map((b) => b[0] + b[2])),
      top: Math.min(...mine.map((b) => b[1])), bottom: Math.max(...mine.map((b) => b[1] + b[3])),
    };
    const before = out.at(-1)?.at(-1);
    if (!before || before.page !== found.page || found.left <= before.left) out.push([]);
    out.at(-1)!.push(found);
  }
  return out;
}

/** `wanted` holds the measures to look at. Neighbors that are wanted too share a picture. */
export function regions(score: Score, reading: Reading, wanted: Set<string>): Region[] {
  const heights = Object.values(reading.notes).flatMap((n) => (n.box ? [n.box[3]] : [])), head = heights.length ? middle(heights) : 0.006;
  const systems = lines(score, reading), out: Region[] = [];
  systems.forEach((line, s) => {
    const page = line[0].page, top = Math.min(...line.map((m) => m.top)), bottom = Math.max(...line.map((m) => m.bottom));
    const above = systems[s - 1]?.[0].page === page ? Math.max(...systems[s - 1].map((m) => m.bottom)) : -1;
    const below = systems[s + 1]?.[0].page === page ? Math.min(...systems[s + 1].map((m) => m.top)) : 2;
    // Room for high and low notes, stems and words, without the next line of music.
    const from = Math.max(0, top - 9 * head, (top + above) / 2 - head), to = Math.min(1, bottom + 9 * head, (bottom + below) / 2 + head);
    let group: number[] = [];
    const cut = (): void => {
      if (!group.length) return;
      const first = group[0], last = group.at(-1)!;
      const left = first ? Math.max(line[first - 1].right - 0.01, line[first].left - 0.06) : Math.max(0, line[0].left - 0.16);
      const right = Math.min(1, last + 1 < line.length ? line[last + 1].left + 0.012 : line[last].right + 0.07);
      out.push({ page, area: [left, from, right - left, to - from], places: group.map((i) => ({ measure: line[i].measure, left: line[i].left, right: line[i].right })) });
      group = [];
    };
    const span = (a: number, b: number): number => line[b].right - line[a].left;
    const half = span(0, line.length - 1) > WIDEST ? line[0].left + span(0, line.length - 1) / 2 : 2;
    line.forEach((m, i) => {
      if (!wanted.has(m.measure)) return cut();
      if (group.length && (line[group[0]].left + line[group[0]].right) / 2 < half && (m.left + m.right) / 2 >= half) cut();
      group.push(i);
    });
    cut();
  });
  return out;
}
