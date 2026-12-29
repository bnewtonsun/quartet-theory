/** Turns a score into analysis.json, as described by contract/schemas/analysis.schema.json. */
import { balance, explainBalance } from "./balance.ts";
import { type Edit, readCorrections, spreadKeys } from "./corrections.ts";
import { explain, explainNothing, whyOther } from "./explain.ts";
import { findRole, spellRoot, writable } from "./function.ts";
import { type Given, readHarmony } from "./harmony.ts";
import { findMelody, type MelodyLine, type MelodyTurn } from "./melody.ts";
import { findRegions, usualFifths } from "./keys.ts";
import { BARBERSHOP_VOICES, quarters, readScore, type VoiceName } from "./musicxml.ts";
import { fifthsName, fifthsToPc, midi, mod12, parsePitch, pitchFifths, pitchName, respell } from "./pitch.ts";
import { type Block, findProgressions } from "./progressions.ts";
import { cutSlices, type NonChordKind } from "./slices.ts";
import { findMismatches } from "./repeats.ts";
import { findSuspects } from "./suspects.ts";
import { type Label, NO_CHORD, sameLabel, toneAt } from "./vocabulary.ts";

export const ANALYZER = { name: "barbershop-chords analyzer", version: "0.1.0" };

export interface KeyEntry {
  measureId: string;
  offset: string;
  tonic: string;
  mode: string;
  confidence: number;
  matchesPrinted: boolean;
  fifthsFromC: number;
  /** The edit in corrections.json that named this key. */
  fromCorrection?: string;
}

export interface Member {
  noteId: string;
  voice: string;
  degree: string;
  printed: string;
  spelled: string;
  nonChordKind?: NonChordKind;
  /** Decibels compared with the loudest note of the chord, which is 0. */
  level: number;
}

export interface ChordEntry {
  id: string;
  measureId: string;
  offset: string;
  duration: string;
  name: string;
  root: string | null;
  quality: string;
  bass: string;
  function: string;
  confidence: number;
  members: Member[];
  missing: string[];
  alternatives: { name: string; confidence: number; reason: string }[];
  explanation: string;
  /** Why the levels are what they are. */
  balance: string;
  keyIndex: number;
  fifthsFromC?: number;
  motion?: { toChordId: string; steps: number; kind: string };
  /** The edit in corrections.json that named this chord. */
  fromCorrection?: string;
  standsFor?: { name: string; root: string; fifthsFromC: number; relation: "tritone-substitute" | "other" };
}

export interface Analysis {
  contractVersion: "0.29";
  scoreSha256: string;
  analyzer: { name: string; version: string };
  keys: KeyEntry[];
  chords: ChordEntry[];
  progressions: { id: string; kind: string; name: string; chordIds: string[]; confidence: number; explanation: string }[];
  suspectNotes: { noteId: string; reason: string; suggestedPitch?: string }[];
  /** Who has the melody. Each turn holds until the next. */
  melody?: MelodyTurn[];
}

const round = (x: number): number => Math.round(x * 100) / 100;
const MOTIONS: Record<number, string> = { 1: "rising-fifth", [-1]: "falling-fifth", 0: "same-root", 2: "whole-step", 3: "third", 4: "third", 5: "half-step", 6: "tritone" };

/** What reading.json says about each note, by its id. Only the confidence in the pitch is used. */
export type NoteReadings = Record<string, { confidence: { pitch: number } }>;

/**
 * `voices` is the table in reading.json. Without it, the usual two-staff barbershop layout is assumed.
 * `edits` come from corrections.json. The chords and keys they name are used as given. Changes to notes must already be
 * in `xml`. Throws a CorrectionError when a name is not one the analyzer knows.
 * `read` is `notes` in reading.json. With it, only notes that the reader doubts are compared with a likelier chord.
 * `roots` says how to spell the root of each chord, in order, for a song that was moved to another key: its names move with its
 * notes. One that would need a double sharp or flat, or that names another sound, is left to the analyzer.
 * `lines` is `melodyLines` in reading.json.
 */
