/**
 * Chooses a chord and a key for every slice together, by finding the best path through the whole piece.
 *
 * The approach follows two published methods: chords scored against templates (Pardo and Birmingham, 2002), and
 * preference rules solved with dynamic programming (Temperley and Sleator, 1999). The weights come from barbershop
 * practice: complete four-part chords, root or fifth in the bass, and barbershop sevenths falling by fifths.
 */
import { fifthsToPc, mod12, pitchFifths } from "./pitch.ts";
import type { Measure } from "./musicxml.ts";
import type { NonChordKind, Slice, SliceNote } from "./slices.ts";
import { type Family, type Label, QUALITIES, sameLabel, toneAt } from "./vocabulary.ts";

export interface Key {
  tonic: number;
  minor: boolean;
}

export interface Reading {
  label: Label | null;
  key: Key;
  confidence: number;
  keyConfidence: number;
  alternatives: { label: Label; confidence: number }[];
}

/** What is already decided for a slice. `chord: null` means there is no chord. */
export interface Given {
  chord?: Label | null;
  key?: Key;
}

export const KEYS: Key[] = Array.from({ length: 24 }, (_, i) => ({ tonic: i % 12, minor: i >= 12 }));

export const WEIGHTS = {
  /** What a note outside the chord costs, by the way its line moves. */
  outside: { passing: 1, neighbor: 1.1, suspension: 1.5, anticipation: 1.3, pedal: 2, other: 3 } as Record<NonChordKind, number>,
  outsideOnBeat: 0.8,
  longOutside: 3,
  bass: { "1": 0.6, "5": 0.3, b5: 0, "3": 0, b3: 0 } as Record<string, number>,
  bassOther: -0.3,
  bassOutside: -0.6,
  printedSpelling: 0.35,
  stay: 1,
  fallingFifth: 0.5,
  dominantFallingFifth: 0.6,
  leadingToneUp: 0.6,
  slideDown: 0.6,
  /** A dominant and its tritone substitute, such as A9 to Eb7, do the same job. */
  tritoneSwap: 0.4,
  /** The minor chord on the fourth step settling home, such as Cm6 to G. */
  minorPlagal: 0.6,
  /** A sixth chord without its fifth is only heard as one when the bass sings the root. */
  sixthNeedsRootInBass: -2,
  /** Singers name a chord by every note in it, so one that explains them all is preferred. */
  explainsAll: 1,
  /** A flat sixth that steps down to the fifth, such as Bb to A over D7, decorates the seventh and makes no augmented one. */
  flatSixthFalling: -2.5,
  /** A complete sixth chord on another bass is usually heard as the minor seventh a third below. */
  sixthOnOtherBass: -1,
  /** A minor chord on its third, such as Am over C, which singers call C6. */
  minorOnThird: -0.6,
  /** The usual barbershop ninth: no root, and the bass on the fifth. */
  rootlessNinth: 0.2,
  sameRoot: 0.8,
  changeOffBeat: -0.9,
  chordInKey: 0.9,
  cadence: 0.7,
  keyChange: -5,
  keyChangeAtSignature: -1.5,
  signature: 0.15,
  relativeMinor: 0.15,
  endOnTonic: 2.5,
  startOnTonic: 0.5,
  sharpness: 1.3,
};

