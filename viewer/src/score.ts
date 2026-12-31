/** Reads the parts of MusicXML that drawing, playback and corrections depend on. */
import type { VoiceName } from "./contract.ts";
import type { Pitch } from "./pitch.ts";
import { type Mark, type Meter, readSigns } from "./signs.ts";
import { child, kids, make, num, parseXml, text, toXml } from "./xml.ts";

export interface Syllable { text: string; syllabic: string }

export interface Note {
  id: string;
  voice: string;
  part: string;
  measure: number;
  /** Ticks from the start of the piece as printed. */
  start: number;
  length: number;
  pitch: Pitch | null;
  tieStart: boolean;
  tieStop: boolean;
  fermata: boolean;
  /** Small signs at the note, such as accent or staccato. */
  touch: string[];
  /** A line leads to the singer's next note. */
  slide: boolean;
  /** The small notes sung just before it. */
  grace: Pitch[];
  /** The syllable of each verse, the first verse first. */
  lyrics: (Syllable | null)[];
}

export interface Measure {
  id: string;
  number: string;
  start: number;
  length: number;
  /** What the time signature asks for, in ticks. */
  expected: number;
  pickup: boolean;
  fifths: number;
  /** Whether half notes are counted, which makes words such as "moderately" faster. */
  cut: boolean;
  /** The time signature, such as [4, 4]. */
  meter: Meter;
  /** The signs for the order of singing, as contract/README.md names them. */
  signs: string[];
  /** Printed words and signs for the speed and the loudness, and others such as "Chorus". */
  marks: Mark[];
}

export interface Score {
  ticksPerQuarter: number;
  measures: Measure[];
  notes: Note[];
  voices: VoiceName[];
}

const NAMES = [["T", "Tenor"], ["L", "Lead"], ["R", "Baritone"], ["B", "Bass"]];
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Gives a score that did not come from the reader the ids the contract requires, and names its voices. Changes no music. */
export function adopt(xml: string): { xml: string; voices: VoiceName[] } {
  const doc = parseXml(xml);
  const lines: [string, string][] = [];
  let changed = false, count = 0;
  const seen = new Set<string>();
  for (const part of kids(doc.documentElement, "part")) kids(part, "measure").forEach((m, i) => {
    if (!m.getAttribute("id")) { m.setAttribute("id", `m${i + 1}`); changed = true; }
    for (const n of kids(m, "note")) {
      if (!n.getAttribute("id") || seen.has(n.getAttribute("id")!)) { n.setAttribute("id", `x${++count}`); changed = true; }
      seen.add(n.getAttribute("id")!);
      const line: [string, string] = [part.getAttribute("id") ?? "", text(child(n, "voice")) || "1"];
      if (child(n, "pitch") && !lines.some((l) => l[0] === line[0] && l[1] === line[1])) lines.push(line);
    }
  });
  lines.sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }) || Number(a[1]) - Number(b[1]));
  const voices = lines.map(([part, voice], i) => {
    const [id, name] = lines.length === 4 ? NAMES[i] : [`V${i + 1}`, `Voice ${i + 1}`];
    return { id, name, part, voice };
  });
  return { xml: changed ? toXml(doc) : xml, voices };
}

export function readScore(xml: string, voices: VoiceName[]): Score {
  const parts = kids(parseXml(xml).documentElement, "part");
  const voiceIds = new Map(voices.map((v) => [`${v.part}/${v.voice}`, v.id]));
  let ticksPerQuarter = 1;
  for (const part of parts) for (const m of kids(part, "measure")) for (const a of kids(m, "attributes")) {
    const d = num(child(a, "divisions"));
    if (d) ticksPerQuarter = (ticksPerQuarter * d) / gcd(ticksPerQuarter, d);
  }

  const measures: Measure[] = [], printed = readSigns(parts);
  const notes: Note[] = [];
  for (const part of parts) {
    let divisions = 1, beats = 4, beatType = 4, fifths = 0;
    kids(part, "measure").forEach((m, index) => {
      const known = measures[index] ??= {
        id: m.getAttribute("id") ?? `m${index + 1}`, number: m.getAttribute("number") ?? String(index + 1), start: 0, length: 0, expected: 0,
        pickup: m.getAttribute("implicit") === "yes", fifths: 0, cut: false, meter: [4, 4],
        signs: printed[index].signs, marks: printed[index].marks.map(({ at, part: p, text: words }) => ({ at, part: p, text: words })),
      };
      let t = 0, last = 0;
      const small = new Map<string, Pitch[]>();
      for (const el of kids(m)) {
        const ticks = Math.round((num(child(el, "duration")) * ticksPerQuarter) / divisions);
        switch (el.tagName) {
          case "attributes":
            divisions = num(child(el, "divisions")) || divisions;
            if (child(el, "key", "fifths")) fifths = num(child(el, "key", "fifths"));
            if (child(el, "time")) { beats = num(child(el, "time", "beats")) || beats; beatType = num(child(el, "time", "beat-type")) || beatType; }
            break;
          case "backup": t -= ticks; break;
          case "forward": t += ticks; break;
          case "note": {
            const line = text(child(el, "voice")) || "1", p = child(el, "pitch"), at = child(el, "notations");
            const pitch = p ? { step: text(child(p, "step")), alter: num(child(p, "alter")), octave: num(child(p, "octave")) } : null;
            if (child(el, "grace")) { if (pitch) small.set(line, [...(small.get(line) ?? []), pitch]); break; }
            const start = child(el, "chord") ? last : t;
            if (!child(el, "chord")) { last = t; t += ticks; }
            const ties = kids(el, "tie").map((x) => x.getAttribute("type"));
            notes.push({
              id: el.getAttribute("id") ?? "", part: part.getAttribute("id") ?? "", measure: index, start, length: ticks,
              voice: voiceIds.get(`${part.getAttribute("id")}/${line}`) ?? "", pitch,
              tieStart: ties.includes("start"), tieStop: ties.includes("stop"), fermata: Boolean(child(at, "fermata")),
              touch: at ? kids(at, "articulations").flatMap((a) => kids(a)).map((a) => a.tagName) : [], grace: small.get(line) ?? [],
              slide: at ? [...kids(at, "slide"), ...kids(at, "glissando")].some((s) => s.getAttribute("type") === "start") : false,
              lyrics: syllables(el),
            });
            small.delete(line);
          }
        }
        known.length = Math.max(known.length, t);
      }
      known.expected = (ticksPerQuarter * 4 * beats) / beatType;
      known.fifths = fifths;
      known.cut = beatType === 2;
      known.meter = [beats, beatType];
    });
  }
  let start = 0;
  for (const m of measures) { m.length ||= m.expected; m.start = start; start += m.length; }
  for (const n of notes) n.start += measures[n.measure].start;
  notes.sort((a, b) => a.start - b.start);
  return { ticksPerQuarter, measures, notes, voices };
}

