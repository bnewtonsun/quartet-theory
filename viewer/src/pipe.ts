/** The pitch pipe: which notes it has, their recordings, and its picture with a button for every note. */
import { h } from "./dom.ts";

export type PipeModel = "E" | "A";
export const PIPES: [PipeModel, string][] = [["E", "E to E"], ["A", "A to A"]];
const LOWEST: Record<PipeModel, number[]> = { E: [64, 52, 76], A: [69, 57] };
const NAMES = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"];

/** Recordings of a pitch pipe by MIDI number. */
const have: ReadonlyMap<number, string> = new Map(Object.entries(import.meta.glob("../assets/pipe/*.mp3", { eager: true, query: "?url", import: "default" }) as Record<string, string>)
  .map(([file, url]) => [Number(/(\d+)\.mp3$/.exec(file)![1]), url]));

/** The recording for a note, and how much faster to play it: its own, or the same note an octave away. */
export function recordingFor(midi: number): { sound: string; rate: number } | null {
  const from = [midi, midi - 12, midi + 12, midi - 24, midi + 24].find((m) => have.has(m));
  return from === undefined ? null : { sound: have.get(from)!, rate: 2 ** ((midi - from) / 12) };
}

/** The 13 notes of a pipe, in the octave that the recordings cover best. */
export function pipeNotes(model: PipeModel): number[] {
  const all = LOWEST[model].map((low) => Array.from({ length: 13 }, (_, i) => low + i)), covered = (notes: number[]): number => notes.filter((m) => have.has(m)).length;
  return all.reduce((a, b) => (covered(b) > covered(a) ? b : a));
}

/** The note to blow for a key note, such as 10 for B flat. The lower one where the pipe has two. */
export const pipeNoteFor = (notes: number[], pitchClass: number): number => notes.find((m) => m % 12 === pitchClass)!;

/**
 * A round pipe seen from above, with the letters where barbershop singers know them: low E at the lower right, and the
 * notes rising against the clock.
 */
export function pipePicture({ model, notes, marked, blow }: { model: PipeModel; notes: number[]; marked: number; blow(midi: number): void }): HTMLElement {
  return h("div", { class: "pipe", role: "group", "aria-label": `Pitch pipe, ${PIPES.find(([m]) => m === model)![1]}` },
    h("span", { class: "pipe-face", "aria-hidden": "true" }, h("strong", {}, model), h("span", {}, "to"), h("strong", {}, model)),
    ...notes.map((m, i) => {
      const angle = ((5 - i) * 360) / 13, across = Math.sin((angle * Math.PI) / 180), up = Math.cos((angle * Math.PI) / 180), name = NAMES[m % 12], far = !have.has(m);
      return h("button", {
        "data-midi": m, "data-light": `pipe-${m}`, class: [m === marked && "key-note", name.length > 1 && "between"].filter(Boolean).join(" ") || undefined,
        style: `left:${50 + 38.5 * across}%;top:${50 - 38.5 * up}%;rotate:${angle}deg`,
        "aria-label": `Blow ${name.replace("/", " or ")}${i === 12 ? ", high" : i === 0 ? ", low" : ""}${m === marked ? ", the key note" : ""}`,
        title: name.replace("/", " or ") + (far ? ", made from the same note an octave away" : ""), onclick: () => blow(m),
      }, name.length > 1 ? "♭/♯" : name);
    }));
}
