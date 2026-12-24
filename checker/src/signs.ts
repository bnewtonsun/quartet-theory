/** The signs for the order of singing and the printed marks of a measure, as Claude reads and writes them.
 *  contract/README.md, "Order, tempo and loudness", has the rules, and contract/performance.json the marks that the app knows. */
import RULES from "../../contract/performance.json" with { type: "json" };

/** A printed mark. The place is in quarter notes from the start of the measure. */
export interface Mark { at: number; text: string }
export interface Signs { signs: string[]; marks: Mark[] }

const ORDER = ["repeat-start", "ending", "repeat-end", "segno", "coda", "to-coda", "fine", "da-capo", "dal-segno"];
const SHAPE = /^(repeat-start|ending(-[1-9])+|repeat-end(-[2-9])?|segno|coda|to-coda|fine|da-capo|dal-segno)$/;
const rank = (sign: string): number => ORDER.findIndex((name) => new RegExp(`^${name}(-\\d+)*$`).test(sign));
export const signsText = (signs: string[]): string => [...signs].sort((a, b) => rank(a) - rank(b)).join(" ");

const WORDS = [...RULES.pace, ...RULES.feel, ...RULES.loudness].map((r) => new RegExp(r.pattern, "i"));
/** The two ends of a hairpin, by the name that MusicXML gives them. */
export const WEDGES: Record<string, string> = { crescendo: "crescendo hairpin", diminuendo: "diminuendo hairpin", stop: "hairpin ends" };
export const LOUDNESS_SIGNS = [...new Set([...Object.keys(RULES.levels), ...Object.keys(RULES.stress).filter((s) => !s.includes("accent"))])];
export const isMark = (text: string): boolean => WORDS.some((w) => w.test(text)) || text.split(" ").some((w) => LOUDNESS_SIGNS.includes(w));

/** Such as "segno to-coda; rit. @3". Places are quarter notes, counted from 1. */
export const writeSigns = ({ signs, marks }: Signs): string => [signsText(signs) || "none", ...marks.filter((m) => isMark(m.text)).map((m) => `${m.text} @${Number((m.at + 1).toFixed(2))}`)].join("; ");

/** Null when it is not in the agreed form. `length` is that of the measure, in quarter notes. */
export function readSigns(line: string, length: number): Signs | null {
  const [first = "", ...rest] = line.split(";").map((x) => x.trim()), signs = first === "none" ? [] : first.split(/\s+/).filter(Boolean), marks: Mark[] = [];
  if (signs.some((s) => !SHAPE.test(s)) || new Set(signs).size < signs.length) return null;
  for (const piece of rest.filter(Boolean)) {
    const m = /^(.+?)\s*@(\d+(?:\.\d+)?)$/.exec(piece), at = Number(m?.[2]) - 1;
    if (!m || !isMark(m[1]) || at < 0 || at >= length) return null;
    marks.push({ at: Math.round(at * 2) / 2, text: m[1] });
  }
  return { signs: signsText(signs).split(" ").filter(Boolean), marks };
}

const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9=]/g, "");
/** Marks that differ. A place that is only a little off is not worth a correction. */
export function otherMarks(now: Mark[], page: Mark[]): { gone: Mark[]; more: Mark[] } {
  const left = now.filter((m) => isMark(m.text)), more: Mark[] = [];
  for (const m of page) {
    const same = left.findIndex((x) => plain(x.text) === plain(m.text) && Math.abs(x.at - m.at) <= 1);
    if (same >= 0) left.splice(same, 1); else more.push(m);
  }
  return { gone: left, more };
}
