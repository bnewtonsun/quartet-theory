/** Reads the parts of MusicXML that harmony depends on. Never changes the score. */
import { XMLParser } from "fast-xml-parser";
import type { Pitch } from "./pitch.ts";

export interface ScoreNote {
  id: string;
  voice: string;
  measure: number;
  /** Ticks from the start of the piece. */
  start: number;
  end: number;
  pitch: Pitch;
  tiedFromPrevious: boolean;
  fermata: boolean;
  /** The words sung on this note end a phrase, going by punctuation. */
  endsPhrase: boolean;
  /** The syllable of the first verse, or nothing. */
  word: string;
}

export interface Measure {
  id: string;
  /** The number printed on the page. */
  number: string;
  start: number;
  length: number;
  beat: number;
  fifths: number;
  printedMode: string | null;
}

export interface Score {
  ticksPerQuarter: number;
  measures: Measure[];
  notes: ScoreNote[];
}

export interface VoiceName {
  id: string;
  name: string;
  part: string;
  voice: string;
}

type Node = Record<string, unknown>;

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false, parseAttributeValue: false });

const tag = (n: Node): string => Object.keys(n).find((k) => k !== ":@") ?? "";
const kids = (n: Node | undefined): Node[] => (n ? (n[tag(n)] as Node[]) : []);
const attr = (n: Node, name: string): string | undefined => (n[":@"] as Record<string, string> | undefined)?.[name];
const child = (n: Node | undefined, name: string): Node | undefined => (Array.isArray(kids(n)) ? kids(n).find((k) => tag(k) === name) : undefined);
const text = (n: Node | undefined): string => kids(n).map((k) => String(k["#text"] ?? "")).join("").trim();
const at = (n: Node, ...path: string[]): Node | undefined => path.reduce<Node | undefined>((x, name) => child(x, name), n);

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** The four parts of the usual two-staff barbershop layout, for scores that come without a voice table. */
export const BARBERSHOP_VOICES: VoiceName[] = [
  { id: "T", name: "Tenor", part: "P1", voice: "1" },
  { id: "L", name: "Lead", part: "P1", voice: "2" },
  { id: "R", name: "Baritone", part: "P2", voice: "1" },
  { id: "B", name: "Bass", part: "P2", voice: "2" },
];

export function readScore(xml: string, voices: VoiceName[] = BARBERSHOP_VOICES): Score {
  const root = (parser.parse(xml) as Node[]).find((n) => tag(n) === "score-partwise");
  if (!root) throw new Error("This is not a partwise MusicXML score.");
  const parts = kids(root).filter((n) => tag(n) === "part");
  const voiceIds = new Map(voices.map((v) => [`${v.part}/${v.voice}`, v.id]));

  let ticksPerQuarter = 1;
  for (const part of parts)
    for (const m of kids(part))
      for (const el of kids(m)) {
        const d = tag(el) === "attributes" ? Number(text(child(el, "divisions"))) : 0;
        if (d) ticksPerQuarter = (ticksPerQuarter * d) / gcd(ticksPerQuarter, d);
      }

  // First pass: how long each measure really is, so that parts stay aligned even where a measure does not add up.
  const measures: Measure[] = [];
  const perPart = parts.map((part) => {
    let divisions = 1, beats = 4, beatType = 4, fifths = 0, printedMode: string | null = null;
    return kids(part).filter((m) => tag(m) === "measure").map((m, index) => {
      let t = 0, last = 0, longest = 0;
      const found: (Omit<ScoreNote, "measure" | "voice"> & { voiceKey: string })[] = [];
      for (const el of kids(m)) {
        const kind = tag(el);
        if (kind === "attributes") {
          divisions = Number(text(child(el, "divisions"))) || divisions;
          if (child(el, "key")) {
            fifths = Number(text(at(el, "key", "fifths"))) || 0;
            printedMode = text(at(el, "key", "mode")) || null;
          }
          if (child(el, "time")) {
            beats = Number(text(at(el, "time", "beats"))) || beats;
            beatType = Number(text(at(el, "time", "beat-type"))) || beatType;
          }
          continue;
        }
        const ticks = Math.round((Number(text(child(el, "duration"))) * ticksPerQuarter) / divisions) || 0;
        if (kind === "backup") t -= ticks;
        else if (kind === "forward") t += ticks;
        else if (kind === "note" && !child(el, "grace")) {
          const start = child(el, "chord") ? last : t;
          if (!child(el, "chord")) { last = t; t += ticks; }
          const p = child(el, "pitch");
          if (p) {
            const id = attr(el, "id");
            if (!id) throw new Error(`A note in measure ${attr(m, "id") ?? index + 1} has no id.`);
            found.push({
              id, start, end: start + ticks, voiceKey: `${attr(part, "id")}/${text(child(el, "voice")) || "1"}`,
              pitch: { step: text(child(p, "step")), alter: Number(text(child(p, "alter"))) || 0, octave: Number(text(child(p, "octave"))) },
              tiedFromPrevious: kids(el).some((k) => tag(k) === "tie" && attr(k, "type") === "stop"),
              fermata: Boolean(at(el, "notations", "fermata")),
              word: text(at(el, "lyric", "text")),
              endsPhrase: /[.,;:!?]["'”’)]*$/.test(text(at(el, "lyric", "text"))),
            });
          }
        }
        longest = Math.max(longest, t);
      }
      const compound = beatType >= 8 && beats % 3 === 0 && beats > 3;
      const beat = (ticksPerQuarter * 4 * (compound ? 3 : 1)) / beatType;
      const bar = (ticksPerQuarter * 4 * beats) / beatType;
      const known = measures[index];
      if (known) known.length = Math.max(known.length, longest);
      else measures.push({ id: attr(m, "id") ?? `m${index + 1}`, number: attr(m, "number") ?? String(index + 1), start: 0, length: longest || bar, beat, fifths, printedMode });
      return found;
    });
  });

  let start = 0;
  for (const m of measures) { m.start = start; start += m.length; }
  const notes = perPart.flatMap((part) => part.flatMap((found, measure) =>
    found.map(({ voiceKey, ...n }) => ({
      ...n, measure, voice: voiceIds.get(voiceKey) ?? voiceKey,
      start: n.start + measures[measure].start, end: n.end + measures[measure].start,
    }))));
  return { ticksPerQuarter, measures, notes };
}

/** Exact length in quarter notes, such as "3/2". */
export function quarters(ticks: number, ticksPerQuarter: number): string {
  const g = gcd(ticks, ticksPerQuarter);
  return ticksPerQuarter === g ? String(ticks / g) : `${ticks / g}/${ticksPerQuarter / g}`;
}
