/** Turns "this is what the page says" for one singer's measure into corrections. */
import { type Edit, isApplied, isPerson } from "./contract.ts";
import { otherVerses, type Printed, sameWord } from "./line.ts";
import { type Signs, otherMarks, signsText } from "./signs.ts";
import { type Corrected, height, inQuarters, QUARTER, matter, type Note } from "./score.ts";

export interface Verdict {
  /** Two looks at the page agreed. Otherwise the change is only proposed. */
  sure: boolean;
  confidence: number;
  reason: string;
  model: string;
}

/** Pairs the notes there are with the printed ones, in order, so that as many as possible keep their ids. */
function pair(notes: Note[], printed: Printed[]): Map<Printed, Note> {
  const cost = (n: Note, p: Printed): number => (n.start !== p.start ? 0.5 : 0) + (n.length !== p.length ? 0.3 : 0) + (n.pitch !== p.pitch ? (n.pitch![0] === p.pitch![0] ? 0.2 : 0.5) : 0) + (sameWord(n.word, p.word) ? 0 : 0.2);
  const best: number[][] = Array.from({ length: notes.length + 1 }, (_, i) => Array.from({ length: printed.length + 1 }, (_, j) => (i ? 0 : j) + (j ? 0 : i)));
  for (let i = 1; i <= notes.length; i++) for (let j = 1; j <= printed.length; j++) {
    best[i][j] = Math.min(best[i - 1][j - 1] + cost(notes[i - 1], printed[j - 1]), best[i - 1][j] + 1, best[i][j - 1] + 1);
  }
  const out = new Map<Printed, Note>();
  for (let i = notes.length, j = printed.length; i && j;) {
    if (best[i][j] === best[i - 1][j - 1] + cost(notes[i - 1], printed[j - 1])) out.set(printed[--j], notes[--i]);
    else if (best[i][j] === best[i - 1][j] + 1) i--;
    else j--;
  }
  return out;
}

/** Ids that neither the score nor the corrections use yet. */
export class Names {
  private readonly taken: Set<string>;
  private readonly next: Record<string, number> = {};
  constructor(noteIds: Iterable<string>, edits: Edit[]) { this.taken = new Set([...noteIds, ...edits.flatMap((e) => [e.id, e.noteId ?? ""])]); }
  give(letter: string): string {
    for (;;) {
      const id = `${letter}${this.next[letter] = (this.next[letter] ?? 0) + 1}`;
      if (!this.taken.has(id)) { this.taken.add(id); return id; }
    }
  }
}

type Draft = Omit<Edit, "by" | "status" | "confidence" | "reason">;

/** The steps that lead from `now` to the printed line. `off` gets the paired notes that end up in the wrong place, and then the steps do not count. */
function steps(now: Corrected, measure: string, singer: string, printed: Printed[], pairs: Map<Printed, Note>, names: Names, off: Printed[]): Draft[] {
  const trial = now.copy(), out: Draft[] = [];
  const step = (e: Draft): void => { out.push(e); trial.follow({ ...e, by: { kind: "ai" } }); };
  const kept = new Set([...pairs.values()].map((n) => n.id)), id = "";
  for (const n of now.line(measure, singer)) if (!kept.has(n.id)) step({ id, op: "delete", noteId: n.id });
  for (const p of printed) {
    let noteId = pairs.get(p)?.id;
    const n = noteId ? trial.notes.get(noteId)! : trial.rest(measure, singer, p.start, p.length);
    if (n) {
      noteId = n.id;
      if (n.pitch !== p.pitch) step({ id, op: "set", noteId, field: "pitch", before: n.pitch ?? "", after: p.pitch! });
      if (n.length !== p.length) step({ id, op: "set", noteId, field: "duration", before: inQuarters(n.length), after: inQuarters(p.length) });
    } else step({ id, op: "insert", noteId: noteId = names.give("k"), at: { measureId: measure, offset: inQuarters(p.start) }, duration: inQuarters(p.length), voice: singer, after: p.pitch! });
    for (const { verse, before, after } of otherVerses(trial.notes.get(noteId)!.word, p.word)) step({ id, op: "set", noteId, field: "lyric", ...(verse > 1 ? { verse } : {}), before, after });
  }
  for (const [p, n] of pairs) if (trial.notes.get(n.id)!.start !== p.start) off.push(p);
  return out;
}

