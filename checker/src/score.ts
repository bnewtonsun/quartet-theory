/** The notes in a MusicXML score, and what they become when corrections are followed. contract/README.md has the rules. */
import { XMLParser } from "fast-xml-parser";
import { type Edit, isApplied, isPerson, type VoiceName } from "./contract.ts";
import { LOUDNESS_SIGNS, WEDGES, type Signs, signsText } from "./signs.ts";

/** Time is counted in whole ticks, fine enough for triplets of 64th notes. */
export const QUARTER = 960;

export interface Note {
  id: string;
  measure: string;
  singer: string;
  /** Ticks from the start of the measure. */
  start: number;
  length: number;
  /** Such as "Bb3", as it sounds. Null for a rest. */
  pitch: string | null;
  /** The syllable. With several verses, one for each of them, as in "An/Shep". */
  word: string;
  /** The word goes on after this syllable. */
  goesOn: boolean;
  tied: boolean;
  /** Notes printed together in one voice share a strike, and move together. */
  strike: string;
}

export interface Measure {
  id: string;
  /** The number printed on the page. */
  number: string;
  /** What the time signature asks for, in ticks. Null for a pickup. */
  full: number | null;
  meter: string;
  fifths: number;
  /** The signs for the order of singing and the printed marks, before corrections. */
  printed: Signs;
}

export interface Score {
  measures: Measure[];
  notes: Map<string, Note>;
  /** How many octaves lower than printed each singer's staff sounds, as with the small 8 under a tenor clef. */
  octaves: Record<string, number>;
}

type Node = Record<string, unknown>;
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false, parseAttributeValue: false, trimValues: false, htmlEntities: true });
const tag = (n: Node): string => Object.keys(n).find((k) => k !== ":@") ?? "";
const kids = (n: Node | undefined, name?: string): Node[] => {
  const all = n ? n[tag(n)] : [];
  return Array.isArray(all) ? (all as Node[]).filter((k) => !name || tag(k) === name) : [];
};
const attr = (n: Node, name: string): string => (n[":@"] as Record<string, string> | undefined)?.[name] ?? "";
const at = (n: Node | undefined, ...path: string[]): Node | undefined => path.reduce<Node | undefined>((x, name) => kids(x, name)[0], n);
const text = (n: Node | undefined): string => kids(n).map((k) => String(k["#text"] ?? "")).join("").trim();
const num = (n: Node | undefined): number => Number(text(n)) || 0;

/** One text for the syllables of all verses: [verse, syllable] pairs become "An/Shep". */
export function joinVerses(all: [number, string][]): string {
  const out: string[] = [];
  for (const [verse, word] of all) if (verse > 0 && verse < 10) out[verse - 1] = word.replaceAll("/", "");
  return Array.from(out, (w) => w ?? "").join("/").replace(/\/+$/, "");
}

/** What an edit decides about its note. Each verse has words of its own. */
export const matter = (e: Pick<Edit, "field" | "verse">): string => (e.field === "lyric" && (e.verse ?? 1) > 1 ? `lyric ${e.verse}` : e.field ?? "");

export const SIGNS: Record<number, string> = { [-2]: "bb", [-1]: "b", 0: "", 1: "#", 2: "##" };

const JUMPS: Record<string, string> = { segno: "segno", coda: "coda", tocoda: "to-coda", fine: "fine", dacapo: "da-capo", dalsegno: "dal-segno" };

/** Adds what a direction says to the signs or the marks of its measure. */
function direct(el: Node, place: number, to: Signs): void {
  const sound = at(el, "sound"), jumps = sound ? Object.keys(JUMPS).filter((k) => attr(sound, k)) : [], types = kids(el, "direction-type");
  if (jumps.length) { to.signs.push(...jumps.map((k) => JUMPS[k])); return; }
  if (types.some((d) => at(d, "segno"))) to.signs.push("segno");
  const words = types.flatMap((d) => kids(d, "words")).map(text).join(" ") || types.flatMap((d) => kids(at(d, "dynamics"))).map(tag).filter((t) => LOUDNESS_SIGNS.includes(t)).join(" ")
    || (types.flatMap((d) => kids(d, "wedge")).map((w) => WEDGES[attr(w, "type")]).find(Boolean) ?? "");
  if (words) to.marks.push({ at: place, text: words });
}

