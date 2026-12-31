/** What an assistant such as Claude can read and change in the open song when a person asks it to. contract/assistant-tools.json
 *  describes the tools. The edits count as the person's own, and nothing is recorded unless all of a request fits. */
import { type Analysis, type Box, type Chord, type Edit, type PageText, type Reading, sha256, type VoiceName } from "./contract.ts";
import { keepStart } from "./details.ts";
import { type Applied, applyEdits, ELSEWHERE, isApplied, nameOf } from "./edits.ts";
import { printedTempo } from "./performance.ts";
import { parsePitch, pitchName, quarters } from "./pitch.ts";
import { GAP } from "./relay.ts";
import { addNote, CHORD_DOUBT, chordSpan, decide, decideMark, decideSigns, describe, inQuarters, type Item, lengthOf, lineIn, misfit, nextId, orderInWords, type Task } from "./review.ts";
import { carryDoubts, carryNames, fifthsOf, isPitch, type NewNote, retitle, rewrite, RewriteProblem, type Step } from "./rewrite.ts";
import { type Note, readScore, type Score } from "./score.ts";
import { isKnown, namedSpeed, signsText } from "./signs.ts";

/** The open song as it is now. */
export interface OpenSong {
  /** Set when the person has transposed the song in the app. */
  transposed?: { how: string; from: string };
  /** Stays the same while the song is open, whatever is changed in it. */
  code: string;
  title: string;
  xml: string;
  voices: VoiceName[];
  edits: Edit[];
  reading: Reading | null;
  score: Score;
  analysis: Analysis;
  items: Item[];
  tasks: Task[];
  credits: PageText[];
  hasPages: boolean;
  /** What the song was made from, when it is a rewritten version. */
  version: Version | null;
  /** The chosen chord and note. */
  selected: { chord: Chord; noteId: string | null } | null;
}
/** Kept in a rewritten version as assistant/version.json. */
export interface Version {
  name: string;
  madeFrom: { title: string; scoreSha256: string; /** Doubtful places that nobody had settled. */ doubtful: number; /** The lowest and highest note of each singer. */ ranges: Record<string, [string, string]> };
  changes: Asked[];
  /** What was asked for before a rewriting. The rewritten music holds it already, so its corrections no longer tell. */
  carried?: Asked[];
}
/** Something that the person asked for, and what was done. */
export interface Asked { reason: string; steps: string[] }
/** One thing that a barbershop arranger would look at twice. The analyzer finds them. */
export interface Finding { measureId: string; offset: string; kind: string; message: string }
/** Something the assistant can put right, or should tell the person. */
export class AssistantProblem extends Error {}

export type Arguments = Record<string, unknown>;
const NEAR = 1e-6, SIGN = /^(repeat-start|repeat-end(-[2-9])?|ending(-[1-9])+|segno|coda|to-coda|fine|da-capo|dal-segno)$/;

// ---- What is asked for

function word(a: Arguments, name: string): string | undefined {
  const v = a[name];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" && typeof v !== "number") throw new AssistantProblem(`"${name}" has to be text.`);
  return String(v).trim();
}
function need(a: Arguments, name: string): string {
  const v = word(a, name);
  if (!v) throw new AssistantProblem(`"${name}" is missing.`);
  return v;
}

/** A place or a length in quarter notes as a fraction, from "3/2", "1.5" or "0.667". */
function fraction(text: string, what: string): string {
  const [, a, b] = /^(\d+)\/(\d+)$/.exec(text) ?? [], value = a ? Number(a) / Number(b) : /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(value) || value > 64) throw new AssistantProblem(`"${text}" is not a ${what}. Use quarter notes, such as 1, 1.5 or 4/3.`);
  for (const d of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48]) if (Math.abs(value * d - Math.round(value * d)) < 0.005 * d) return d === 1 ? String(Math.round(value)) : `${Math.round(value * d)}/${d}`;
  throw new AssistantProblem(`"${text}" is not a ${what} that can be written in notes.`);
}
const lengthIn = (a: Arguments): string => {
  const length = fraction(need(a, "length"), "length");
  if (!quarters(length)) throw new AssistantProblem("A note can't have the length 0. Use remove to take it out.");
  return length;
};
/** A beat counts from 1, and an offset from 0. */
function offsetOf(text: string | undefined): string {
  if (!text) return "0";
  const [top, bottom = 1] = fraction(text, "beat").split("/").map(Number);
  if (top < bottom) throw new AssistantProblem("Beats count from 1.");
  return bottom === 1 ? String(top - 1) : `${top - bottom}/${bottom}`;
}

function measureIn(score: Score, number: string): number {
  const all = score.measures.flatMap((m, i) => (m.number === number ? [i] : []));
  if (all.length === 1) return all[0];
  const byId = score.measures.findIndex((m) => m.id === number);
  if (byId >= 0) return byId;
  if (all.length) throw new AssistantProblem(`${all.length} measures have the number ${number}. Name one by its id instead: ${all.map((i) => score.measures[i].id).join(", ")}.`);
  throw new AssistantProblem(`The song has no measure ${number}. It goes from ${score.measures[0]?.number} to ${score.measures.at(-1)?.number}.`);
}

