/** Ways to find each singer's first note from the key note of a pitch pipe. Works from a finished analysis and changes nothing. */
import type { Analysis, ChordEntry, Member } from "./analyze.ts";
import { BARBERSHOP_VOICES, type VoiceName } from "./musicxml.ts";
import { fifthsName, midi, type Pitch, pitchFifths, pitchName } from "./pitch.ts";

export interface Key { tonic: string; mode: string }

/** From one note to another, such as a major third up. */
export interface Leap {
  from: string;
  to: string;
  direction: "up" | "down" | "same";
  semitones: number;
  /** In words, such as "a major third". */
  interval: string;
}

/** One way from the key note to a note, with the scale in between. */
export interface Route extends Leap { walk: { pitch: string; syllable: string }[] }

export interface Singer {
  voice: string;
  /** The first note, and its id in the score. */
  first: string;
  noteId: string;
  /** Whether this singer begins with the first full chord. */
  enters: "with" | "before" | "after";
  /** The way from the most comfortable key note first. A single way when that is the note itself. */
  routes: Route[];
}

/** A chord built up one singer at a time, as in a bell chord. */
export interface Build { chordId: string; name: string; measureId: string; steps: Step[] }

/** `way` leads from the note this singer listens to. Its walk starts in the singer's own octave, so it never spans more than one. */
export interface Step { voice: string; noteId: string; pitch: string; degree: string; how: string; way: Route }

export interface FirstPitch {
  key: Key;
  first: Build;
  singers: Singer[];
  /** The first plain chord on the key note, and the way back from it to the first chord. Null when the song has none. */
  home: (Build & {
    /** The chords from the home chord back to the first one. It has one entry when the song starts at home. */
    back: { chordId: string; name: string; pitches: Record<string, string>; noteIds: Record<string, string>; syllables: Record<string, string>; /** From the chord before in this list. */ moves: Record<string, Leap> }[];
  }) | null;
}

const STEPS = "CDEFGAB";
const SIZES = [0, 2, 4, 5, 7, 9, 11];
const PLACES = ["", "second", "third", "fourth", "fifth", "sixth", "seventh"];