export function readScore(xml: string, voices: VoiceName[]): Score {
  const root = (parser.parse(xml) as Node[]).find((n) => tag(n) === "score-partwise");
  if (!root) throw new Error("This is not a MusicXML score.");
  const singers = new Map(voices.map((v) => [`${v.part}/${v.voice}`, v.id]));
  const measures: Measure[] = [], notes: Score["notes"] = new Map(), octaves: Score["octaves"] = {};
  for (const part of kids(root, "part")) {
    let divisions = 1, beats = 4, beatType = 4, fifths = 0, open = "";
    const partId = attr(part, "id");
    kids(part, "measure").forEach((m, index) => {
      const id = attr(m, "id");
      let t = 0, last = 0, closes = false;
      const mine: Signs = { signs: [], marks: [] };
      for (const el of kids(m)) {
        const kind = tag(el), ticks = Math.round((num(at(el, "duration")) * QUARTER) / divisions);
        if (kind === "attributes") {
          divisions = num(at(el, "divisions")) || divisions;
          if (at(el, "key", "fifths")) fifths = num(at(el, "key", "fifths"));
          if (at(el, "time")) [beats, beatType] = [num(at(el, "time", "beats")) || beats, num(at(el, "time", "beat-type")) || beatType];
          const lower = num(at(el, "clef", "clef-octave-change"));
          if (lower) for (const v of voices) if (v.part === partId) octaves[v.id] = -lower;
        } else if (kind === "barline") {
          const repeat = at(el, "repeat"), ending = at(el, "ending"), times = repeat && attr(repeat, "times");
          if (repeat) mine.signs.push(attr(repeat, "direction") === "forward" ? "repeat-start" : `repeat-end${times && times !== "2" ? `-${times}` : ""}`);
          if (ending && attr(ending, "type") === "start") open = `ending-${(attr(ending, "number").match(/\d+/g) ?? ["1"]).join("-")}`;
          else if (ending) closes = true;
        } else if (kind === "direction") direct(el, t / QUARTER + num(at(el, "offset")) / divisions, mine);
        else if (kind === "backup") t -= ticks;
        else if (kind === "forward") t += ticks;
        else if (kind === "note" && !at(el, "grace")) {
          const start = at(el, "chord") ? last : t, voice = text(at(el, "voice")) || "1", p = at(el, "pitch"), words = kids(el, "lyric");
          if (!at(el, "chord")) { last = t; t += ticks; }
          notes.set(attr(el, "id"), {
            id: attr(el, "id"), measure: id, singer: singers.get(`${partId}/${voice}`) ?? "", start, length: ticks,
            pitch: p ? text(at(p, "step")) + SIGNS[num(at(p, "alter"))] + text(at(p, "octave")) : null,
            word: joinVerses(words.map((w) => [Number(attr(w, "number")) || 1, text(at(w, "text"))])), goesOn: /begin|middle/.test(text(at(words[0], "syllabic"))),
            tied: kids(el, "tie").some((x) => attr(x, "type") === "start"), strike: `${partId}/${voice}/${id}/${start}`,
          });
        }
      }
      measures[index] ??= { id, number: attr(m, "number"), full: attr(m, "implicit") === "yes" ? null : (QUARTER * 4 * beats) / beatType, meter: `${beats}/${beatType}`, fifths, printed: { signs: [], marks: [] } };
      if (open) mine.signs.push(open);
      if (closes) open = "";
      const both = measures[index].printed;
      both.signs = signsText([...new Set([...both.signs, ...mine.signs])]).split(" ").filter(Boolean); // both staves have the barlines
      for (const x of mine.marks) if (!both.marks.some((o) => o.at === x.at && o.text === x.text)) both.marks.push(x);
    });
  }
  return { measures, notes, octaves };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** Ticks as quarter notes, such as "3/2". */
export const inQuarters = (ticks: number): string => {
  const d = gcd(ticks, QUARTER);
  return d === QUARTER ? String(ticks / d) : `${ticks / d}/${QUARTER / d}`;
};
export const fromQuarters = (length: string): number => {
  const [a, b = "1"] = length.split("/");
  return Math.round((Number(a) / Number(b)) * QUARTER);
};

const end = (n: Note): number => n.start + n.length;

/** How high a pitch such as "Bb3" sounds, in half steps. */
export const height = (pitch: string): number => 12 * Number(pitch.at(-1)) + "C.D.EF.G.A.B".indexOf(pitch[0]) + (pitch.split("#").length - 1) - (pitch.slice(1).split("b").length - 1);

const isAboutSigns = (e: Pick<Edit, "field">): boolean => e.field === "signs" || e.field === "mark";
const placeOf = (e: Pick<Edit, "field" | "at">): string => `${e.at?.measureId}/${fromQuarters(e.at?.offset ?? "0")}/${e.field}`;

/** The score while corrections are followed, by the same rules as contract/edits.py. */
export class Corrected {
  readonly notes: Map<string, Note>;
  readonly measures: string[];
  /** The signs and marks of each measure. */
  readonly signs: Map<string, Signs>;
  /** What a person has decided, as `note/field`. */
  private readonly decided = new Set<string>();
  /** Places where a person wants no note. */
  private readonly silences: Pick<Note, "measure" | "singer" | "start" | "length">[] = [];

  constructor(notes: Map<string, Note>, measures: string[], signs = new Map<string, Signs>()) {
    this.signs = new Map([...signs].map(([id, s]) => [id, { signs: [...s.signs], marks: s.marks.map((m) => ({ ...m })) }]));
    this.notes = new Map([...notes].map(([id, n]) => [id, { ...n }]));
    this.measures = measures;
  }

  static of(score: Score, edits: Edit[]): Corrected {
    const now = new Corrected(score.notes, score.measures.map((m) => m.id), new Map(score.measures.map((m) => [m.id, m.printed])));
    for (const e of edits) {
      if (!isApplied(e)) continue;
      if (e.op === "reject") for (const p of edits) { if (p.status === "proposed" && (p.group ?? p.id) === e.answers) now.refuse(p); }
      else now.follow(e);
    }
    return now;
  }

  /** The notes alone, to try something out. */
  copy(): Corrected { return new Corrected(this.notes, this.measures, this.signs); }

  /** What one singer sings in a measure, in order. */
  line(measure: string, singer: string): Note[] {
    return [...this.notes.values()].filter((n) => n.measure === measure && n.singer === singer && n.pitch).sort((a, b) => a.start - b.start);
  }

  /**
   * How the lengths of a singer's notes and rests fail to fill the measure, or null when they do. Something in such a line is misread.
   * `long`: the notes go on past the end. `short`: part of the measure holds neither a note nor a rest.
   */
  misfit({ id, full }: Measure, singer: string): { kind: "long" | "short"; ticks: number; full: number } | null {
    const all = [...this.notes.values()].filter((n) => n.measure === id), mine = all.filter((n) => n.singer === singer);
    if (full === null) { // a pickup is as long as the other singers agree
      const others = new Set([...new Set(all.map((n) => n.singer))].filter((s) => s !== singer).map((s) => Math.max(...all.filter((n) => n.singer === s).map(end))));
      if (others.size !== 1) return null;
      [full] = others;
    }
    const sung = Math.max(0, ...mine.filter((n) => n.pitch).map(end));
    if (sung > full) return { kind: "long", ticks: sung, full };
    let filled = 0, empty = 0;
    for (const n of mine.sort((a, b) => a.start - b.start)) { empty += Math.max(0, n.start - filled); filled = Math.max(filled, end(n)); }
    empty += Math.max(0, full - filled);
    return mine.length && empty ? { kind: "short", ticks: full - empty, full } : null;
  }

  /** The rest that fills exactly this place, if there is one. */
  rest(measure: string, singer: string, start: number, length: number): Note | undefined {
    return [...this.notes.values()].find((n) => n.measure === measure && n.singer === singer && !n.pitch && n.start === start && n.length === length);
  }

  /** Whether the tie that begins here holds: the singer's next note has the same sound and follows without a gap. */
  isTied(note: Note): boolean { return note.tied && this.canTie(note); }

  canTie(note: Note): boolean {
    if (!note.pitch) return false;
    let measure = note.measure, start = end(note);
    if (start >= Math.max(...[...this.notes.values()].filter((n) => n.measure === measure).map(end))) {
      measure = this.measures[this.measures.indexOf(measure) + 1];
      start = 0;
    }
    return this.line(measure, note.singer).some((n) => n.start === start && height(n.pitch!) === height(note.pitch!));
  }

  /** Whether this edit would go against a person. An AI can then only propose it. */
  isAgainstPerson(e: Pick<Edit, "op" | "noteId" | "field" | "verse" | "at" | "duration" | "voice">): boolean {
    if (isAboutSigns(e)) return this.decided.has(placeOf(e));
    if (e.op === "insert") {
      const start = fromQuarters(e.at!.offset), stop = start + fromQuarters(e.duration!);
      return this.silences.some((s) => s.measure === e.at!.measureId && s.singer === e.voice && s.start < stop && start < s.start + s.length);
    }
    return e.op === "delete" ? [...this.decided].some((d) => d.startsWith(`${e.noteId}/`)) : this.decided.has(`${e.noteId}/${matter(e)}`);
  }

  /** Takes note of a proposal that a person turned down. */
  private refuse(e: Edit): void {
    if (e.op === "insert" && e.at) this.silences.push({ measure: e.at.measureId, singer: e.voice!, start: fromQuarters(e.at.offset), length: fromQuarters(e.duration!) });
    else if (isAboutSigns(e)) this.decided.add(placeOf(e));
    else if (e.noteId) this.decided.add(`${e.noteId}/${e.op === "delete" ? "pitch" : matter(e)}`);
  }

  /** Follows one applied correction. One that does not fit is left out, as in the viewer. */
  follow(e: Edit): void {
    if (isAboutSigns(e)) {
      const mine = this.signs.get(e.at?.measureId ?? "");
      if (!mine) return;
      if (isPerson(e)) this.decided.add(placeOf(e));
      if (e.op !== "set") return;
      if (e.field === "signs") mine.signs = (e.after ?? "").split(" ").filter(Boolean);
      else {
        const place = fromQuarters(e.at!.offset) / QUARTER, old = mine.marks.findIndex((m) => m.text === e.before && Math.abs(m.at - place) < 1e-3);
        if (old >= 0) mine.marks.splice(old, 1);
        if (e.after) mine.marks.push({ at: place, text: e.after });
      }
      return;
    }
    if (!e.noteId || e.field === "chord-name" || e.field === "key") return;
    const note = this.notes.get(e.noteId);
    if (e.op === "insert") { if (!note && e.at && e.duration && e.voice && e.after) this.insert(e); }
    else if (!note) return;
    else if (e.op === "delete") Object.assign(note, { pitch: null, tied: false, word: "" });
    else if (e.op === "set") this.set(note, e);
    if (!isPerson(e)) return;
    if (e.op === "delete") this.silences.push({ ...note! });
    for (const f of e.op === "insert" || e.op === "delete" ? ["pitch", "duration", "voice"] : [matter(e)]) this.decided.add(`${e.noteId}/${f}`);
  }

  private set(note: Note, e: Edit): void {
    const after = e.after ?? "";
    if (e.field === "pitch") note.pitch = after;
    else if (e.field === "lyric") note.word = joinVerses([...note.word.split("/").map((w, i): [number, string] => [i + 1, w]), [e.verse ?? 1, after]]);
    else if (e.field === "tie") note.tied = after === "start" && this.canTie(note);
    else if (e.field === "voice") Object.assign(note, { singer: after, tied: false, strike: e.id });
    else if (e.field === "duration") {
      const length = fromQuarters(after), change = length - note.length, { start, strike } = note;
      for (const n of this.notes.values()) {
        if (n.measure !== note.measure || n.singer !== note.singer) continue;
        if (n.start > start) n.start += change;
        else if (n.pitch && n.start === start && n.strike === strike) n.length = length;
      }
      note.length = length;
    }
  }

  private insert(e: Edit): void {
    const start = fromQuarters(e.at!.offset), length = fromQuarters(e.duration!);
    let free = start + length, strike = "", moved = 0;
    for (const n of this.line(e.at!.measureId, e.voice!)) {
      if (n.start < start) continue;
      if (`${n.start}/${n.strike}` !== strike) { strike = `${n.start}/${n.strike}`; moved = Math.max(n.start, free) - n.start; }
      n.start += moved;
      free = Math.max(free, end(n));
    }
    this.notes.set(e.noteId!, { id: e.noteId!, measure: e.at!.measureId, singer: e.voice!, start, length, pitch: e.after!, word: "", goesOn: false, tied: false, strike: e.id });
  }
}
