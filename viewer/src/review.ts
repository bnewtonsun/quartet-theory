/** Lists the notes worth checking against the page, and turns a person's answers into corrections. */
import type { Analysis, Chord, Edit, Reading } from "./contract.ts";
import { decisions, isApplied, isPerson, nameOf, openProposals, type Proposal } from "./edits.ts";
import { lengthName, type Pitch, pitchName, pretty, quarters } from "./pitch.ts";
import { type Note, type Score, tiedWith } from "./score.ts";
import { playOrder, signsText } from "./signs.ts";

/** Below this the reader itself calls a note doubtful. */
export const DOUBT = 0.85;
export const CHORD_DOUBT = 0.8;

export interface Candidate { field: "pitch" | "duration" | "voice"; value: string; from: "now" | "reader" | "harmony" }

export interface Item {
  key: string;
  kind: "note" | "length" | "notice" | "proposal";
  measure: number | null;
  noteIds: string[];
  reasons: string[];
  candidates: Candidate[];
  settled: boolean;
  /** An AI check settled it, and no person did. */
  byAi?: boolean;
  /** What an AI check suggests here. Suggestions about one singer's measure that share a reason are one question. */
  proposals?: Proposal[];
  /** Notes that the reader doubts too. Answering the suggestion settles them. */
  covers?: string[];
}

/** One question to a person: an item, or several doubted notes of one singer in a measure. */
export interface Task { key: string; items: Item[] }

/** Ticks as quarter notes, such as "3/2". */
export const inQuarters = (score: Score, ticks: number): string => {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(ticks, score.ticksPerQuarter);
  return score.ticksPerQuarter === d ? String(ticks / d) : `${ticks / d}/${score.ticksPerQuarter / d}`;
};
export const lengthOf = (score: Score, n: Note): string => inQuarters(score, n.length);

/** The moments around chord `at` that share its name, since the name is printed once for all of them. */
export function chordSpan(score: Score, analysis: Analysis, at: number): { first: Chord; duration: string } {
  const all = analysis.chords, tick = (c: Chord): number => (score.measures.find((m) => m.id === c.measureId)?.start ?? 0) + Math.round(quarters(c.offset) * score.ticksPerQuarter);
  let from = at, to = at;
  while (all[from - 1]?.name === all[at].name) from--;
  while (all[to + 1]?.name === all[at].name) to++;
  return { first: all[from], duration: inQuarters(score, tick(all[to]) + Math.round(quarters(all[to].duration) * score.ticksPerQuarter) - tick(all[from])) };
}