function syllables(note: Element): Note["lyrics"] {
  const out: Note["lyrics"] = [];
  for (const l of kids(note, "lyric")) if (text(child(l, "text"))) out[verseOf(l) - 1] ??= { text: text(child(l, "text")), syllabic: text(child(l, "syllabic")) || "single" };
  return Array.from(out, (x) => x ?? null);
}

/** The verse of a lyric in the file. A few programs write names there, which count as the first verse. */
export const verseOf = (lyric: Element): number => { const n = Number(lyric.getAttribute("number") ?? 1); return Number.isInteger(n) && n > 0 && n < 10 ? n : 1; };

/** The verse that a singer takes when a measure comes for the `time`th time. `line` is what the singer has in that measure.
 *  Words that are printed once, as in a refrain, serve every time. contract/README.md has the rule. */
export function verseAt(line: Note[], time: number): number {
  const has = (verse: number): boolean => line.some((n) => n.lyrics[verse - 1]);
  const most = Math.max(0, ...line.map((n) => n.lyrics.length));
  let verse = time;
  if (!has(verse)) for (verse = 1; verse < most && !has(verse);) verse++;
  return verse;
}

/** What a note is sung to when its measure comes for the `time`th time. */
export const syllableAt = (note: Note, line: Note[], time: number): Syllable | null => note.lyrics[verseAt(line, time) - 1] ?? null;

/** All the notes tied together with this one, in order. A tie joins the same pitch in the same voice with no gap. */
export function tiedWith(score: Score, note: Note): Note[] {
  const line = score.notes.filter((n) => n.voice === note.voice && n.pitch);
  const joined = (a: Note | undefined, b: Note | undefined): boolean => Boolean(a && b && a.tieStart && b.tieStop && a.start + a.length === b.start);
  let from = line.indexOf(note), to = from;
  while (joined(line[from - 1], line[from])) from--;
  while (joined(line[to], line[to + 1])) to++;
  return line.slice(from, to + 1);
}

/** MusicXML for a few measures on their own, keeping the clefs and key that apply there. */
export function excerpt(xml: string, first: number, last = first): string {
  const doc = parseXml(xml);
  for (const list of kids(doc.documentElement, "part-list")) for (const p of kids(list, "score-part")) for (const name of kids(p, "part-name")) name.textContent = "";
  drop(doc, ["work", "movement-title", "identification", "credit", "defaults"]);
  for (const part of kids(doc.documentElement, "part")) {
    const now = new Map<string, Element>();
    kids(part, "measure").forEach((m, i) => {
      if (i <= first) for (const a of kids(m, "attributes")) for (const k of kids(a)) now.set(k.tagName + (k.getAttribute("number") ?? ""), k);
      if (i < first || i > last) { part.removeChild(m); return; }
      if (i !== first) return;
      const order = ["divisions", "key", "time", "staves", "clef"];
      const all = make(doc, "attributes");
      const copies = [...now.values()].map((k) => k.cloneNode(true) as Element);
      copies.sort((a, b) => order.indexOf(a.tagName) - order.indexOf(b.tagName)).forEach((k) => all.appendChild(k));
      for (const a of kids(m, "attributes")) m.removeChild(a);
      m.insertBefore(all, m.firstChild);
    });
  }
  return toXml(doc);
}

function drop(doc: Document, names: string[]): void {
  for (const el of kids(doc.documentElement)) if (names.includes(el.tagName)) doc.documentElement.removeChild(el);
}