/** The measures from `from` to `to`, at most `most` of them. */
export function rangeIn(score: Score, a: Arguments, most: number): number[] {
  const first = measureIn(score, need(a, "from")), to = word(a, "to"), last = to ? measureIn(score, to) : first;
  if (last < first) throw new AssistantProblem("The last measure comes before the first.");
  if (last - first >= most) throw new AssistantProblem(`That is ${last - first + 1} measures. Ask for at most ${most} at a time.`);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

function singerIn(voices: VoiceName[], a: Arguments, name: string): string {
  const said = need(a, name).toLowerCase(), found = voices.find((v) => v.id.toLowerCase() === said || v.name.toLowerCase() === said || said.length >= 3 && v.name.toLowerCase().startsWith(said));
  if (!found) throw new AssistantProblem(`This song has no singer "${said}". It has ${voices.map((v) => v.name).join(", ")}.`);
  return found.id;
}

function noteIn(score: Score, a: Arguments): Note {
  const id = need(a, "note"), n = score.notes.find((x) => x.id === id);
  if (!n || id.startsWith(GAP)) throw new AssistantProblem(`There is no note ${id}. Read the measure again for its ids.`);
  return n;
}

// ---- Reading

const beatOf = (score: Score, ticks: number): string => { const q = ticks / score.ticksPerQuarter + 1; return Number.isInteger(q * 4) ? String(q) : inQuarters(score, ticks + score.ticksPerQuarter); };
const nameIn = (voices: VoiceName[], id: string): string => voices.find((v) => v.id === id)?.name ?? id;
const chordsIn = (s: OpenSong, measure: number): Chord[] => s.analysis.chords.filter((c) => c.measureId === s.score.measures[measure].id);
const beatOfChord = (s: OpenSong, c: Chord): string => beatOf(s.score, Math.round(quarters(c.offset) * s.score.ticksPerQuarter));
/** A quoted word can't end its own quotation marks. */
const quoted = (text: string): string => JSON.stringify(text);

export function aboutSong(s: OpenSong): string {
  const { score, analysis } = s, credit = s.credits.filter((c) => c.role !== "title").map((c) => `${c.role}: ${quoted(c.text)}`);
  const keys = analysis.keys.map((k) => `${k.tonic} ${k.mode} from measure ${score.measures.find((m) => m.id === k.measureId)?.number ?? "?"}`);
  const by = s.selected, notes = s.tasks.filter((t) => !t.items[0].proposals).length, asked = s.tasks.length - notes;
  return [`Title: ${quoted(s.title)}`, `Song code: ${s.code}`, credit.length && `Printed around the music: ${credit.join("; ")}`,
    `Singers: ${s.voices.map((v) => v.name).join(", ")}`, `Measures: ${score.measures[0]?.number} to ${score.measures.at(-1)?.number}`, `Order of singing: measures ${orderInWords(score)}`,
    `Keys: ${keys.join(", ") || "none found"}`,
    s.transposed && `The person transposed this song ${s.transposed.how} in the app. All notes and chords here are in the new key. The original page stays in ${s.transposed.from}, so the same notes have other names there.`,
    by ? `Selected in the app: measure ${score.measures.find((m) => m.id === by.chord.measureId)?.number}, beat ${beatOfChord(s, by.chord)}, chord ${by.chord.name}${by.noteId ? `, note ${by.noteId}` : ""}` : "Selected in the app: nothing",
    `Doubtful places that wait for an answer: ${notes}${asked ? `, and ${asked} suggested by an earlier check` : ""}`,
    s.version && `This is a rewritten version, "${s.version.name}", made from ${quoted(s.version.madeFrom.title)}. ${s.version.changes.map((c) => c.reason).join(" ")}${s.version.madeFrom.doubtful ? ` ${s.version.madeFrom.doubtful} doubtful places of the original were open when it was made.` : ""}`,
    s.version ? "A rewritten version has no original page." : s.hasPages ? "The original page can be looked at with show_page." : "The original page is not in this project, so notes can't be compared with it.",
    `Changes by Claude that can be undone: ${changesBy(s.edits).filter((c) => c.standing).length}${s.version ? ", and the last rewriting if it was made since the song was opened" : ""}`].filter(Boolean).join("\n");
}

export function readMeasures(s: OpenSong, measures: number[]): string {
  const { score } = s, doubtful = new Set(s.items.filter((i) => !i.settled).flatMap((i) => i.noteIds));
  return measures.map((i) => {
    const m = score.measures[i], beats = m.expected / score.ticksPerQuarter, twice = score.measures.filter((x) => x.number === m.number).length > 1;
    const head = `Measure ${m.number}${twice ? ` (id ${m.id})` : ""}, ${beats} quarter ${beats === 1 ? "note" : "notes"}${m.pickup ? ", not a full measure" : ""}`;
    const marks = [...new Set(m.marks.map((x) => `${quoted(x.text)} on beat ${beatOf(score, Math.round(x.at * score.ticksPerQuarter))}`))];
    const chords = chordsIn(s, i).map((c) => `beat ${beatOfChord(s, c)} ${c.name}${c.confidence < CHORD_DOUBT ? " (unsure)" : ""}`);
    const lines = score.voices.map((v) => {
      const all = score.notes.filter((n) => n.measure === i && n.voice === v.id).map((n) => {
        const gap = n.id.startsWith(GAP), words = n.lyrics.flatMap((l, k) => (l ? [n.lyrics.length > 1 ? `verse ${k + 1} ${quoted(l.text)}` : quoted(l.text)] : []));
        return [gap ? "" : `[${n.id}]`, `beat ${beatOf(score, n.start - m.start)}`, n.pitch ? pitchName(n.pitch) : "rest", `length ${lengthOf(score, n)}`, ...words, n.tieStart ? "tied to the next note" : "", n.tieStop ? "tied from the note before" : "", doubtful.has(n.id) ? "DOUBTFUL" : ""].filter(Boolean).join(" ");
      });
      return `  ${v.name}: ${all.join(" | ") || "nothing"}`;
    });
    return [head, m.signs.length && `  Signs: ${signsText(m.signs)}`, marks.length && `  Marks: ${marks.join(", ")}`, `  Chords: ${chords.join(", ") || "none"}`, ...lines].filter(Boolean).join("\n");
  }).join("\n");
}

function chordAt(s: OpenSong, measure: number, offset: string): number {
  const at = quarters(offset), m = s.score.measures[measure];
  if (at * s.score.ticksPerQuarter >= m.length - NEAR) throw new AssistantProblem(`Measure ${m.number} has no beat ${at + 1}.`);
  const i = s.analysis.chords.findLastIndex((c) => c.measureId === m.id && quarters(c.offset) <= at + NEAR);
  if (i < 0) throw new AssistantProblem(`No chord sounds there in measure ${m.number}.`);
  return i;
}

export function explainChord(s: OpenSong, a: Arguments): string {
  const measure = measureIn(s.score, need(a, "measure")), c = s.analysis.chords[chordAt(s, measure, offsetOf(word(a, "beat")))];
  return [`Measure ${s.score.measures[measure].number}, beat ${beatOfChord(s, c)}: ${c.name}, ${c.fromCorrection ? "named by the person" : `${Math.round(c.confidence * 100)}% sure`}`,
    c.function && `Role in the key: ${c.function}`, c.explanation, ...c.members.map((m) => `${nameIn(s.voices, m.voice)}: ${m.spelled}${m.spelled === m.printed ? "" : ` (printed ${m.printed})`}, ${m.degree === "non-chord" ? "outside the chord" : m.degree} [${m.noteId}]`),
    c.missing.length && `Not sung: ${c.missing.join(", ")}`, c.balance && `Balance: ${c.balance}`, c.balanceFrom && `Balance: set by the person${c.balanceFrom === "kind" ? " for every chord of this kind" : ""}`, ...c.alternatives.map((x) => `Could also be ${x.name} (${Math.round(x.confidence * 100)}%): ${x.reason}`)].filter(Boolean).join("\n");
}

export function listDoubts(s: OpenSong): string {
  const most = 80, where = (i: Item): string => `Measure ${i.measure === null ? "unknown" : s.score.measures[i.measure].number}`;
  const lines = s.tasks.flatMap((t) => t.items).map((i) => {
    const notes = i.noteIds.map((id) => s.score.notes.find((n) => n.id === id)).filter((n) => n !== undefined), who = [...new Set(notes.map((n) => nameIn(s.voices, n.voice)))].join(", ");
    const other = i.candidates.filter((c) => c.from !== "now").map((c) => `${c.field} ${c.value} (${c.from === "reader" ? "the reader's other guess" : "would make a common chord"})`);
    const asked = i.proposals?.flatMap((p) => p.edits).map((e) => describe(e, s.score, (v) => nameIn(s.voices, v))) ?? [];
    return [`${where(i)}${who ? `, ${who}` : ""}: ${notes.map((n) => `[${n.id}] ${n.pitch ? pitchName(n.pitch) : "rest"}`).join(" ")}`, ...i.reasons.map((r) => r.replace(/\.$/, "")), other.length && `Could be: ${other.join(", ")}`, asked.length && `Suggested: ${asked.join("; ")}`].filter(Boolean).join(". ") + ".";
  });
  const notices = s.items.filter((i) => i.kind === "notice" && !i.settled).map((i) => `${where(i)}: ${i.reasons.join(" ")}`);
  if (!lines.length && !notices.length) return s.reading ? "Every doubtful place is settled. That does not prove that every note is right." : "There is no list of doubtful notes for this file, because it was not read from a page here.";
  return [`${lines.length} doubtful${lines.length > most ? `, the first ${most} are` : ""}:`, ...lines.slice(0, most), ...(notices.length ? ["Good to know:", ...notices] : [])].join("\n");
}

/** The parts of the printed pages that show these measures: one for each line of music, in order. */
export function placesOf(s: OpenSong, measures: number[]): { page: number; boxes: Box[]; measures: string[] }[] {
  const out: { page: number; boxes: Box[]; measures: string[]; left: number }[] = [];
  for (const i of measures) {
    const found = s.score.notes.filter((n) => n.measure === i).map((n) => s.reading?.notes[n.id]).filter((n) => n?.box && n.page), page = found[0]?.page;
    if (!page) continue;
    const boxes = found.filter((n) => n!.page === page).map((n) => n!.box!), left = Math.min(...boxes.map((b) => b[0])), last = out.at(-1);
    // The next line of music begins further left again.
    if (last && last.page === page && left > last.left) { last.boxes.push(...boxes); last.measures.push(s.score.measures[i].number); last.left = left; } else out.push({ page, boxes, measures: [s.score.measures[i].number], left });
  }
  return out;
}

// ---- Changing

export interface Change { name: string; edits: Edit[]; standing: boolean }
/** What an assistant changed because the person asked for it, the oldest first. */
export const changesBy = (edits: Edit[]): Change[] =>
  [...Map.groupBy(edits.filter((e) => e.by?.through !== undefined), nameOf)].map(([name, all]) => ({ name, edits: all, standing: all.every(isApplied) }));

/** How the music and words differ from the original because the person asked for it. Other corrections put right what was misread,
 * and names of chords and keys and the melody line are not in the original at all, so none of them count. */
export function askedFor({ edits, score, voices, version }: Pick<OpenSong, "edits" | "score" | "voices" | "version">): Asked[] {
  const music = (e: Edit): boolean => !ELSEWHERE.has(e.field ?? "") && (e.op === "delete" || e.op === "insert" || e.op === "set" && (e.before ?? "") !== (e.after ?? ""));
  const small = changesBy(edits).filter((c) => c.standing && c.edits.some(music)).map((c) => ({ reason: c.edits[0].reason ?? "", steps: inWords(score, voices, c.edits.filter(music)) }));
  return [...version?.carried ?? [], ...version?.changes ?? [], ...small];
}

export function listChanges(s: OpenSong): string {
  const all = changesBy(s.edits);
  const steps = s.version?.changes.map((c, i) => `v${i + 1}, a rewriting: ${c.reason} ${c.steps.join("; ")}`) ?? [];
  if (!all.length && !steps.length) return "Claude has not changed this song.";
  return [...steps, ...all.map((c) => `${c.name}${c.standing ? "" : " (undone)"}: ${c.edits[0].reason ?? ""} ${inWords(s.score, s.voices, c.edits).join("; ")}`)].join("\n");
}

/** Edits in words, each with its measure. Notes that change singer are counted together, and their words are not told one by one. */
export function inWords(score: Score, voices: VoiceName[], edits: Edit[]): string[] {
  const moved = edits.filter((e) => e.field === "voice"), ids = new Set(moved.map((e) => e.noteId)), numberOf = (e: Edit): string => score.measures[score.notes.find((n) => n.id === e.noteId)?.measure ?? -1]?.number ?? "?";
  const swaps = [...Map.groupBy(moved, (e) => `measure ${numberOf(e)}, ${nameIn(voices, e.before ?? "")} to ${nameIn(voices, e.after ?? "")}`)].map(([what, all]) => `${what}: ${all.length} ${all.length === 1 ? "note" : "notes"}`);
  return [...swaps, ...edits.filter((e) => e.field !== "voice" && !(e.field === "lyric" && ids.has(e.noteId))).map((e) => {
    const n = score.notes.find((x) => x.id === e.noteId), m = n ? score.measures[n.measure] : score.measures.find((x) => x.id === e.at?.measureId), what = describe(e, score, (v) => nameIn(voices, v));
    return m && e.field !== "signs" && e.field !== "mark" ? `measure ${m.number}, ${what}` : what;
  })];
}

interface Draft { edits: Edit[]; score: Score }
const scoreWith = (s: OpenSong, edits: Edit[]): { score: Score; skipped: Applied["skipped"] } => { const { xml, skipped } = applyEdits(s.xml, edits, s.voices); return { score: readScore(xml, s.voices), skipped }; };

/** Two singers exchange what they sing between two places in a measure. The words stay with the singer, because both often have them. */
function swap({ edits, score }: Draft, voices: VoiceName[], a: Arguments): { edits: Edit[]; ties: string[] } {
  const measure = measureIn(score, need(a, "measure")), m = score.measures[measure], one = singerIn(voices, a, "singer"), two = singerIn(voices, a, "with");
  if (one === two) throw new AssistantProblem("A swap needs two different singers.");
  const until = word(a, "to_beat"), from = m.start + quarters(offsetOf(word(a, "from_beat"))) * score.ticksPerQuarter, to = until ? m.start + quarters(offsetOf(until)) * score.ticksPerQuarter : m.start + Math.max(m.length, m.expected);
  const lines = [one, two].map((v) => lineIn(score, measure, v)), [mine, theirs] = lines.map((l) => l.filter((n) => n.start >= from - NEAR && n.start < to - NEAR));
  if (!mine.length && !theirs.length) throw new AssistantProblem(`Neither singer has a note there in measure ${m.number}.`);
  for (const n of lines.flat()) if (n.start < from - NEAR && n.start + n.length > from + NEAR || n.start < to - NEAR && n.start + n.length > to + NEAR) {
    throw new AssistantProblem(`The ${nameIn(voices, n.voice).toLowerCase()} note [${n.id}] in measure ${m.number} is held across the edge of that place. Choose beats where both singers begin a note.`);
  }
  const out = [...edits], ties: string[] = [], by = { kind: "person" as const };
  for (const [notes, other] of [[mine, two], [theirs, one]] as const) for (const n of notes) out.push({ id: nextId(out), op: "set", noteId: n.id, field: "voice", before: n.voice, after: other, by });
  for (const n of mine) {
    const o = theirs.find((x) => x.start === n.start);
    if (!o) continue;
    for (let verse = 1; verse <= Math.max(n.lyrics.length, o.lyrics.length); verse++) {
      const [x, y] = [n, o].map((k) => k.lyrics[verse - 1]?.text ?? "");
      if (x !== y) for (const [note, before, after] of [[n, x, y], [o, y, x]] as const) out.push({ id: nextId(out), op: "set", noteId: note.id, field: "lyric", ...(verse > 1 ? { verse } : {}), before, after, by });
    }
  }
  // A changed singer loses the ties. Those between two notes that moved together still hold.
  for (const notes of [mine, theirs]) notes.forEach((n, i) => { if (n.tieStart && notes[i + 1]?.tieStop && notes[i + 1].start === n.start + n.length) ties.push(n.id); });
  return { edits: out, ties };
}

function follow(d: Draft, s: OpenSong, a: Arguments, known: (chord: string) => boolean): { edits: Edit[]; ties?: string[] } {
  const { score, edits } = d, by = { kind: "person" as const };
  const pitch = (): string => { const p = need(a, "pitch"); try { return pitchName(parsePitch(p)); } catch { throw new AssistantProblem(`"${p}" is not a pitch. Write it like Bb3 or F#4.`); } };
  const syllable = (): string => { const w = word(a, "word") ?? ""; if (w.length > 60) throw new AssistantProblem("A word belongs to one note, so it can't be that long."); return w; };
  const place = (): { measure: number; offset: string } => {
    const measure = measureIn(score, need(a, "measure")), offset = offsetOf(word(a, "beat")), m = score.measures[measure];
    if (quarters(offset) * score.ticksPerQuarter >= Math.max(m.length, m.pickup ? 0 : m.expected) - NEAR) throw new AssistantProblem(`Measure ${m.number} has no beat ${word(a, "beat")}.`);
    return { measure, offset };
  };
  switch (a.do) {
    case "pitch": return { edits: decide(score, edits, noteIn(score, a).id, { field: "pitch", value: pitch() }) };
    case "length": return { edits: decide(score, edits, noteIn(score, a).id, { field: "duration", value: lengthIn(a) }) };
    case "word": {
      const n = noteIn(score, a), verse = a.verse === undefined ? 1 : Number(a.verse);
      if (!n.pitch) throw new AssistantProblem(`[${n.id}] is a rest, so it can't have a word.`);
      if (!Number.isInteger(verse) || verse < 1 || verse > 9) throw new AssistantProblem("Verses count from 1 to 9.");
      if (word(a, "word") === undefined) throw new AssistantProblem(`"word" is missing. An empty one removes the word.`);
      return { edits: decide(score, edits, n.id, { field: "lyric", value: syllable(), verse }) };
    }
    case "remove": {
      const n = noteIn(score, a);
      if (!n.pitch) throw new AssistantProblem(`[${n.id}] is a rest already.`);
      return { edits: decide(score, edits, n.id, "delete") };
    }
    case "add": {
      const { measure, offset } = place();
      return { edits: addNote(score, edits, { measure, at: offset, length: lengthIn(a), voice: singerIn(s.voices, a, "singer"), pitch: parsePitch(pitch()), word: syllable() }).edits };
    }
    case "tie": {
      const n = noteIn(score, a);
      if (typeof a.tied !== "boolean") throw new AssistantProblem(`"tied" has to be true or false.`);
      return { edits: n.tieStart === a.tied ? edits : [...edits, { id: nextId(edits), op: "set", noteId: n.id, field: "tie", before: n.tieStart ? "start" : "", after: a.tied ? "start" : "", by }] };
    }
    case "swap": return swap(d, s.voices, a);
    case "signs": {
      const { measure } = place(), now = (word(a, "now") ?? "").split(/\s+/).filter(Boolean), wrong = now.find((x) => !SIGN.test(x));
      if (wrong) throw new AssistantProblem(`The app does not know the sign "${wrong}". It knows repeat-start, repeat-end, ending-1, ending-2, segno, coda, to-coda, fine, da-capo and dal-segno.`);
      return signsText(now) === signsText(score.measures[measure].signs) ? { edits } : { edits: decideSigns(score, edits, measure, now) };
    }
    case "mark": {
      const { measure, offset } = place(), was = word(a, "was") ?? "", now = word(a, "now") ?? "", m = score.measures[measure];
      if (!was && !now) throw new AssistantProblem(`A mark needs "now", "was" or both.`);
      if (was && !m.marks.some((x) => x.text === was && Math.abs(x.at - quarters(offset)) < NEAR)) throw new AssistantProblem(`There is no "${was}" at that place in measure ${m.number}.`);
      if (now && !isKnown(now)) throw new AssistantProblem(`The app does not know what "${now}" does. It knows marks such as rit., a tempo, mf, cresc. and "= 92" for a speed.`);
      if (!was && m.marks.some((x) => x.text === now && Math.abs(x.at - quarters(offset)) < NEAR)) return { edits };
      const kept = now && namedSpeed(now, m.cut) !== undefined ? keepStart(score, edits, measure, Math.round(printedTempo(score))) : edits;
      return { edits: decideMark(score, kept, measure, quarters(offset), was, now) };
    }
    case "chord": {
      const { measure, offset } = place(), name = need(a, "name"), i = chordAt(s, measure, offset), c = s.analysis.chords[i];
      if (!known(name)) throw new AssistantProblem(`The app does not know a chord called "${name}". Write it like D7, Bbmaj7 or F#m7b5.`);
      if (c.name === name) return { edits };
      const { first, duration } = chordSpan(score, s.analysis, i);
      return { edits: [...edits, { id: nextId(edits), op: "set", field: "chord-name", at: { measureId: first.measureId, offset: first.offset }, duration, before: c.name, after: name, by }] };
    }
    case "key": {
      const { measure, offset } = place(), name = need(a, "name");
      if (!/^[A-G](#{1,2}|b{1,2})? (major|minor)$/.test(name)) throw new AssistantProblem(`"${name}" is not a key. Write it like Bb major or G minor.`);
      const before = s.analysis.keys.findLast((k) => { const at = score.measures.findIndex((m) => m.id === k.measureId); return at < measure || at === measure && quarters(k.offset) <= quarters(offset) + NEAR; });
      return { edits: [...edits, { id: nextId(edits), op: "set", field: "key", at: { measureId: score.measures[measure].id, offset }, before: before ? `${before.tonic} ${before.mode}` : "", after: name, by }] };
    }
    default: throw new AssistantProblem(`The app does not know the change "${String(a.do)}". The Claude plugin may be from another version: save it again in the app, under Connect Claude in the menu.`);
  }
}

/** How much of a measure a singer's notes and rests fill, in ticks. Notes that begin together count once. */
const filled = (score: Score, measure: number, voice: string): number =>
  [...new Map(score.notes.filter((n) => n.measure === measure && n.voice === voice).map((n) => [n.start, n.length])).values()].reduce((sum, l) => sum + l, 0);

/** Why the score can't stay like this, or an empty string. */
function wrong(s: OpenSong, edits: Edit[], fresh: Edit[]): { why: string; score: Score } {
  const known = new Set(scoreWith(s, s.edits).skipped.map((x) => x.edit.id)), { score, skipped } = scoreWith(s, edits), one = skipped.find((x) => !known.has(x.edit.id));
  if (one) return { score, why: fresh.includes(one.edit) ? `${inWords(score, s.voices, [one.edit])[0]}: ${one.why}` : `An earlier correction would no longer fit (${inWords(score, s.voices, [one.edit])[0]}).` };
  for (const [i, m] of score.measures.entries()) for (const v of score.voices) {
    const now = filled(score, i, v.id), beats = (ticks: number): string => String(Number((ticks / score.ticksPerQuarter).toFixed(3))), was = filled(s.score, i, v.id) / s.score.ticksPerQuarter;
    if (now && now !== m.expected && !m.pickup && was === m.expected / score.ticksPerQuarter) {
      return { score, why: `The ${v.name.toLowerCase()} would have ${beats(now)} instead of ${beats(m.expected)} quarter notes in measure ${m.number}. Change the lengths that keep the measure full in the same call.` };
    }
  }
  const why = misfit(s.score, score, fresh.length ? [{ name: "", edits: fresh }] : []);
  return { score, why };
}

function sameSong(s: OpenSong, a: Arguments): void {
  if (need(a, "song") !== s.code) throw new AssistantProblem("Another song is open now. Call get_song, and ask the person if they meant this one.");
}

/** Works out all edits of a request. Throws an AssistantProblem, and nothing is changed, when any of them does not fit. */
export function planChanges(s: OpenSong, a: Arguments, through: string, known: (chord: string) => boolean): { edits: Edit[]; name: string; fresh: Edit[]; score: Score } {
  sameSong(s, a);
  const reason = need(a, "reason").slice(0, 300), list = a.changes;
  if (!Array.isArray(list) || !list.length || list.length > 100 || list.some((x) => typeof x !== "object" || x === null)) throw new AssistantProblem(`"changes" has to be a list of 1 to 100 changes.`);
  const asked = list as Arguments[], names = asked.filter((x) => x.do === "chord" || x.do === "key");
  if (names.length && names.length < asked.length) throw new AssistantProblem("Nothing was changed. Name chords and keys in a call of their own, after the notes are changed, because the app then hears the chords again.");
  // Ties come last, since they hold only between notes that are right. The swap finds out by itself which ones it has to renew.
  const order = [...asked.filter((x) => x.do !== "tie"), ...asked.filter((x) => x.do === "tie")];
  let d: Draft = { edits: s.edits, score: s.score }, changed = 0;
  const again: string[] = [], renew = (): void => { if (d.edits.length !== changed) { d = { ...d, score: scoreWith(s, d.edits).score }; changed = d.edits.length; } };
  changed = d.edits.length;
  const alone = new Set(["pitch", "word"]), touched = new Set<string>();
  for (const x of order) {
    // Working out the score takes time, so it waits until a change can depend on the ones before it.
    if (!alone.has(String(x.do)) || touched.has(String(x.note)) || touched.has("*")) { renew(); touched.clear(); }
    const at = d.edits.length;
    try {
      const { edits, ties = [] } = follow(d, s, x, known);
      again.push(...ties);
      d = { ...d, edits };
    } catch (e) { throw e instanceof AssistantProblem ? new AssistantProblem(`Nothing was changed. Change ${asked.indexOf(x) + 1} (${String(x.do)}) does not fit: ${e.message}`) : e; }
    for (const e of d.edits.slice(at)) touched.add(alone.has(String(x.do)) ? e.noteId! : "*");
  }
  if (again.length) { renew(); for (const id of again) if (!d.score.notes.find((n) => n.id === id)?.tieStart) d.edits = [...d.edits, { id: nextId(d.edits), op: "set", noteId: id, field: "tie", before: "", after: "start", by: { kind: "person" } }]; }
  const found = d.edits.slice(s.edits.length).filter((e) => e.op !== "confirm");
  if (!found.length) throw new AssistantProblem("Nothing was changed, because the song is like that already.");
  const name = `g-${found[0].id}`, fresh = found.map((e): Edit => ({ ...e, group: name, by: { kind: "person", through }, reason })), edits = [...s.edits, ...fresh], { why, score } = wrong(s, edits, fresh);
  if (why) throw new AssistantProblem(`Nothing was changed. ${why}`);
  return { edits, name, fresh, score };
}

/** The edits with one change taken back. */
export function planUndo(s: OpenSong, a: Arguments): { edits: Edit[]; change: Change } {
  sameSong(s, a);
  const name = need(a, "change"), change = changesBy(s.edits).find((c) => c.name === name);
  if (!change) throw new AssistantProblem(`There is no change ${name} by Claude. list_changes has them all.`);
  if (!change.standing) throw new AssistantProblem(`The change ${name} is undone already.`);
  return { edits: takeBack(s, change), change };
}

export function takeBack(s: OpenSong, change: Change): Edit[] {
  const last = s.edits.indexOf(change.edits.at(-1)!), place = (e: Edit): string => (e.noteId ? `${e.noteId}/${e.field}/${e.verse ?? 1}` : `${e.at?.measureId}/${quarters(e.at?.offset ?? "0")}/${e.field}`);
  const mine = new Set(change.edits.map(place)), added = new Set(change.edits.filter((e) => e.op === "insert").map((e) => e.noteId));
  const later = s.edits.slice(last + 1).find((e) => isApplied(e) && e.op !== "reject" && e.op !== "confirm" && (mine.has(place(e)) || added.has(e.noteId) || e.op === "delete" && change.edits.some((x) => x.noteId === e.noteId)));
  if (later) throw new AssistantProblem(`A later correction builds on this one (${inWords(s.score, s.voices, [later])[0]}). Undo that first.`);
  const edits = s.edits.map((e) => (change.edits.includes(e) ? { ...e, status: "undone" as const } : e)), { why } = wrong(s, edits, []);
  if (why) throw new AssistantProblem(`This can't be undone by itself. ${why}`);
  return edits;
}

/** What to tell the assistant after a change: every edit in words, and the measures as they are now. */
export function afterwards(s: OpenSong, edits: Edit[]): string {
  const measures = [...new Set(edits.flatMap((e) => { const n = s.score.notes.find((x) => x.id === e.noteId); return n ? [n.measure] : [s.score.measures.findIndex((m) => m.id === e.at?.measureId)]; }))].filter((i) => i >= 0).sort((x, y) => x - y);
  return [...inWords(s.score, s.voices, edits).map((w) => `- ${w}`), measures.length > 8 ? "The first 8 measures as they are now:" : "As it is now:", readMeasures(s, measures.slice(0, 8))].join("\n");
}

// ---- Notes that are right as they are

/** Records that the assistant compared doubtful notes with the printed page and found them right. It is the assistant's own word, so a person can still overrule it. */
export function planConfirm(s: OpenSong, a: Arguments, name: string, seen: (measure: number) => boolean): Edit[] {
  sameSong(s, a);
  const reason = need(a, "reason").slice(0, 300), ids = a.notes, fresh: Edit[] = [];
  if (!Array.isArray(ids) || !ids.length || ids.length > 200) throw new AssistantProblem(`"notes" has to be a list of 1 to 200 note ids.`);
  if (!s.hasPages) throw new AssistantProblem("Nothing was recorded. This song has no original page to compare with, so only the person can settle its doubts.");
  for (const id of ids) {
    const n = noteIn(s.score, { note: id }), m = s.score.measures[n.measure], full = filled(s.score, n.measure, n.voice);
    if (!seen(n.measure)) throw new AssistantProblem(`Nothing was recorded. Look at measure ${m.number} with show_page first, and compare the notes with it.`);
    if (!m.pickup && full !== m.expected) throw new AssistantProblem(`Nothing was recorded. The ${nameIn(s.voices, n.voice).toLowerCase()} part of measure ${m.number} doesn't add up to a full measure, so something in it is wrong. Correct it with change_song.`);
    if (!s.tasks.some((t) => t.items.some((i) => i.noteIds.includes(n.id)))) throw new AssistantProblem(`Nothing was recorded. [${n.id}] is not doubtful.`);
    for (const [field, value] of [["pitch", n.pitch ? pitchName(n.pitch) : ""], ["duration", lengthOf(s.score, n)]] as const) {
      if (value) fresh.push({ id: nextId([...s.edits, ...fresh]), op: "confirm", noteId: n.id, field, before: value, after: value, by: { kind: "ai", name }, status: "applied", confidence: 0.9, reason });
    }
  }
  return [...s.edits, ...fresh];
}

// ---- Bigger changes, in a version of its own

function stepIn(s: OpenSong, a: Arguments): Step {
  const { score, voices } = s, idOf = (i: number): string => score.measures[i].id, range = (): string[] => rangeIn(score, a, 1000).map(idOf);
  const singers = (): string[] => {
    const all = a.singers;
    if (all === undefined) return voices.map((v) => v.id);
    if (!Array.isArray(all) || !all.length) throw new AssistantProblem(`"singers" has to be a list of singers.`);
    return [...new Set(all.map((x) => singerIn(voices, { singer: x }, "singer")))];
  };
  switch (a.do) {
    case "change_key": {
      const key = need(a, "key"), direction = word(a, "direction");
      if (fifthsOf(key) === null) throw new AssistantProblem(`"${key}" is not a key that can be written. Write it like Bb major or G minor.`);
      if (direction && direction !== "up" && direction !== "down") throw new AssistantProblem(`"direction" is up or down.`);
      return { do: "change_key", measures: range(), key, ...(direction ? { direction: direction as "up" | "down" } : {}) };
    }
    case "octave": {
      const by = Number(a.octaves), measures = range(), until = word(a, "to_beat");
      if (![-2, -1, 1, 2].includes(by)) throw new AssistantProblem(`"octaves" is 1 or 2 for higher, and -1 or -2 for lower.`);
      return { do: "octave", measures, voices: singers(), by, from: quarters(offsetOf(word(a, "from_beat"))), to: until ? quarters(offsetOf(until)) : Infinity };
    }
    case "write": {
      const list = a.notes;
      if (!Array.isArray(list) || !list.length || list.length > 64 || list.some((x) => typeof x !== "object" || x === null)) throw new AssistantProblem(`"notes" has to be a list of 1 to 64 notes and rests.`);
      return { do: "write", measure: idOf(measureIn(score, need(a, "measure"))), voice: singerIn(voices, a, "singer"), notes: (list as Arguments[]).map((n): NewNote => {
        const pitch = need(n, "pitch"), rest = pitch.toLowerCase() === "rest", syllable = word(n, "word");
        if (!rest && !isPitch(pitch)) throw new AssistantProblem(`"${pitch}" is not a pitch. Write it like Bb3 or F#4, or rest.`);
        if (syllable && syllable.length > 60) throw new AssistantProblem("A word belongs to one note, so it can't be that long.");
        return { pitch: rest ? null : pitch, length: lengthIn(n), ...(syllable !== undefined ? { word: syllable } : {}), ...(n.tied === true ? { tied: true } : {}), ...(typeof n.hold === "boolean" ? { fermata: n.hold } : {}) };
      }) };
    }
    case "insert": {
      const place = need(a, "after"), first = place === "0" || place === "start", copied = word(a, "copy_from"), count = a.count === undefined ? 1 : Number(a.count);
      if (!Number.isInteger(count) || count < 1 || count > 32) throw new AssistantProblem(`"count" goes from 1 to 32.`);
      return { do: "insert", after: first && !score.measures.some((m) => m.number === place) ? null : idOf(measureIn(score, place)), count, copy: copied ? rangeIn(score, { from: copied, to: a.copy_to }, 64).map(idOf) : [] };
    }
    case "remove": return { do: "remove", measures: range() };
    default: throw new AssistantProblem(`The app does not know the step "${String(a.do)}". It knows change_key, octave, write, insert and remove.`);
  }
}

export interface NewVersion { xml: string; reading: Reading | null; edits: Edit[]; version: Version; title: string; score: Score; touched: Set<string>; said: string[]; reason: string }

/** Works out a new version of the song. Throws an AssistantProblem when any step does not fit. */
export async function planRewrite(s: OpenSong, a: Arguments, ranges: Version["madeFrom"]["ranges"]): Promise<NewVersion> {
  sameSong(s, a);
  const reason = need(a, "reason").slice(0, 300), list = a.steps, name = s.version?.name ?? need(a, "version").replace(/[\\/:*?"<>|\s]+/g, " ").trim().slice(0, 40);
  if (!name) throw new AssistantProblem(`"version" has to be a short name, such as "lower tag".`);
  if (!Array.isArray(list) || !list.length || list.length > 200 || list.some((x) => typeof x !== "object" || x === null)) throw new AssistantProblem(`"steps" has to be a list of 1 to 200 steps.`);
  const start = applyEdits(s.xml, s.edits, s.voices), at = (i: number, why: string): AssistantProblem => new AssistantProblem(`Nothing was changed. Step ${i + 1} (${String((list[i] as Arguments).do)}) does not fit: ${why}`);
  const steps = (list as Arguments[]).map((x, i) => { try { return stepIn(s, x); } catch (e) { throw e instanceof AssistantProblem ? at(i, e.message) : e; } });
  let made;
  try { made = rewrite(start.xml, s.voices, steps); } catch (e) { throw e instanceof RewriteProblem ? at(e.step, e.message) : e; }
  const title = s.version ? s.title : `${s.title} (${name})`, open = new Set(s.tasks.flatMap((t) => t.items).flatMap((i) => i.noteIds)), settled = new Set(s.items.filter((i) => i.settled).flatMap((i) => i.noteIds).filter((id) => !open.has(id)));
  const xml = s.version ? made.xml : retitle(made.xml, title), hash = await sha256(xml);
  const madeFrom = s.version?.madeFrom ?? { title: s.title, scoreSha256: await sha256(start.xml), doubtful: s.tasks.length, ranges };
  const carried = [...s.version?.carried ?? [], ...askedFor({ ...s, version: null }), ...(s.transposed ? [{ reason: `Transposed ${s.transposed.how} from ${s.transposed.from}.`, steps: [] }] : [])];
  return { xml, title, score: made.score, touched: made.touched, said: made.said, reason, edits: carryNames(s.edits, s.score, made.score, made.touched), reading: s.reading && carryDoubts(s.reading, s.score, made.score, settled, title, hash),
    version: { name, madeFrom, changes: [...s.version?.changes ?? [], { reason, steps: made.said }], ...(carried.length ? { carried } : {}) } };
}

/** What `findings` say about some measures, or about the whole song. */
export function voicingInWords(score: Score, findings: Finding[], measures: Set<string> | null): string {
  const mine = findings.filter((f) => !measures || measures.has(f.measureId)), most = 60, numberOf = (id: string): string => score.measures.find((m) => m.id === id)?.number ?? "?";
  const where = measures ? "in these measures" : "in the song";
  if (!mine.length) return `Ranges, crossed parts, doublings and complete chords: nothing to mention ${where}.`;
  return [`${mine.length} ${mine.length === 1 ? "thing" : "things"} to look at ${where}. Some can be on purpose:`, ...mine.slice(0, most).map((f) => `- Measure ${numberOf(f.measureId)}, beat ${Number((quarters(f.offset) + 1).toFixed(3))}: ${f.message}`), ...(mine.length > most ? [`and ${mine.length - most} more`] : [])].join("\n");
}