function parse(name: string): Pitch {
  const m = /^([A-G])(b*|#*)(-?\d+)$/.exec(name);
  if (!m) throw new Error(`"${name}" is not a pitch.`);
  return { step: m[1], alter: m[2].startsWith("b") ? -m[2].length : m[2].length, octave: Number(m[3]) };
}
const lineOf = (p: Pitch): number => STEPS.indexOf(p.step) + 7 * p.octave;

function intervalName(steps: number, semitones: number): string {
  if (semitones >= 12 && steps >= 7) {
    const octaves = Math.floor(steps / 7), rest = semitones - 12 * octaves, words = octaves === 1 ? "an octave" : "two octaves";
    return steps % 7 === 0 && rest === 0 ? words : `${words} and ${intervalName(steps % 7, rest)}`;
  }
  if (semitones === 1) return "a half step";
  if (semitones === 2) return "a whole step";
  if (semitones === 6) return "a tritone";
  const off = semitones - (SIZES[steps] ?? NaN), perfect = steps === 0 || steps === 3 || steps === 4;
  const kind = perfect ? { [-1]: "a diminished", 0: "a perfect", 1: "an augmented" }[off] : { [-2]: "a diminished", [-1]: "a minor", 0: "a major", 1: "an augmented" }[off];
  return kind && PLACES[steps] ? `${kind} ${PLACES[steps]}` : `${semitones} half steps`;
}

export function leap(from: Pitch, to: Pitch): Leap {
  const semitones = midi(to) - midi(from), up = semitones >= 0;
  return { from: pitchName(from), to: pitchName(to), direction: semitones === 0 ? "same" : up ? "up" : "down", semitones: Math.abs(semitones),
    interval: semitones === 0 ? "the same note" : intervalName(Math.abs(lineOf(to) - lineOf(from)), Math.abs(semitones)) };
}

/** How far below the tonic "do" lies on the line of fifths. In minor keys the key note is "la", so that the syllables stay the plain ones. */
const DO: Record<string, number> = { minor: 3, aeolian: 3, dorian: 2, phrygian: 4, locrian: 5 };
const SYLLABLES: Record<number, string[]> = { 0: ["do", "re", "mi", "fa", "sol", "la", "ti"], 1: ["di", "ri", "", "fi", "si", "li", ""], [-1]: ["", "ra", "me", "", "se", "le", "te"] };

function syllable(p: Pitch, doFifths: number): string {
  const doStep = STEPS.indexOf(fifthsName(doFifths)[0]), at = (STEPS.indexOf(p.step) - doStep + 7) % 7;
  const off = (pitchFifths(p) - doFifths - [0, 2, 4, -1, 1, 3, 5][at]) / 7;
  return SYLLABLES[off]?.[at] || `${SYLLABLES[0][at]} ${off > 0 ? "sharp" : "flat"}`;
}

/** The notes of the scale between two notes, with both ends. */
function walk(from: Pitch, to: Pitch, doFifths: number): Route["walk"] {
  const by = Math.sign(midi(to) - midi(from)), path = [from];
  for (let line = lineOf(from) + by; by && Math.abs(line - lineOf(from)) <= 7; line += by) {
    const step = STEPS[line % 7], base = { step, alter: 0, octave: Math.floor(line / 7) };
    const at = (STEPS.indexOf(step) - STEPS.indexOf(fifthsName(doFifths)[0]) + 7) % 7;
    const p = { ...base, alter: (doFifths + [0, 2, 4, -1, 1, 3, 5][at] - pitchFifths(base)) / 7 };
    if ((midi(to) - midi(p)) * by <= 0) break;
    path.push(p);
  }
  if (by) path.push(to);
  return path.map((p) => ({ pitch: pitchName(p), syllable: syllable(p, doFifths) }));
}

const doOf = (key: Key): number => pitchFifths(parse(`${key.tonic}4`)) - (DO[key.mode] ?? 0);

/** The way to a note from one that another singer holds. */
function routeFrom(from: Pitch, to: Pitch, key: Key): Route {
  const octaves = Math.trunc((midi(to) - midi(from)) / 12);
  return { ...leap(from, to), walk: walk({ ...from, octave: from.octave + octaves }, to, doOf(key)) };
}

/**
 * The middle of the range where a man in each part hums a note that he hears, whatever octave it sounds in: about C4 for a
 * tenor, G#3 for a lead, F#3 for a baritone and D3 for a bass. Our own estimate, after a baritone who matches an F with F3.
 */
const COMFORT: Record<string, number> = { T: 60, L: 56, R: 54, B: 50 };
const effort = (p: Pitch, voice: string): number => Math.abs(midi(p) - (COMFORT[voice] ?? 55));

/**
 * The ways to a note from the key note, at most an octave away. The first starts where this singer hums the key note most
 * easily, and the second from the next best octave.
 */
function routesTo(target: Pitch, key: Key, voice: string): Route[] {
  const tonic = parse(`${key.tonic}4`), doFifths = doOf(key), low = tonic.octave + Math.ceil((midi(target) - 12 - midi(tonic)) / 12);
  const from = [low, low + 1, low + 2].map((octave) => ({ ...tonic, octave })).filter((p) => Math.abs(midi(p) - midi(target)) <= 12);
  const far = (p: Pitch): number => Math.abs(midi(p) - midi(target));
  return from.sort((a, b) => effort(a, voice) - effort(b, voice) || far(a) - far(b)).slice(0, 2).map((p) => ({ ...leap(p, target), walk: walk(p, target, doFifths) }))
    .filter((r, i, all) => i === 0 || all[0].direction !== "same");
}

const RANK: Record<string, number> = { "1": 0, "5": 1, b5: 1, "#5": 1, "3": 2, b3: 2, "4": 2, "2": 2 };
const DEGREES: Record<string, string> = { "1": "the root", "2": "the second", b3: "the flat third", "3": "the third", "4": "the fourth", b5: "the flat fifth", "5": "the fifth", "#5": "the raised fifth", "6": "the sixth", bb7: "the double-flat seventh", b7: "the flat seventh", "7": "the seventh", "9": "the ninth", "13": "the thirteenth" };
const place = (l: Leap, of: string): string => (l.direction === "same" ? `the same note as ${of}` : `${l.interval} ${l.direction === "up" ? "above" : "below"} ${of}`);
const pitchOf = (m: Member): Pitch => parse(m.spelled);

function build(chord: ChordEntry, key: Key, nameOf: (voice: string) => string): Build {
  const rank = (m: Member): number => (chord.root === null ? Math.min(...routesTo(pitchOf(m), key, m.voice).map((r) => r.semitones)) : m.degree === "non-chord" ? 9 : RANK[m.degree] ?? 3);
  const order = [...chord.members].sort((a, b) => rank(a) - rank(b) || midi(pitchOf(a)) - midi(pitchOf(b))), [leader] = order;
  // Everyone listens to the root, or to whoever goes first when nobody sings it.
  const anchors = order.filter((m) => m === leader || m.degree === "1" && leader.degree === "1");
  const steps = order.map((m) => {
    const what = m.degree === "non-chord" ? (chord.root === null ? "" : "A note outside the chord, ") : `${DEGREES[m.degree]?.replace(/^t/, "T") ?? m.degree}, `;
    let how: string, way: Route;
    if (m === leader) {
      [way] = routesTo(pitchOf(m), key, m.voice);
      how = way.direction === "same" ? "the key note itself" : place(way, "the key note");
    } else {
      const ready = anchors.filter((a) => order.indexOf(a) < order.indexOf(m));
      const far = (a: Member): number => Math.abs(midi(pitchOf(a)) - midi(pitchOf(m)));
      const from = ready.reduce((a, b) => ((effort(pitchOf(b), m.voice) - effort(pitchOf(a), m.voice) || far(b) - far(a)) < 0 ? b : a));
      way = routeFrom(pitchOf(from), pitchOf(m), key);
      how = place(way, `the ${nameOf(from.voice).toLowerCase()}`);
    }
    const words = what + how;
    return { voice: m.voice, noteId: m.noteId, pitch: m.spelled, degree: m.degree, how: `${words[0].toUpperCase()}${words.slice(1)}.`, way };
  });
  return { chordId: chord.id, name: chord.name, measureId: chord.measureId, steps };
}

const pcOf = (name: string): number => midi(parse(`${name}4`)) % 12;

/**
 * `voices` is the table that the analysis was made with. `key` replaces the key that the analysis found at the start.
 * Gives null when nobody sings.
 */
export function firstPitch(analysis: Analysis, voices: VoiceName[] = BARBERSHOP_VOICES, key?: Key): FirstPitch | null {
  const { chords } = analysis;
  if (!chords.length) return null;
  const nameOf = (id: string): string => voices.find((v) => v.id === id)?.name ?? `Voice ${id}`;
  // One singer may lead in, so the first chord is the first of the fullest ones in the first two measures.
  const measures = [...new Set(chords.map((c) => c.measureId))].slice(0, 2), opening = chords.filter((c) => measures.includes(c.measureId));
  const most = Math.max(...opening.map((c) => c.members.length)), first = opening.find((c) => c.members.length === most)!, at = chords.indexOf(first);
  const found = analysis.keys[first.keyIndex] ?? analysis.keys[0], used: Key = key ?? { tonic: found.tonic, mode: found.mode };

  const singers = voices.flatMap((v): Singer[] => {
    const i = chords.findIndex((c) => c.members.some((m) => m.voice === v.id));
    if (i < 0) return [];
    const note = chords[i].members.find((m) => m.voice === v.id)!, inChord = first.members.find((m) => m.voice === v.id);
    const enters = i > at ? "after" : inChord?.noteId === note.noteId ? "with" : "before";
    const pitch = pitchOf(enters === "with" ? inChord! : note);
    return [{ voice: v.id, first: pitchName(pitch), noteId: note.noteId, enters, routes: routesTo(pitch, used, v.id) }];
  });

  const plain = used.mode in DO ? "minor" : "major", tonic = pcOf(used.tonic);
  const j = chords.findIndex((c, i) => i >= at && c.root !== null && pcOf(c.root) === tonic && c.quality === plain && c.members.length >= Math.min(3, most) && c.members.every((m) => m.degree !== "non-chord"));
  let home: FirstPitch["home"] = null;
  if (j >= 0) {
    const back: NonNullable<FirstPitch["home"]>["back"] = [];
    for (let i = j; i >= at; i--) {
      const pitches = Object.fromEntries(chords[i].members.map((m) => [m.voice, m.spelled])), last = back.at(-1);
      // A chord that is only held or repeated is no step of its own.
      if (last && last.name === chords[i].name && JSON.stringify(last.pitches) === JSON.stringify(pitches)) { last.chordId = chords[i].id; last.noteIds = Object.fromEntries(chords[i].members.map((m) => [m.voice, m.noteId])); }
      else {
        const syllables = Object.fromEntries(chords[i].members.map((m) => [m.voice, syllable(pitchOf(m), doOf(used))]));
        const moves = Object.fromEntries(chords[i].members.filter((m) => last?.pitches[m.voice]).map((m) => [m.voice, leap(parse(last!.pitches[m.voice]), pitchOf(m))]));
        back.push({ chordId: chords[i].id, name: chords[i].name, pitches, noteIds: Object.fromEntries(chords[i].members.map((m) => [m.voice, m.noteId])), syllables, moves });
      }
    }
    home = { ...build(chords[j], used, nameOf), back };
  }
  return { key: used, first: build(first, used, nameOf), singers, home };
}
