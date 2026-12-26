/**
 * What a barbershop arranger would look at twice in a passage: notes outside a voice's usual range, crossed parts,
 * incomplete chords and awkward doublings. Meant for music that was rewritten, since a printed arrangement has its reasons.
 *
 * What a chord should hold and what the bass should sing follows the Barbershop Harmony Society's Contest and Judging
 * Handbook (Musicality, chords and voicings). The ranges and the size of a leap are this project's own estimates.
 */
import type { Analysis, ChordEntry, Member } from "./analyze.ts";
import { degreeName } from "./explain.ts";
import type { VoiceName } from "./musicxml.ts";
import { midi, parsePitch } from "./pitch.ts";
import { QUALITIES } from "./vocabulary.ts";

/** Sounding pitches that a men's quartet sings with ease, from low to high. */
export const RANGES: Record<string, [string, string]> = { tenor: ["A3", "C5"], lead: ["C3", "G4"], baritone: ["B2", "G4"], bass: ["F2", "C4"] };
/** A larger step than this, in semitones, is hard to hit. The bass jumps more often. */
const LEAP = { bass: 12, others: 9 };
/** Chords shorter than this, in quarter notes, only pass by. */
const PASSING = 0.5;

export interface Finding {
  measureId: string;
  /** Quarter notes from the start of the measure. */
  offset: string;
  kind: "range" | "crossing" | "incomplete" | "doubling" | "bass" | "chord" | "leap";
  message: string;
}

const heightOf = (m: Member): number => midi(parsePitch(m.printed));
const lengthOf = (duration: string): number => { const [a, b = "1"] = duration.split("/"); return Number(a) / Number(b); };

/** The lowest and highest note of each singer, as names. */
export function rangesOf(analysis: Analysis): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  for (const m of analysis.chords.flatMap((c) => c.members)) {
    const [low, high] = out.get(m.voice) ?? [m.printed, m.printed];
    out.set(m.voice, [heightOf(m) < midi(parsePitch(low)) ? m.printed : low, heightOf(m) > midi(parsePitch(high)) ? m.printed : high]);
  }
  return out;
}

/** `usual` holds the ranges of the song as it was printed. What the singers sing there anyway is not too low or too high for them. */
export function checkVoicing(analysis: Analysis, voices: VoiceName[], usual: Map<string, [string, string]> = new Map()): Finding[] {
  const out: Finding[] = [], nameOf = (id: string): string => voices.find((v) => v.id === id)?.name.toLowerCase() ?? id;
  const told = new Set<string>(), last = new Map<string, Member>();
  const add = (c: ChordEntry, kind: Finding["kind"], message: string, once = `${kind}/${message}/${c.measureId}`): void => {
    if (told.has(once)) return;
    told.add(once);
    out.push({ measureId: c.measureId, offset: c.offset, kind, message });
  };
  for (const c of analysis.chords) {
    for (const m of c.members) {
      const who = nameOf(m.voice), known = RANGES[who], own = usual.get(m.voice), at = heightOf(m), before = last.get(m.voice);
      if (known) {
        const low = Math.min(...[known[0], own?.[0]].flatMap((p) => (p ? [midi(parsePitch(p))] : []))), high = Math.max(...[known[1], own?.[1]].flatMap((p) => (p ? [midi(parsePitch(p))] : [])));
        if (at < low) add(c, "range", `The ${who}'s ${m.printed} is lower than a ${who} usually sings (${known[0]}).`, `range/${m.noteId}`);
        if (at > high) add(c, "range", `The ${who}'s ${m.printed} is higher than a ${who} usually sings (${known[1]}).`, `range/${m.noteId}`);
      }
      if (before && before.noteId !== m.noteId) {
        const leap = Math.abs(at - heightOf(before));
        if (leap > (who === "bass" ? LEAP.bass : LEAP.others)) add(c, "leap", `The ${who} leaps from ${before.printed} to ${m.printed}.`, `leap/${m.noteId}`);
      }
      last.set(m.voice, m);
    }
    const find = (who: string): Member | undefined => c.members.find((m) => nameOf(m.voice) === who);
    const tenor = find("tenor"), bass = find("bass");
    // The baritone sings above the lead as often as below, so that is no crossing.
    for (const m of c.members) {
      if (tenor && m !== tenor && m !== bass && heightOf(m) > heightOf(tenor)) add(c, "crossing", `The ${nameOf(m.voice)}'s ${m.printed} is above the tenor's ${tenor.printed}.`);
      if (bass && m !== bass && heightOf(m) < heightOf(bass)) add(c, "crossing", `The ${nameOf(m.voice)}'s ${m.printed} is below the bass's ${bass.printed}.`);
    }
    if (c.members.length < 4 || lengthOf(c.duration) < PASSING) continue;
    if (c.root === null) { add(c, "chord", `${c.members.map((m) => m.printed).join(", ")} make no chord that barbershop uses.`); continue; }
    const outside = c.members.filter((m) => m.degree === "non-chord"), quality = QUALITIES.find((q) => q.id === c.quality);
    if (outside.length) add(c, "chord", `${outside.map((m) => `The ${nameOf(m.voice)}'s ${m.printed}`).join(" and ")} ${outside.length > 1 ? "are" : "is"} not in the ${c.name} chord.`);
    // The fifth can be left out, and the root of a ninth chord usually is.
    const missing = c.missing.filter((d) => (quality?.mayOmit[d] ?? 1) > 0.5);
    if (missing.length) add(c, "incomplete", `The ${c.name} chord has no ${missing.map(degreeName).join(" and no ")}.`);
    for (const d of ["3", "b7", "7", "9"]) if (c.members.filter((m) => m.degree === d).length > 1) add(c, "doubling", `Two singers have the ${degreeName(d)} of ${c.name}. Double the root or the fifth instead.`);
    if (bass && ["3", "b7", "7", "9"].includes(bass.degree)) add(c, "bass", `The bass has the ${degreeName(bass.degree)} of ${c.name}. The root or the fifth is stronger there.`);
  }
  return out;
}