/** How well each chord family sits on each step of the key, by semitones above the tonic. */
type Row = Partial<Record<number, number>> & { other: number };
const MAJOR_KEY: Record<Family, Row> = {
  major: { 0: 1, 5: 0.7, 7: 0.7, 2: 0.1, 9: 0, 4: 0, 10: 0, 8: 0.05, 3: 0, other: -0.5 },
  dominant: { 7: 1, 2: 0.45, 9: 0.35, 4: 0.25, 0: 0.15, 11: 0.05, 5: 0.1, 10: 0, 8: 0.05, 1: 0.1, other: -0.4 },
  minor: { 2: 0.6, 9: 0.6, 4: 0.4, 5: 0.2, 7: 0, other: -0.6 },
  "half-diminished": { 11: 0.5, 2: 0.2, 6: 0.1, 4: -0.1, other: -0.5 },
  diminished: { 11: 0.6, other: -0.3 },
  "diminished-seventh": { 11: 0.3, other: 0 },
  augmented: { 0: 0.2, 7: 0.2, other: -0.2 },
  open: { 7: 0.3, 0: 0.3, other: -0.2 },
};
const MINOR_KEY: Record<Family, Row> = {
  major: { 7: 0.7, 8: 0.6, 3: 0.5, 10: 0.4, 5: 0.1, 0: 0, 1: 0.1, other: -0.5 },
  dominant: { 7: 1, 10: 0.3, 2: 0.3, 0: 0.2, 3: 0.2, 8: 0.2, 5: 0.1, other: -0.4 },
  minor: { 0: 1, 5: 0.7, 7: 0.3, 2: -0.3, other: -0.5 },
  "half-diminished": { 2: 0.6, other: -0.3 },
  diminished: { 2: 0.5, 11: 0.5, other: -0.3 },
  "diminished-seventh": { 11: 0.6, other: 0 },
  augmented: { 7: 0.2, 3: 0.3, other: -0.2 },
  open: { 7: 0.3, 0: 0.3, other: -0.2 },
};

const LABELS: Label[] = QUALITIES.flatMap((quality) => Array.from({ length: 12 }, (_, root) => ({ root, quality })));
const CANDIDATES = 9;

export function outsideCost(n: SliceNote, s: Slice): number {
  if (n.sungBeats > 1.5 && n.ornament !== "suspension" && n.ornament !== "pedal") return WEIGHTS.longOutside;
  return WEIGHTS.outside[n.ornament] + (s.onBeat && n.note.start === s.start && n.ornament !== "suspension" ? WEIGHTS.outsideOnBeat : 0);
}

/** The root as printed, or as its other notes imply. */
function fifthsOfRoot(label: Label, s: Slice): number {
  const n = s.notes.find((x) => toneAt(label, x.pc) && x.pc !== mod12(label.root + 8))!;
  return pitchFifths(n.note.pitch) - toneAt(label, n.pc)!.fifths;
}

/** How well a chord explains the notes that sound, ignoring everything around them. */
export function fit(label: Label, s: Slice): number {
  const { quality, root } = label;
  let score = quality.prior;
  let matched = 0;
  for (const t of quality.tones) {
    if (s.pcs.has(mod12(root + t.semitones))) matched++;
    else if (t.degree in quality.mayOmit) score -= quality.mayOmit[t.degree];
    else return -Infinity;
  }
  if (matched < 2) return -Infinity;
  const outside = new Map<number, number>();
  for (const n of s.notes) if (!toneAt(label, n.pc)) outside.set(n.pc, Math.max(outside.get(n.pc) ?? 0, outsideCost(n, s)));
  for (const cost of outside.values()) score -= cost;
  const bass = toneAt(label, s.bass.pc);
  score += bass ? WEIGHTS.bass[bass.degree] ?? WEIGHTS.bassOther : WEIGHTS.bassOutside;
  if (quality.id === "major-sixth" && matched < 4 && s.bass.pc !== root) score += WEIGHTS.sixthNeedsRootInBass;
  if (quality.id === "dominant-ninth" && !s.pcs.has(root)) {
    if (!s.pcs.has(mod12(root + 7))) return -Infinity;
    if (s.bass.pc === mod12(root + 7)) score += WEIGHTS.rootlessNinth;
  }
  if (!outside.size) score += WEIGHTS.explainsAll;
  if (quality.id === "augmented-seventh" && s.notes.some((n) => n.falls && n.pc === mod12(root + 8) && pitchFifths(n.note.pitch) - fifthsOfRoot(label, s) === -4)) score += WEIGHTS.flatSixthFalling;
  if (quality.id === "major-sixth" && matched === 4 && s.bass.pc !== root) score += WEIGHTS.sixthOnOtherBass;
  if (quality.id === "minor" && s.bass.pc === mod12(root + 3)) score += WEIGHTS.minorOnThird;
  // The arranger's own spelling is a hint: C# E G Bb is written for a different chord than Db E G Bb.
  const inside = s.notes.flatMap((n) => { const t = toneAt(label, n.pc); return t ? [pitchFifths(n.note.pitch) - t.fifths] : []; });
  if (inside.every((f) => f === inside[0])) score += WEIGHTS.printedSpelling;
  return score;
}