/** `score` is the score with every applied correction. */
export function findItems(score: Score, reading: Reading | null, analysis: Analysis, edits: Edit[]): Item[] {
  const items = new Map<string, Item>();
  const byId = new Map(score.notes.map((n) => [n.id, n]));
  const byPerson = (id: string): boolean => decisions(edits, id).some((e) => e.field !== "lyric");
  const byAi = (id: string): boolean => !byPerson(id) && edits.some((e) => e.noteId === id && e.field !== "lyric" && isApplied(e) && !isPerson(e));
  const settled = (id: string): boolean => byPerson(id) || byAi(id);
  const measureOf = (id: string | undefined): number | null => { const i = score.measures.findIndex((m) => m.id === id); return i < 0 ? null : i; };

  const forNote = (id: string, reason: string, more: Candidate[] = []): void => {
    const n = byId.get(id);
    if (!n) return;
    let item = items.get(id);
    if (!item) {
      const now: Candidate[] = n.pitch ? [{ field: "pitch", value: pitchName(n.pitch), from: "now" }] : [];
      item = { key: id, kind: "note", measure: n.measure, noteIds: [id], reasons: [], candidates: now, settled: settled(id), byAi: byAi(id) };
      items.set(id, item);
      for (const a of reading?.notes[id]?.alternatives ?? []) {
        if (a.pitch) more = [...more, { field: "pitch", value: a.pitch, from: "reader" }];
        if (a.duration) more = [...more, { field: "duration", value: a.duration, from: "reader" }];
        if (a.voice && a.voice !== n.voice) more = [...more, { field: "voice", value: a.voice, from: "reader" }];
      }
    }
    if (!item.reasons.includes(reason)) item.reasons.push(reason);
    for (const c of more) {
      const same = c.field === "duration" ? Math.abs(quarters(c.value) - quarters(lengthOf(score, n))) < 1e-6 : false;
      if (!same && !item.candidates.some((x) => x.field === c.field && x.value === c.value)) item.candidates.push(c);
    }
  };

  for (const issue of reading?.issues ?? []) {
    const measure = measureOf(issue.measureId) ?? byId.get(issue.noteIds[0])?.measure ?? null;
    if (issue.kind === "measure-length" && issue.noteIds.length && measure !== null) {
      const voice = byId.get(issue.noteIds[0])?.voice;
      const line = score.notes.filter((n) => n.measure === measure && n.voice === voice);
      const full = line.reduce((sum, n) => sum + n.length, 0) === score.measures[measure].expected;
      const sung = line.filter((n) => n.pitch).map((n) => n.id);
      const key = `${measure}/${voice}`;
      items.set(key, { key, kind: "length", measure, noteIds: sung, reasons: [issue.message], candidates: [], settled: full || sung.length > 0 && sung.every(settled) });
    } else if (issue.noteIds.length) for (const id of issue.noteIds) forNote(id, issue.message);
    else items.set(`notice/${items.size}`, { key: `notice/${items.size}`, kind: "notice", measure, noteIds: [], reasons: [issue.message], candidates: [], settled: edits.some((e) => (e.op === "insert" || e.field === "signs") && isApplied(e) && isPerson(e) && e.at?.measureId === issue.measureId) });
  }
  // The reader says where a line does not fill its measure. A correction can cause that too.
  for (const [index, m] of score.measures.entries()) if (!m.pickup) for (const { id: voice, name } of score.voices) {
    const line = score.notes.filter((n) => n.measure === index && n.voice === voice), key = `${index}/${voice}`;
    const total = [...new Map(line.map((n) => [n.start, n.length])).values()].reduce((sum, l) => sum + l, 0);
    if (!total || total === m.expected || items.has(key) || !line.some((n) => edits.some((e) => isApplied(e) && e.noteId === n.id && (e.op === "insert" || e.field === "duration" || e.field === "voice")))) continue;
    const sung = line.filter((n) => n.pitch).map((n) => n.id), beats = (ticks: number): string => String(Number((ticks / score.ticksPerQuarter).toFixed(2)));
    items.set(key, { key, kind: "length", measure: index, noteIds: sung, reasons: [`The ${name.toLowerCase()} line has ${beats(total)} beats instead of ${beats(m.expected)} since the corrections, counted in quarter notes.`], candidates: [], settled: sung.every(settled) });
  }
  for (const s of analysis.suspectNotes) forNote(s.noteId, s.reason, s.suggestedPitch ? [{ field: "pitch", value: s.suggestedPitch, from: "harmony" }] : []);
  const open = openProposals(edits), answers = new Set(edits.filter((e) => e.answers && isApplied(e)).map((e) => e.answers));
  const answered = [...Map.groupBy(edits.filter((e) => e.status === "proposed" && answers.has(nameOf(e))), nameOf)].map(([name, all]) => ({ name, edits: all }));
  for (const [all, done] of [[open, false], [answered, true]] as const) for (const ps of alike(all, score)) {
    const mine = ps.flatMap((p) => p.edits), noteIds = [...new Set(mine.map((e) => e.noteId!))].filter((id) => byId.has(id)), place = mine.find((e) => e.at)?.at?.measureId;
    const reasons = [...new Set(mine.map((e) => e.reason).filter((r) => r !== undefined))], covers: string[] = [];
    // A doubt about the same notes would ask the same question again.
    for (const id of new Set(mine.filter((e) => e.field !== "lyric").map((e) => e.noteId!))) {
      const doubt = items.get(id);
      if (doubt && doubt.settled === done) { items.delete(id); covers.push(id); }
    }
    const key = `proposal/${ps[0].name}`;
    items.set(key, { key, kind: "proposal", measure: byId.get(noteIds[0])?.measure ?? measureOf(place), noteIds, reasons: reasons.length ? reasons : ["The AI check suggests a change."], candidates: [], settled: done, proposals: ps, covers });
  }
  // Keep what a person settled in the list, so that it can be undone after the doubt that raised it is gone.
  for (const e of edits) if (e.noteId && !e.answers && isApplied(e) && isPerson(e) && ![...items.values()].some((i) => i.noteIds.includes(e.noteId!))) {
    forNote(e.noteId, edits.some((x) => x.op === "insert" && x.noteId === e.noteId && isApplied(x)) ? "You added this note." : "You decided this one.");
    const item = items.get(e.noteId);
    if (item) item.settled = true; // also when only the word was changed
  }
  return [...items.values()].sort((a, b) => (a.measure ?? 1e9) - (b.measure ?? 1e9));
}