const samePlace = (a: Draft, b: Draft): boolean => a.at?.measureId === b.at?.measureId && a.at?.offset === b.at?.offset && a.voice === b.voice && a.duration === b.duration;
/** An AI has suggested this before, and it is still open, or a person turned it down or took it back. */
const isKnown = (d: Draft, earlier: Edit[]): boolean => earlier.some((e) => !isPerson(e) && !isApplied(e) && e.op === d.op && matter(e) === matter(d) && (e.after ?? "") === (d.after ?? "") && (d.op === "insert" || d.at ? samePlace(e, d) : e.noteId === d.noteId));

/** Makes one decision of these steps, and follows it if it is applied. */
function decide(now: Corrected, drafts: Draft[], verdict: Verdict, earlier: Edit[], names: Names): Edit[] {
  if (!drafts.length || drafts.every((d) => isKnown(d, earlier))) return [];
  const applied = verdict.sure && !drafts.some((d) => now.isAgainstPerson(d) || isKnown(d, earlier));
  const group = drafts.length > 1 ? { group: names.give("g") } : {};
  const out = drafts.map((d): Edit => ({
    ...d, id: names.give("c"), ...group, by: { kind: "ai", name: verdict.model }, status: applied ? "applied" : "proposed", confidence: applied ? verdict.confidence : Math.min(verdict.confidence, 0.5), reason: verdict.reason,
  }));
  if (applied) for (const e of out) now.follow(e);
  return out;
}

/**
 * The corrections that make this singer's measure match the page, except for ties. Applied ones are followed in `now` as well.
 * Nothing that a person decided is changed. Such a difference is only proposed.
 */
export function corrections(now: Corrected, measure: string, singer: string, line: Printed[], verdict: Verdict, earlier: Edit[], names: Names): Edit[] {
  const printed = line.filter((p) => p.pitch), pairs = pair(now.line(measure, singer), printed);
  const first = pairs.get(printed[0]), before = now.line(now.measures[now.measures.indexOf(measure) - 1], singer).at(-1);
  // A sharp or flat holds through a tie into the next measure without being printed again.
  if (first?.start === 0 && before && now.isTied(before) && height(before.pitch!) === height(first.pitch!) && first.pitch![0] === printed[0].pitch![0] && first.pitch!.at(-1) === printed[0].pitch!.at(-1)) printed[0].pitch = first.pitch;
  let drafts: Draft[];
  for (;;) {
    const off: Printed[] = [];
    drafts = steps(now, measure, singer, printed, pairs, names, off);
    if (!off.length) break;
    pairs.delete(off[0]); // a note that cannot be moved into place is taken out and put in again
  }
  // Notes that come, go or change length depend on each other. The pitch or the word of a note that stays put stands alone.
  const moving = new Set(drafts.filter((d) => d.op !== "set" || d.field === "pitch" && !d.before).map((d) => d.noteId));
  const isLinked = (d: Draft): boolean => d.field === "duration" || moving.has(d.noteId);
  return [...drafts.filter((d) => !isLinked(d)).map((d) => [d]), drafts.filter(isLinked)].flatMap((group) => decide(now, group, verdict, earlier, names));
}

/** The corrections that give this measure the printed ties. They come after all others, because a tie only fits between two notes that are right. */
export function ties(now: Corrected, measure: string, singer: string, line: Printed[], verdict: Verdict, earlier: Edit[], names: Names): Edit[] {
  return line.flatMap((p) => {
    const note = now.line(measure, singer).find((n) => n.start === p.start && n.length === p.length && n.pitch === p.pitch);
    if (!note || now.isTied(note) === p.tied || p.tied && !now.canTie(note)) return []; // a curve between two different notes is a slur
    return decide(now, [{ id: "", op: "set", noteId: note.id, field: "tie", before: p.tied ? "" : "start", after: p.tied ? "start" : "" }], verdict, earlier, names);
  });
}

/** The corrections that give a measure the printed signs for the order of singing and the printed marks. */
export function signCorrections(now: Corrected, measure: string, page: Signs, verdict: Verdict, earlier: Edit[], names: Names): Edit[] {
  const mine = now.signs.get(measure)!, before = signsText(mine.signs), after = signsText(page.signs), { gone, more } = otherMarks(mine.marks, page.marks), out: Draft[][] = [];
  const at = (place: number): Edit["at"] => ({ measureId: measure, offset: inQuarters(Math.round(place * QUARTER)) });
  if (before !== after) out.push([{ id: "", op: "set", field: "signs", at: at(0), before, after }]);
  for (const m of gone) out.push([{ id: "", op: "set", field: "mark", at: at(m.at), before: m.text, after: "" }]);
  for (const m of more) out.push([{ id: "", op: "set", field: "mark", at: at(m.at), before: "", after: m.text }]);
  return out.flatMap((d) => decide(now, d, verdict, earlier, names));
}