export function chordInKey(label: Label, key: Key): number {
  const row = (key.minor ? MINOR_KEY : MAJOR_KEY)[label.quality.family];
  return row[mod12(label.root - key.tonic)] ?? row.other;
}

function move(a: Label | null, b: Label | null, s: Slice): number {
  if (sameLabel(a, b)) return WEIGHTS.stay;
  let score = s.onBeat ? 0 : WEIGHTS.changeOffBeat;
  if (!a || !b) return score;
  const up = mod12(b.root - a.root);
  const dominant = a.quality.family === "dominant";
  if (up === 5) score += WEIGHTS.fallingFifth + (dominant ? WEIGHTS.dominantFallingFifth : 0);
  else if (up === 0) score += WEIGHTS.sameRoot;
  else if (up === 11 && dominant) score += WEIGHTS.slideDown;
  else if (up === 6 && dominant && b.quality.family === "dominant") score += WEIGHTS.tritoneSwap;
  else if (up === 7 && a.quality.family === "minor" && b.quality.family === "major") score += WEIGHTS.minorPlagal;
  else if (up === 1 && (a.quality.family === "diminished-seventh" || a.quality.family === "diminished" || a.quality.family === "half-diminished")) score += WEIGHTS.leadingToneUp;
  return score;
}

const isTonic = (label: Label | null, key: Key): boolean =>
  label !== null && label.root === key.tonic && (label.quality.family === (key.minor ? "minor" : "major"));

function signatureScore(key: Key, m: Measure): number {
  const major = fifthsToPc(m.fifths);
  if (key.minor ? m.printedMode === "major" : m.printedMode === "minor") return 0;
  if (!key.minor) return key.tonic === major ? WEIGHTS.signature : 0;
  return key.tonic === mod12(major + 9) ? (m.printedMode === "minor" ? WEIGHTS.signature : WEIGHTS.relativeMinor) : 0;
}