/** Changes that an AI check applied on its own. */
export const aiChanges = (edits: Edit[]): Proposal[] =>
  [...Map.groupBy(edits.filter((e) => isApplied(e) && !isPerson(e) && e.op !== "confirm"), nameOf)].map(([name, all]) => ({ name, edits: all }));

/** Puts edits together that are about one singer in one measure and have the same reason, in the order of the music. */
export function alike(all: Proposal[], score: Score): Proposal[][] {
  const byId = new Map(score.notes.map((n) => [n.id, n]));
  const about = (p: Proposal): { measure: number; voice: string } => {
    const at = p.edits.find((e) => e.at)?.at?.measureId, n = byId.get(p.edits[0].noteId ?? "");
    return { measure: n?.measure ?? score.measures.findIndex((m) => m.id === at), voice: n?.voice ?? p.edits.find((e) => e.voice)?.voice ?? "" };
  };
  const groups = Map.groupBy(all, (p) => { const { measure, voice } = about(p), reason = p.edits[0].reason; return reason ? `${measure}/${voice}/${reason}` : p.name; });
  return [...groups.values()].sort((a, b) => about(a[0]).measure - about(b[0]).measure);
}

/** What waits for an answer: the suggestions of an AI check first, then what the reader or the harmony puts in doubt. */
export function tasks(items: Item[], score: Score): Task[] {
  const open = items.filter((i) => !i.settled && i.kind !== "notice"), voice = new Map(score.notes.map((n) => [n.id, n.voice]));
  // A note with a likelier pitch is a question of its own.
  const plain = (i: Item): boolean => i.kind === "note" && !i.candidates.some((c) => c.from === "harmony");
  const groups = Map.groupBy(open, (i) => (plain(i) ? `several/${i.measure}/${voice.get(i.key)}` : i.key));
  const all = [...groups].map(([key, items]): Task => ({ key: items.length > 1 ? key : items[0].key, items }));
  return [...all.filter((t) => t.items[0].proposals), ...all.filter((t) => !t.items[0].proposals)];
}