export async function analyze(xml: string, voices: VoiceName[] = BARBERSHOP_VOICES, edits: Edit[] = [], read: NoteReadings = {}, roots: (string | null)[] = [], lines: MelodyLine[] = []): Promise<Analysis> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(xml));
  const scoreSha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const score = readScore(xml, voices);
  const voiceOrder = new Map(voices.map((v, i) => [v.id, i]));
  const voiceName = (id: string): string => voices.find((v) => v.id === id)?.name.toLowerCase() ?? `voice ${id}`;
  const position = (measure: number, start: number): { measureId: string; offset: string } =>
    ({ measureId: score.measures[measure].id, offset: quarters(start - score.measures[measure].start, score.ticksPerQuarter) });

  const slices = cutSlices(score);
  if (!slices.length) throw new Error("The score has no notes to analyze.");
  const { chords: named, keys: namedKeys } = readCorrections(edits, score, slices);
  // What the analyzer hears by itself, then with the named chords, then with the named keys as well.
  const unaided = readHarmony(slices, score.measures);
  const givenChords = named.map((n): Given => (n ? { chord: n.label } : {}));
  let readings = named.some(Boolean) ? readHarmony(slices, score.measures, givenChords) : unaided;
  let regions = findRegions(readings, slices, score);
  if (namedKeys.length) {
    const spread = spreadKeys(namedKeys, regions.map((r) => r.first), slices.length);
    // Naming one key leaves the others as they were heard.
    const heard = readings;
    readings = readHarmony(slices, score.measures, givenChords.map((g, i) => ({ ...g, key: spread[i] ?? heard[i].key })))
      .map((r, i) => ({ ...r, keyConfidence: heard[i].keyConfidence }));
    regions = findRegions(readings, slices, score, spread);
  }
  const melody = findMelody(score, voices, lines, edits);
  const regionOf = slices.map((_, i) => regions.findIndex((r) => i <= r.last));

  /** The next chord with another root, or null at the end. */
  const nextRoot = slices.map((_, i): number => {
    const own = readings[i].label;
    for (let j = i + 1; own && j < slices.length; j++) if (readings[j].label && readings[j].label!.root !== own.root) return j;
    return -1;
  });
  const fifths = readings.map((r, i) => (r.label ? spellRoot(r.label, slices[i], readings[nextRoot[i]]?.label ?? null, regions[regionOf[i]]) : 0));
  // One chord keeps one spelling for as long as it lasts, taken from its most complete moment.
  for (let i = 0; i < slices.length;) {
    let end = i, fullest = i, given = named[i];
    const same = (j: number): boolean => readings[j]?.label?.root === readings[i].label?.root && readings[j]?.label?.quality === readings[i].label?.quality;
    while (end + 1 < slices.length && same(end + 1)) { end++; given ??= named[end]; if (slices[end].pcs.size > slices[fullest].pcs.size) fullest = end; }
    fifths.fill(given?.label ? given.fifths : fifths[fullest], i, end + 1);
    i = end + 1;
  }
  readings.forEach(({ label }, i) => {
    const wanted = label && roots.length === slices.length && roots[i] ? pitchFifths(parsePitch(`${roots[i]}4`)) : null;
    if (label && wanted !== null && fifthsToPc(wanted) === label.root && writable(wanted, label)) fifths[i] = wanted;
  });
  named.forEach((n, i) => { if (n?.label) fifths[i] = n.fifths; });
  const nameOf = (label: Label, root: number): string => fifthsName(root) + label.quality.suffix;

  const chords = slices.map((s, i): ChordEntry => {
    const { label } = readings[i];
    const confidence = named[i] ? 1 : readings[i].confidence;
    // Next to a chord that was named by hand, show what the analyzer would have said.
    const alternatives = named[i] ? [unaided[i], ...unaided[i].alternatives].filter((a): a is { label: Label; confidence: number } => a.label !== null && !sameLabel(a.label, label)) : readings[i].alternatives;
    const region = regions[regionOf[i]];
    const ordered = [...s.notes].sort((a, b) => (voiceOrder.get(a.note.voice) ?? 9) - (voiceOrder.get(b.note.voice) ?? 9));
    const notes = ordered.map((n): Omit<Member, "level"> => {
      const tone = label ? toneAt(label, n.pc) : undefined;
      const printed = pitchName(n.note.pitch);
      const base = { noteId: n.note.id, voice: n.note.voice };
      if (label && tone) return { ...base, degree: tone.degree, printed, spelled: pitchName(respell(n.note.pitch, fifths[i] + tone.fifths)) };
      return { ...base, degree: "non-chord", printed, spelled: printed, ...(label ? { nonChordKind: n.ornament } : {}) };
    });
    const sung = notes.map((m, k) => ({ voice: voiceName(m.voice), degree: m.degree, midi: midi(ordered[k].note.pitch) }));
    const quality = label?.quality.id ?? "none";
    const singer = voiceName(melody.at(s.start) ?? "");
    const levels = balance(sung, quality, singer);
    const members = notes.map((m, k): Member => ({ ...m, level: levels[k] }));
    const bass = members.find((m) => m.noteId === s.bass.note.id)!.spelled.slice(0, -1);
    const entry = {
      id: `c${i + 1}`, ...position(s.measure, s.start), duration: quarters(s.end - s.start, score.ticksPerQuarter),
      bass, confidence: round(confidence), members, balance: explainBalance(sung, quality, singer), keyIndex: regionOf[i],
      ...(named[i] ? { fromCorrection: named[i].editId } : {}),
    };
    const others = alternatives.filter((a) => a.confidence >= 0.05).slice(0, 3).map((a) => ({
      name: nameOf(a.label, spellRoot(a.label, s, readings[nextRoot[i]]?.label ?? null, region)),
      confidence: round(a.confidence), reason: label ? whyOther(a.label, label) : "A possible chord if the missing notes are imagined.",
    }));
    const parts = members.map((m) => ({ ...m, voice: voiceName(m.voice) }));
    if (!label) return { ...entry, name: NO_CHORD, root: null, quality: "none", function: "", missing: [], alternatives: others, explanation: explainNothing(parts, named[i] !== undefined) };

    const j = nextRoot[i];
    const next = j < 0 ? null : { label: readings[j].label!, fifths: fifths[j] };
    const role = findRole(label, fifths[i], next?.label ?? null, region);
    const missing = label.quality.tones.filter((t) => !s.pcs.has(mod12(label.root + t.semitones))).map((t) => t.degree);
    const chord: ChordEntry = {
      ...entry, name: nameOf(label, fifths[i]), root: fifthsName(fifths[i]), quality: label.quality.id, function: role.function, missing,
      alternatives: others, explanation: explain(label, fifths[i], role, parts, missing, next, region), fifthsFromC: fifths[i],
    };
    if (role.tritoneSubstitute) {
      const replaced = usualFifths(mod12(label.root + 6), region);
      chord.standsFor = { name: `${fifthsName(replaced)}7`, root: fifthsName(replaced), fifthsFromC: replaced, relation: "tritone-substitute" };
    }
    return chord;
  });

  chords.forEach((c, i) => {
    const to = c.root === null ? undefined : chords.slice(i + 1).find((n) => n.root !== null && n.name !== c.name);
    if (!to) return;
    const steps = mod12(to.fifthsFromC! - c.fifthsFromC! + 5) - 5;
    c.motion = { toChordId: to.id, steps, kind: MOTIONS[Math.abs(steps) === 1 ? steps : Math.abs(steps)] };
  });

  const blocks: Block[] = [];
  chords.forEach((c, i) => {
    if (c.root === null) return;
    const last = blocks.at(-1);
    if (last?.name === c.name) {
      last.endsPhrase ||= slices[i].endsPhrase;
      last.confidence = Math.max(last.confidence, c.confidence);
    } else blocks.push({ id: c.id, name: c.name, label: readings[i].label!, region: regions[regionOf[i]], confidence: c.confidence, tritoneSubstitute: c.standsFor !== undefined, endsPhrase: slices[i].endsPhrase });
  });

  const printedOf = (id: string): string => pitchName(score.notes.find((n) => n.id === id)!.pitch);
  const repeats = findMismatches(score, slices, readings);
  const repeated = new Set(repeats.map((r) => r.noteId));
  // A note that belongs to a chord named by hand needs no second look.
  const settled = new Set(slices.flatMap((s, i) => (named[i]?.label ? s.notes.filter((n) => toneAt(named[i]!.label!, n.pc)).map((n) => n.note.id) : [])));
  const suspectNotes = [
    ...repeats.map((r) => ({ noteId: r.noteId, suggestedPitch: r.suggested, reason: `${printedOf(r.noteId)} here is ${r.suggested} in measure ${r.like}, which is otherwise the same. Compare the two on the page.` })),
    ...findSuspects(score, slices, readings, (id) => read[id]?.confidence.pitch).filter((x) => !repeated.has(x.noteId) && !settled.has(x.noteId)).map((x) => ({
      noteId: x.noteId, suggestedPitch: x.suggested,
      reason: `${printedOf(x.noteId)} makes an unusual chord here, and ${x.suggested} would make a common one. Compare it with the page.`,
    })),
  ];

  return {
    contractVersion: "0.29", scoreSha256, analyzer: ANALYZER,
    keys: regions.map((r) => ({
      ...(r.named ? position(r.named.measure, r.named.start) : position(slices[r.first].measure, slices[r.first].start)), tonic: fifthsName(r.fifths), mode: r.mode,
      confidence: round(r.confidence), matchesPrinted: r.matchesPrinted, fifthsFromC: r.fifths,
      ...(r.named ? { fromCorrection: r.named.editId } : {}),
    })),
    chords,
    progressions: findProgressions(blocks).map((p, i) => ({ id: `p${i + 1}`, ...p })),
    suspectNotes,
    ...(melody.turns.length ? { melody: melody.turns } : {}),
  };
}