/** `given` fixes the chord or key of some slices, and the rest are chosen to fit around them. */
export function readHarmony(slices: Slice[], measures: Measure[], given: Given[] = []): Reading[] {
  if (!slices.length) return [];
  // Each slice keeps its best few names, and also its neighbors' best names so that a chord can carry through a passing note.
  const chordGiven = (i: number): boolean => given[i]?.chord !== undefined;
  const ranked = slices.map((s, i) => {
    const chord = given[i]?.chord;
    if (chord !== undefined) return chord ? [{ label: chord, score: 0 }] : [];
    return LABELS.map((label) => ({ label, score: fit(label, s) })).filter((x) => x.score > -Infinity).sort((a, b) => b.score - a.score);
  });
  const candidates = slices.map((s, i) => {
    if (chordGiven(i)) return [given[i].chord!];
    const named: (Label | null)[] = ranked[i].slice(0, CANDIDATES).map((x) => x.label);
    for (const j of [i - 2, i - 1, i + 1, i + 2])
      for (const x of ranked[j]?.slice(0, 2) ?? [])
        if (!named.some((n) => sameLabel(n, x.label)) && fit(x.label, s) > -Infinity) named.push(x.label);
    return s.pcs.size < 2 ? [null] : [...named, null];
  });
  const weight = slices.map((s) => 0.5 + 0.5 * Math.min(2, s.beats));

  // State: candidate c in key k. The local score covers the slice alone.
  const local = slices.map((s, i) => candidates[i].map((label) => {
    // A given chord has no rivals, so how well it fits its notes makes no difference.
    const own = chordGiven(i) ? 0 : label ? fit(label, s) * weight[i] : -2.5 * weight[i];
    const fixedKey = given[i]?.key;
    return KEYS.map((key) => {
      if (fixedKey && (key.tonic !== fixedKey.tonic || key.minor !== fixedKey.minor)) return -Infinity;
      let score = own + signatureScore(key, measures[s.measure]) * weight[i];
      if (label) score += WEIGHTS.chordInKey * chordInKey(label, key) * weight[i];
      if (i === 0 && isTonic(label, key)) score += WEIGHTS.startOnTonic;
      if (i === slices.length - 1 && isTonic(label, key)) score += WEIGHTS.endOnTonic;
      return score;
    });
  }));
  const moves = slices.map((s, i) => (i ? candidates[i - 1].map((a) => candidates[i].map((b) => move(a, b, s))) : []));
  const change = slices.map((s, i) =>
    (i && measures[s.measure].fifths !== measures[slices[i - 1].measure].fifths ? WEIGHTS.keyChangeAtSignature : WEIGHTS.keyChange));
  const cadence = (a: Label | null, b: Label | null, key: Key, i: number): number =>
    (a && b && isTonic(b, key) && a.root === mod12(key.tonic + 7) && (a.quality.family === "dominant" || a.quality.family === "major")
      ? WEIGHTS.cadence * (slices[i].endsPhrase || slices[i].beats >= 2 ? 2 : 1) : 0);

  // Best score of any path that ends (forward) or begins (backward) in each state, keeping links for the best path.
  const forward: number[][][] = [], back: [number, number][][][] = [], backward: number[][][] = [];
  slices.forEach((_, i) => {
    back.push([]);
    forward.push(candidates[i].map((b, cb) => {
      back[i].push([]);
      if (!i) return [...local[0][cb]];
      const best = KEYS.map(() => -Infinity), link: [number, number][] = KEYS.map(() => [0, 0]);
      candidates[i - 1].forEach((a, ca) => {
        const from = forward[i - 1][ca];
        const top = from.indexOf(Math.max(...from));
        KEYS.forEach((key, k) => {
          const stays = from[k] >= from[top] + change[i];
          const total = (stays ? from[k] : from[top] + change[i]) + moves[i][ca][cb] + cadence(a, b, key, i);
          if (total > best[k]) { best[k] = total; link[k] = [ca, stays ? k : top]; }
        });
      });
      back[i][cb] = link;
      return best.map((x, k) => x + local[i][cb][k]);
    }));
  });
  for (let i = slices.length - 1; i >= 0; i--) {
    backward[i] = candidates[i].map((a, ca) => {
      if (i === slices.length - 1) return KEYS.map(() => 0);
      const best = KEYS.map(() => -Infinity);
      candidates[i + 1].forEach((b, cb) => {
        const onward = KEYS.map((key, k) => backward[i + 1][cb][k] + local[i + 1][cb][k] + cadence(a, b, key, i + 1));
        const top = Math.max(...onward) + change[i + 1];
        KEYS.forEach((_, k) => { best[k] = Math.max(best[k], Math.max(onward[k], top) + moves[i + 1][ca][cb]); });
      });
      return best;
    });
  }

  const path: [number, number][] = [];
  const last = forward.at(-1)!;
  let state: [number, number] = [0, 0];
  last.forEach((row, c) => row.forEach((x, k) => { if (x > last[state[0]][state[1]]) state = [c, k]; }));
  for (let i = slices.length - 1; i >= 0; i--) { path[i] = state; if (i) state = back[i][state[0]][state[1]]; }

  // An augmented or diminished seventh chord sounds the same from any of its notes. Name it for where it goes next, down
  // a fifth or up a half step, or else for its bass.
  const SYMMETRIC = ["augmented", "diminished-seventh"];
  const settle = (label: Label, i: number): Label => {
    const next = path.slice(i + 1).map(([c], k) => candidates[i + 1 + k][c]).find((l) => l && !(l.quality === label.quality && toneAt(l, label.root)));
    const roots = label.quality.tones.map((t) => mod12(label.root + t.semitones));
    const root = roots.find((r) => next && (label.quality.id === "augmented" ? next.root === r || next.root === mod12(r + 5) : next.root === mod12(r + 1))) ?? roots.find((r) => r === slices[i].bass.pc) ?? label.root;
    return { ...label, root };
  };

  // Confidence compares the best whole-piece reading that uses each name with the best that uses another.
  const read = slices.map((_, i): Reading => {
    const [c, k] = path[i];
    const totals = candidates[i].map((__, x) => KEYS.map((___, y) => forward[i][x][y] + backward[i][x][y]));
    const byChord = share(totals.map((row) => Math.max(...row)));
    const byKey = share(KEYS.map((__, y) => Math.max(...totals.map((row) => row[y]))));
    const label = candidates[i][c];
    // A diminished seventh or augmented chord is the same chord from any of its notes, so those readings do not compete.
    const twin = (other: Label | null): boolean => label !== null && other?.quality === label.quality
      && SYMMETRIC.includes(label.quality.id)
      && label.quality.tones.every((t) => toneAt(other, mod12(label.root + t.semitones)));
    // C is no rival to C7, nor Db to Dbadd9: the root and the chord's work are the same.
    const sameRoot = (other: Label | null): boolean => label !== null && other?.root === label.root;
    // F9 without its root, Cm6 and Am7b5 are the same notes. Which name fits is a matter of where the chord goes, which the
    // best path has settled, and nothing about the chord itself is in doubt. Two different notes are too few to say that.
    const explains = (l: Label | null): boolean => l !== null && slices[i].notes.every((n) => toneAt(l, n.pc));
    const sameNotes = (other: Label | null): boolean => slices[i].pcs.size >= 3 && explains(label) && explains(other);
    // F#dim is D7 without its root.
    const rootless = (a: Label | null, b: Label | null): boolean => a?.quality.id === "dominant-seventh" && b?.quality.id === "diminished" && b.root === mod12(a.root + 4);
    const agrees = (other: Label | null): boolean => twin(other) || sameRoot(other) || sameNotes(other) || rootless(label, other) || rootless(other, label);
    // "No chord" is no rival name either. It takes a share when notes pass by, as over a held bass.
    const named = (x: number): boolean => label === null || candidates[i][x] !== null;
    const all = byChord.reduce((sum, p, x) => sum + (named(x) ? p : 0), 0);
    const confidence = candidates[i].reduce((sum, other, x) => sum + (x === c || agrees(other) ? byChord[x] : 0), 0) / all;
    const alternatives = candidates[i].flatMap((other, x) => (other && x !== c && !twin(other) && !sameRoot(other) ? [{ label: other, confidence: byChord[x] }] : []))
      .sort((a, b) => b.confidence - a.confidence);
    const final = label && SYMMETRIC.includes(label.quality.id) && !chordGiven(i) ? settle(label, i) : label;
    return { label: final, key: KEYS[k], confidence: Math.min(1, confidence), keyConfidence: byKey[k], alternatives };
  });
  // One voice that arrives late, for no more than half a beat, makes no chord of its own: C G F# A before C A F# A is D7 already.
  for (let i = slices.length - 2; i >= 0; i--) {
    const { notes, beats } = slices[i], own = read[i].label, next = read[i + 1].label;
    if (beats > 0.5 || !own || !next || own === next || chordGiven(i) || notes.every((n) => toneAt(own, n.pc))) continue;
    const late = notes.filter((n) => !toneAt(next, n.pc));
    const held = notes.filter((n) => slices[i + 1].notes.some((m) => m.note.voice === n.note.voice && m.midi === n.midi));
    if (late.length !== 1 || held.length !== notes.length - 1 || held.includes(late[0])) continue;
    const goal = slices[i + 1].notes.find((m) => m.note.voice === late[0].note.voice);
    if (!goal || Math.abs(goal.midi - late[0].midi) > 2) continue;
    read[i] = { ...read[i], label: next, confidence: read[i + 1].confidence, alternatives: read[i].alternatives.filter((a) => a.label.root !== next.root) };
  }
  return read;
}

function share(scores: number[]): number[] {
  const top = Math.max(...scores);
  const raw = scores.map((s) => Math.exp((s - top) * WEIGHTS.sharpness));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((x) => x / sum);
}