/** An edit in words. `singer` turns a voice into its name. */
export function describe(e: Edit, score: Score, singer: (voice: string) => string): string {
  const n = score.notes.find((x) => x.id === e.noteId), who = singer(e.voice ?? n?.voice ?? "");
  const beat = (offset: string): string => `beat ${Number((quarters(offset) + 1).toFixed(2))}`;
  if (e.op === "insert") return `${who}: add ${pretty(e.after ?? "")}, ${lengthName(e.duration ?? "1")}, on ${beat(e.at?.offset ?? "0")}`;
  if (e.op === "delete") return `${who}: no note here`;
  const from = e.before ?? "", to = e.after ?? "";
  if (e.field === "signs" || e.field === "mark") {
    const m = score.measures.find((x) => x.id === e.at?.measureId), place = `measure ${m?.number ?? "?"}`;
    if (e.field === "signs") return `Order of singing at ${place}: ${to ? to.split(" ").map(signName).join(", ") : "no sign"}`;
    return `${place[0].toUpperCase()}${place.slice(1)}, ${beat(e.at?.offset ?? "0")}: ${!to ? `there is no “${from}”` : from ? `“${from}” is “${to}”` : `“${to}” is printed`}`;
  }
  if (e.field === "melody") return `${singer(to)}: has the melody from measure ${score.measures.find((x) => x.id === e.at?.measureId)?.number ?? "?"}, ${beat(e.at?.offset ?? "0")}`;
  if (e.field === "title" || e.field === "arranger") return `The ${e.field} is “${to}”`;
  if (e.field === "key-signature") return `the key signature has ${signatureName(Number(to))}`;
  const words: Partial<Record<NonNullable<Edit["field"]>, string>> = {
    pitch: `${from ? pretty(from) : "a rest"} becomes ${pretty(to)}`, duration: `${from ? `${lengthName(from)} becomes ` : "becomes "}${lengthName(to)}`,
    voice: `this note belongs to the ${singer(to).toLowerCase()}`, lyric: (to ? `the word is “${to}”` : "no word here") + ((e.verse ?? 1) > 1 ? ` in verse ${e.verse}` : ""), tie: to ? "tied to the next note" : "not tied to the next note",
    "chord-name": `the chord is ${pretty(to)}`, key: `the key is ${pretty(to)}`,
  };
  return [who, words[e.field ?? "pitch"]].filter(Boolean).join(": ");
}

/** "1 flat", "3 sharps" or "no sharps or flats". */
export const signatureName = (fifths: number): string => (fifths ? `${Math.abs(fifths)} ${fifths > 0 ? "sharp" : "flat"}${Math.abs(fifths) > 1 ? "s" : ""}` : "no sharps or flats");

/** A sign for the order of singing in words. */
export function signName(sign: string): string {
  const [, kind, numbers] = /^(ending|repeat-end)-([\d-]+)$/.exec(sign) ?? [];
  if (kind === "ending") return `ending ${numbers.split("-").join(" and ")}`;
  if (kind) return `repeat ends here, sung ${numbers} times`;
  return ({ "repeat-start": "repeat begins here", "repeat-end": "repeat ends here", segno: "the sign (segno) stands here", coda: "the coda begins here", "to-coda": "from here to the coda", fine: "Fine", "da-capo": "D.C., back to the beginning", "dal-segno": "D.S., back to the sign" } as Record<string, string>)[sign] ?? sign;
}

/** The order of the measures as a person would say it, such as "1 to 56, 5 to 28, 57 to 69". */
export function orderInWords(score: Score, signs = score.measures.map((m) => m.signs)): string {
  const runs: number[][] = [];
  for (const i of playOrder(signs)) if (runs.at(-1)?.at(-1) === i - 1) runs.at(-1)!.push(i); else runs.push([i]);
  const name = (i: number): string => score.measures[i].number;
  return runs.map((r) => (r.length > 1 ? `${name(r[0])} to ${name(r.at(-1)!)}` : name(r[0]))).join(", ");
}

/** Records which signs for the order of singing a measure has. */
export function decideSigns(score: Score, edits: Edit[], measure: number, signs: string[]): Edit[] {
  const m = score.measures[measure], before = signsText(m.signs), after = signsText(signs);
  return [...edits, { id: nextId(edits), op: before === after ? "confirm" : "set", field: "signs", at: { measureId: m.id, offset: "0" }, before, after, by: { kind: "person" } }];
}

/** Records a printed mark. An empty `before` adds one, and an empty `after` removes it. */
export const decideMark = (score: Score, edits: Edit[], measure: number, at: number, before: string, after: string): Edit[] =>
  [...edits, { id: nextId(edits), op: "set", field: "mark", at: { measureId: score.measures[measure].id, offset: inQuarters(score, Math.round(at * score.ticksPerQuarter)) }, before, after, by: { kind: "person" } }];

