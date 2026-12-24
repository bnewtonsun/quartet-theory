/** How one singer's notes in one measure are written for Claude, and read back: "q Bb4 Keep- | h. r". */
import { type Note, QUARTER } from "./score.ts";

/** One note or rest that is printed, with its place worked out from the ones before it. */
export interface Printed { start: number; length: number; pitch: string | null; word: string; tied: boolean }

const LETTERS: Record<string, number> = { w: 4, h: 2, q: 1, e: 1 / 2, s: 1 / 4, t: 1 / 8 };
const LENGTHS = new Map<string, number>();
for (const [letter, quarters] of Object.entries(LETTERS)) {
  for (const [mark, times] of [["", 1], [".", 1.5], ["..", 1.75], ["3", 2 / 3]] as const) LENGTHS.set(letter + mark, Math.round(quarters * times * QUARTER));
}
const NAMES = new Map([...LENGTHS].reverse().map(([name, ticks]) => [ticks, name]));

/** Written as one note or rest, or as several when no single one is this long. */
function lengthNames(ticks: number): string[] {
  const out: string[] = [];
  while (ticks > 0) {
    const fits = [...NAMES.keys()].filter((t) => t <= ticks);
    if (!fits.length) return [...out, "?"];
    const longest = NAMES.has(ticks) ? ticks : Math.max(...fits);
    out.push(NAMES.get(longest)!);
    ticks -= longest;
  }
  return out;
}

const shift = (pitch: string, octaves: number): string => pitch.slice(0, -1) + (Number(pitch.at(-1)) + octaves);

/** `octaves` is how much higher the notes are printed than they sound. Null when two notes are printed together or overlap. */
export function writeLine(notes: Note[], full: number | null, octaves: number, tied: (n: Note) => boolean): string | null {
  const out: string[] = [];
  let t = 0;
  const rest = (until: number): void => { if (until > t) out.push(...lengthNames(until - t).map((l) => `${l} r`)); };
  for (const n of notes) {
    if (n.start < t) return null;
    rest(n.start);
    const length = lengthNames(n.length);
    out.push([length.length === 1 ? length[0] : "?", shift(n.pitch!, octaves) + (tied(n) ? "~" : ""), n.word.replace(/\s+/g, "_").replace(/^[^/]+/, (first) => first + (n.goesOn ? "-" : ""))].filter(Boolean).join(" "));
    t = n.start + n.length;
  }
  rest(full ?? t);
  return out.join(" | ") || "empty";
}

/** Null when it is not in the agreed form. */
export function readLine(line: string, octaves: number): Printed[] | null {
  const out: Printed[] = [];
  let t = 0;
  for (const piece of line.split("|")) {
    const m = /^([whqest](?:\.\.?|3)?)\s+(r|[A-G](?:##?|bb?)?\d)(~?)(?:\s+(.*))?$/.exec(piece.trim());
    if (!m) return null;
    const length = LENGTHS.get(m[1])!;
    const pitch = m[2] === "r" ? null : shift(m[2], -octaves);
    if (pitch && !/^[A-G](##?|bb?)?\d$/.test(pitch)) return null;
    out.push({ start: t, length, pitch, tied: Boolean(m[3]), word: pitch ? (m[4] ?? "").trim().replace(/_/g, " ").split("/").map((w) => w.trim().replace(/(?<=.)[-–—]+$/, "")).join("/").replace(/\/+$/, "") : "" });
    t += length;
  }
  return out;
}

export const lengthOf = (line: Printed[]): number => line.reduce((sum, p) => sum + p.length, 0);

const plain = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Differences in punctuation and capitals are not worth a correction. */
const sameSyllable = (a: string, b: string): boolean => a === b || plain(a) === plain(b) && plain(a) !== "";

/** The verses in which the syllables differ, with both. Words that serve for every verse can be written once. */
export function otherVerses(now: string, page: string): { verse: number; before: string; after: string }[] {
  const a = now.split("/"), b = page.split("/");
  if (b.length === 1 && a.every((w) => sameSyllable(w, b[0]))) return [];
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ verse: i + 1, before: a[i] ?? "", after: b[i] ?? "" })).filter((v) => !sameSyllable(v.before, v.after));
}
export const sameWord = (a: string, b: string): boolean => !otherVerses(a, b).length;
