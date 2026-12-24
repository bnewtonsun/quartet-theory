/** Finds named runs of chords. */
import { type Region, usualFifths } from "./keys.ts";
import { fifthsName, mod12 } from "./pitch.ts";
import type { Label } from "./vocabulary.ts";

/** A stretch of music with one chord name. */
export interface Block {
  /** The id of its first entry in the analysis. */
  id: string;
  name: string;
  label: Label;
  region: Region;
  confidence: number;
  tritoneSubstitute: boolean;
  endsPhrase: boolean;
}

export interface Progression {
  kind: string;
  name: string;
  chordIds: string[];
  confidence: number;
  explanation: string;
}

const dominant = (b: Block): boolean => b.label.quality.family === "dominant";
const diminished = (b: Block): boolean => b.label.quality.family.startsWith("diminished");
const major = (b: Block): boolean => b.label.quality.family === "major";
const minorish = (b: Block): boolean => b.label.quality.family === "minor" || b.label.quality.family === "half-diminished";
const step = (b: Block): number => mod12(b.label.root - b.region.tonic);
const isTonic = (b: Block): boolean => step(b) === 0 && b.label.quality.family === (b.region.minor ? "minor" : "major");
const drop = (a: Block, b: Block): number => mod12(a.label.root - b.label.root);
const list = (blocks: Block[]): string => {
  const names = blocks.map((b) => b.name);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

export function findProgressions(blocks: Block[]): Progression[] {
  const found: Progression[] = [];
  const add = (kind: string, name: string, run: Block[], explanation: string): void => {
    found.push({ kind, name, chordIds: run.map((b) => b.id), confidence: Math.min(...run.map((b) => b.confidence)), explanation });
  };

  // Falling fifths, where a tritone substitute sliding down a half step does the same job.
  for (let i = 0; i < blocks.length - 1;) {
    let end = i, falls = 0, pulls = 0, slides = 0, landed = i;
    for (; end + 1 < blocks.length; end++) {
      const [a, b] = [blocks[end], blocks[end + 1]];
      const by = drop(a, b);
      if ((by === 7 || (by === 1 && dominant(a))) && !diminished(a) && !diminished(b)) {
        falls++;
        landed = end + 1;
        if (dominant(a)) pulls++;
        if (by === 1) slides++;
      } else if (by !== 0 && !(by === 6 && dominant(a) && dominant(b))) break;
    }
    if (falls >= 3 || (falls === 2 && pulls === 2)) {
      const run = blocks.slice(i, landed + 1);
      add("circle-of-fifths", `${falls} steps around the circle of fifths to ${blocks[landed].name}`, run,
        `${list(run)}: the roots keep falling by fifths${slides ? ", or slide down a half step in place of a fifth" : ""}.`
        + (pulls >= 2 ? " Each barbershop seventh pulls toward the next chord." : ""));
    }
    i = Math.max(landed, i + 1);
  }

  blocks.forEach((b, i) => {
    const [next, third] = [blocks[i + 1], blocks[i + 2]];
    if (next && b.tritoneSubstitute) {
      const replaced = fifthsName(usualFifths(b.label.root + 6, next.region));
      add("tritone-substitution", `${b.name} in place of ${replaced}7`, [b, next],
        `${b.name} shares its third and seventh with ${replaced}7, so it can replace it. The root then slides down a half step to ${next.name}.`);
    }
    if (next && third && minorish(b) && step(b) === 2 && step(next) === 7 && (dominant(next) || major(next)) && isTonic(third) && b.region === third.region)
      add("ii-V-I", `${b.name} – ${next.name} – ${third.name}`, [b, next, third],
        `${b.name} prepares ${next.name}, which resolves to the home chord ${third.name}.`);
    const run = [b, ...blocks.slice(i + 1, i + 5)];
    if (run.length >= 4 && [0, 9, 2, 7].every((s, k) => step(run[k]) === s) && isTonic(b)) {
      const whole = run[4] && isTonic(run[4]) ? run : run.slice(0, 4);
      add("turnaround", list(whole), whole, `The harmony leaves ${b.name} and circles back by fifths, ready to begin again.`);
    }
  });

  for (let i = 0; i < blocks.length - 2;) {
    const direction = mod12(blocks[i + 1].label.root - blocks[i].label.root);
    let end = i;
    while (end + 1 < blocks.length && mod12(blocks[end + 1].label.root - blocks[end].label.root) === direction && blocks[end + 1].label.quality === blocks[i].label.quality) end++;
    if ((direction === 1 || direction === 11) && end - i >= 2)
      add("chromatic-slide", `Slide ${direction === 1 ? "up" : "down"} to ${blocks[end].name}`, blocks.slice(i, end + 1),
        `The same kind of chord moves ${direction === 1 ? "up" : "down"} a half step at a time.`);
    i = Math.max(end, i + 1);
  }

  blocks.forEach((b, i) => {
    const before = blocks[i - 1];
    if (!b.endsPhrase || !before) return;
    const pull = step(before) === 7 && (dominant(before) || major(before));
    if (pull && isTonic(b)) add("authentic-cadence", `${before.name} – ${b.name}`, [before, b], `The phrase comes to rest at home: ${before.name} resolves to ${b.name}.`);
    else if (step(before) === 5 && isTonic(b) && (major(before) || minorish(before)))
      add("plagal-cadence", `${before.name} – ${b.name}`, [before, b], `The phrase settles from ${before.name} to ${b.name}, the "Amen" ending.`);
    else if (pull && step(b) === (b.region.minor ? 8 : 9) && !dominant(b))
      add("deceptive-cadence", `${before.name} – ${b.name}`, [before, b], `${before.name} leads the ear to expect the home chord, but ${b.name} arrives instead.`);
    else if (step(b) === 7 && (dominant(b) || major(b)))
      add("half-cadence", `${before.name} – ${b.name}`, [before, b], `The phrase pauses on ${b.name}, which leaves it waiting to go home.`);
  });
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  return found.sort((a, b) => order.get(a.chordIds[0])! - order.get(b.chordIds[0])!);
}