/** A person accepts proposals: the same edits again, as the person's own. */
export function accept(edits: Edit[], ps: Proposal[]): Edit[] {
  const out = [...edits];
  for (const p of ps) {
    const first = nextId(out);
    for (const { confidence: _, reason: __, status: ___, group: ____, ...e } of p.edits) out.push({ ...e, id: nextId(out), ...(p.edits.length > 1 ? { group: `g-${first}` } : {}), by: { kind: "person" }, answers: p.name });
  }
  return out;
}

/** A person says that these notes are right as they are. */
export const confirmAll = (score: Score, edits: Edit[], noteIds: string[]): Edit[] => noteIds.reduce((all, id) => {
  const n = score.notes.find((x) => x.id === id);
  if (!n) return all;
  const pitched = n.pitch ? decide(score, all, id, { field: "pitch", value: pitchName(n.pitch) }) : all;
  return decide(score, pitched, id, { field: "duration", value: lengthOf(score, n) });
}, edits);

/** A person turns proposals down. That also settles what the reader doubted about the same notes. */
export function turnDown(score: Score, edits: Edit[], ps: Proposal[], covers: string[] = []): Edit[] {
  const out = [...edits];
  for (const p of ps) out.push({ id: nextId(out), op: "reject", answers: p.name, by: { kind: "person" } });
  return confirmAll(score, out, covers);
}

/** Opens answered proposals again. */
export function reopen(edits: Edit[], ps: Proposal[], covers: string[] = []): Edit[] {
  const names = new Set(ps.map((p) => p.name)), ids = new Set(covers);
  return edits.map((e) => (isApplied(e) && isPerson(e) && (names.has(e.answers ?? "") || e.op === "confirm" && ids.has(e.noteId ?? "")) ? { ...e, status: "undone" as const } : e));
}

/** Why the edits of an answer do not fit the score as it is now, or nothing when they do. `after` is the score with them. */
export function misfit(before: Score, after: Score, ps: Proposal[]): string {
  const values = (n: Note): Record<string, string> => ({ pitch: n.pitch ? pitchName(n.pitch) : "", voice: n.voice });
  const seen = new Set<string>();
  for (const e of ps.flatMap((p) => p.edits)) {
    const n = before.notes.find((x) => x.id === e.noteId), what = `${e.noteId}/${e.field}/${e.verse ?? 1}`;
    if (e.op !== "set" || !n || e.before === undefined || seen.has(what)) continue;
    seen.add(what);
    const same = e.field === "duration" ? !e.before || Math.abs(quarters(e.before) - quarters(lengthOf(before, n))) < 1e-6 : !(e.field! in values(n)) || values(n)[e.field!] === e.before;
    if (!same) return "This note has changed since the suggestion was made.";
  }
  for (const [i, m] of after.measures.entries()) for (const v of after.voices) {
    const ends = (s: Score): number => Math.max(0, ...lineIn(s, i, v.id).map((n) => n.start + n.length - s.measures[i].start)) / s.ticksPerQuarter;
    if (ends(after) > Math.max(m.expected / after.ticksPerQuarter, ends(before)) + 1e-6) return "The measure would become too long.";
    const line = lineIn(after, i, v.id).sort((a, b) => a.start - b.start), was = lineIn(before, i, v.id).length;
    if (line.length > was && line.some((n, k) => k > 0 && n.start < line[k - 1].start + line[k - 1].length)) return "One singer would have two notes at once.";
  }
  return "";
}

export const nextId = (edits: Edit[], offset = 0): string => {
  let n = edits.length + 1 + offset;
  while (edits.some((e) => e.id === `p${n}`)) n++;
  return `p${n}`;
};

/** Records a person's decision. Choosing the present value confirms it. A new pitch applies to every note tied to this one. */
export function decide(score: Score, edits: Edit[], noteId: string, choice: { field: "pitch" | "duration" | "lyric"; value: string; verse?: number } | "delete"): Edit[] {
  const note = score.notes.find((n) => n.id === noteId);
  if (!note) return edits;
  const by = { kind: "person" as const };
  const group = choice !== "delete" && choice.field !== "pitch" ? [note] : note.pitch ? tiedWith(score, note) : [note];
  const out = [...edits];
  for (const n of group) {
    if (choice === "delete") { out.push({ id: nextId(out), op: "delete", noteId: n.id, by }); continue; }
    const before = choice.field === "pitch" ? (n.pitch ? pitchName(n.pitch) : "") : choice.field === "lyric" ? n.lyrics[(choice.verse ?? 1) - 1]?.text ?? "" : lengthOf(score, n);
    const same = choice.field !== "duration" ? before === choice.value : Math.abs(quarters(before) - quarters(choice.value)) < 1e-6;
    out.push({ id: nextId(out), op: same ? "confirm" : "set", noteId: n.id, field: choice.field, ...((choice.verse ?? 1) > 1 ? { verse: choice.verse } : {}), before, after: same ? before : choice.value, by });
  }
  return out;
}

/** A note that the reader missed, with its word. `at` and `length` are in quarter notes. */
export interface Missing { measure: number; voice: string; at: string; length: string; pitch: Pitch; word: string }

/** Records a missed note. Also gives the id of the new note. */
export function addNote(score: Score, edits: Edit[], n: Missing): { edits: Edit[]; noteId: string } {
  const taken = new Set([...score.notes.map((x) => x.id), ...edits.map((e) => e.noteId)]);
  let i = 1;
  while (taken.has(`a${i}`)) i++;
  const noteId = `a${i}`, by = { kind: "person" as const };
  const out: Edit[] = [...edits, { id: nextId(edits), op: "insert", noteId, at: { measureId: score.measures[n.measure].id, offset: n.at }, duration: n.length, voice: n.voice, after: pitchName(n.pitch), by }];
  if (n.word) out.push({ id: nextId(out), op: "set", noteId, field: "lyric", before: "", after: n.word, by });
  return { edits: out, noteId };
}

/** The notes this singer sings in a measure. */
export const lineIn = (score: Score, measure: number, voice: string): Note[] => score.notes.filter((n) => n.measure === measure && n.voice === voice && n.pitch);

/** Gives a note to another singer. A note that the other singer has at the same time comes back in exchange. Null when their notes overlap in another way. */
export function giveTo(score: Score, edits: Edit[], noteId: string, singer: string): Edit[] | null {
  const note = score.notes.find((n) => n.id === noteId);
  if (!note || note.voice === singer) return null;
  const inTheWay = lineIn(score, note.measure, singer).filter((n) => n.start < note.start + note.length && note.start < n.start + n.length);
  if (inTheWay.length > 1 || inTheWay[0] && (inTheWay[0].start !== note.start || inTheWay[0].length !== note.length)) return null;
  const out = [...edits], group = inTheWay.length ? { group: `g-${nextId(out)}` } : {};
  for (const [n, to] of [[note, singer], ...inTheWay.map((x) => [x, note.voice])] as [Note, string][]) {
    out.push({ id: nextId(out), ...group, op: "set", noteId: n.id, field: "voice", before: n.voice, after: to, by: { kind: "person" } });
  }
  return out;
}

/** Takes back everything a person decided about these notes, together with the edits that were made as one with them. */
export function undo(score: Score, edits: Edit[], noteIds: string[]): Edit[] {
  const ids = new Set(noteIds.flatMap((id) => { const n = score.notes.find((x) => x.id === id); return n?.pitch ? tiedWith(score, n).map((x) => x.id) : [id]; }));
  edits.forEach((e, i) => {
    if (e.field !== "voice" || !ids.has(e.noteId!) || !isApplied(e)) return;
    for (const other of [edits[i - 1], edits[i + 1]]) if (other?.field === "voice" && other.before === e.after && other.after === e.before) ids.add(other.noteId!);
  });
  const mine = (e: Edit): boolean => Boolean(e.noteId && ids.has(e.noteId)) && isPerson(e) && isApplied(e);
  const groups = new Set(edits.filter((e) => e.group && mine(e)).map((e) => e.group));
  return edits.map((e) => (mine(e) || groups.has(e.group) && e.group && isApplied(e) ? { ...e, status: "undone" as const } : e));
}
