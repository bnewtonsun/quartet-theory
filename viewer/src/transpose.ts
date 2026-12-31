/** Moves a whole song to another key. The files keep the key of the page, and only the number of half steps is saved.
 *  contract/README.md has the rules under "Transposing". contract/transpose.py follows the same ones. */
import type { Edit } from "./contract.ts";
import { respellMeasure, SIGNS } from "./accidentals.ts";
import { correctSignatures } from "./signature.ts";
import { type Pitch, parsePitch, pitchName } from "./pitch.ts";
import type { Project } from "./project.ts";
import { readScore } from "./score.ts";
import { child, drop, insertBefore, kids, make, num, parseXml, text, toXml } from "./xml.ts";

/** The furthest that a song can be moved, in half steps. */
export const FURTHEST = 12;
/** A key signature with more sharps or flats than this gives way to the other spelling of the same key. */
const MOST = 6;
const LINE = "FCGDAEB", LETTERS = "CDEFGAB";
const mod = (a: number, b: number): number => ((a % b) + b) % b;

export interface Shift {
  semitones: number;
  /** For each measure, how many steps every name moves on the line of fifths. With the half steps, this gives the letters too. */
  fifths: number[];
  /** The places of the measures in `fifths`, by their ids. */
  places: Map<string, number>;
}

/** The key signatures that hold in each measure of a part, in sharps, or in flats below 0. The first one is where it begins. */
function signatures(part: Element | undefined): number[][] {
  let now = 0;
  return (part ? kids(part, "measure") : []).map((m) => {
    const all: number[] = [];
    let sung = false;
    for (const el of kids(m)) {
      if (["note", "backup", "forward"].includes(el.tagName) && !sung) { sung = true; all.push(now); }
      if (el.tagName === "attributes") for (const k of kids(el, "key")) if (child(k, "fifths")) { now = num(child(k, "fifths")); if (sung) all.push(now); }
    }
    return sung ? all : [now];
  });
}

/** Works out one interval for the song, in letters and half steps. Only where a key signature would need more than six sharps or flats
 *  does that whole section take the other spelling. */
export function shiftOf(xml: string, semitones: number): Shift {
  const part: Element | undefined = kids(parseXml(xml).documentElement, "part")[0], keys = signatures(part), up = mod(semitones * 7, 12);
  const furthest = (now: number[], by: number): number => Math.max(...now.map((k) => Math.abs(k + by)));
  // An octave changes no name. Otherwise there are two spellings, such as C sharp and D flat, and the simpler one for the song is taken.
  const cost = (by: number): [number, number] => [keys.filter((now) => furthest(now, by) > MOST).length, keys.reduce((sum, now) => sum + Math.abs(now[0] + by), 0)];
  const [sharp, flat] = [cost(up), cost(up - 12)], whole = up === 0 ? 0 : sharp[0] < flat[0] || sharp[0] === flat[0] && sharp[1] < flat[1] ? up : up - 12;
  const fifths = keys.map((now) => {
    if (!whole || furthest(now, whole) <= MOST) return whole;
    return [whole, whole - 12, whole + 12].reduce((best, by) => (furthest(now, by) < furthest(now, best) ? by : best));
  });
  return { semitones, fifths, places: new Map((part ? kids(part, "measure") : []).map((m, i) => [m.getAttribute("id") ?? "", i])) };
}

const fifthsAt = (shift: Shift, measureId: string | undefined): number => shift.fifths[shift.places.get(measureId ?? "") ?? 0] ?? 0;

/** A letter with its sharps or flats, moved on the line of fifths. */
function moveName(step: string, alter: number, fifths: number): { step: string; alter: number } {
  let at = LINE.indexOf(step) - 1 + 7 * alter + fifths;
  // There is no sign for three sharps or flats.
  if (at > 19) at -= 12;
  if (at < -15) at += 12;
  return { step: LINE[mod(at + 1, 7)], alter: Math.floor((at + 1) / 7) };
}

/** Moves a pitch by an interval, so that its letter moves as far as every other letter: B3 up a whole step is C#4 and never Db4. */
export function movePitch(p: Pitch, fifths: number, semitones: number): Pitch {
  const { step, alter } = moveName(p.step, p.alter, fifths), sound = (s: string): number => [0, 2, 4, 5, 7, 9, 11][LETTERS.indexOf(s)];
  return { step, alter, octave: Math.round((12 * p.octave + sound(p.step) + p.alter + semitones - sound(step) - alter) / 12) };
}

const SIGN = ["bb", "b", "", "#", "##"], NAME = /^([A-G])(##?|bb?)?/;
/** How far each kind of scale is from the signature of the major scale on the same note. */
const SCALES: Record<string, number> = { lydian: 1, major: 0, mixolydian: -1, dorian: -2, minor: -3, phrygian: -4, locrian: -5 };

/** Moves the first letter of a name. Past `least` or `most` on the line of fifths, it takes its other spelling. */
function moveRoot(name: string, fifths: number, least: number, most: number): string {
  return name.replace(NAME, (_, letter: string, sign = "") => {
    let at = LINE.indexOf(letter) - 1 + 7 * (SIGN.indexOf(sign) - 2) + fifths;
    while (at > most) at -= 12;
    while (at < least) at += 12;
    return LINE[mod(at + 1, 7)] + SIGN[Math.floor((at + 1) / 7) + 2];
  });
}
/** Moves the name of a chord, such as "Bb7". A root never gets a double sharp or flat, and every note of the chord can be written. */
export const moveChord = (name: string, fifths: number): string => (/^[A-G][#b]*(dim|aug)/.test(name) ? moveRoot(name, fifths, -6, 11) : moveRoot(name, fifths, -8, 12));
/** Moves the name of a key, such as "F# minor". Its signature never has more than seven sharps or flats. */
export function moveKey(name: string, fifths: number): string {
  const scale = SCALES[name.split(" ")[1]] ?? 0;
  return moveRoot(name, fifths, -7 - scale, 7 - scale);
}

export function transposeXml(xml: string, shift: Shift): string {
  const doc = parseXml(xml);
  for (const part of kids(doc.documentElement, "part")) {
    const measures = kids(part, "measure"), lines = new Set(measures.flatMap((m) => kids(m, "note")).filter((n) => child(n, "pitch")).map((n) => `${text(child(n, "staff"))}/${text(child(n, "voice"))}`));
    // The direction of a stem says who sings where two share a staff. Alone on a staff, it follows from the place of the note, which is new.
    const alone = new Set([...lines].map((l) => l.split("/")[0]).filter((staff) => [...lines].filter((l) => l.startsWith(`${staff}/`)).length === 1));
    let was = 0, written = 0;
    measures.forEach((m, i) => {
      const fifths = shift.fifths[i] ?? shift.fifths.at(-1) ?? 0;
      let begun = false;
      const begin = (): void => {
        if (begun) return;
        begun = true;
        if (was + fifths === written) return;
        // Where the spelling changes, or where the page has no key signature because it has no sharps and flats.
        const key = make(doc, "key");
        key.appendChild(make(doc, "fifths", String(was + fifths)));
        let into = kids(m, "attributes")[0];
        if (!into || kids(m).slice(0, kids(m).indexOf(into)).some((x) => ["note", "backup", "forward"].includes(x.tagName))) m.insertBefore(into = make(doc, "attributes"), kids(m).find((x) => x.tagName !== "print") ?? null);
        insertBefore(into, key, ["time", "staves", "part-symbol", "instruments", "clef", "staff-details", "transpose", "directive", "measure-style"]);
        written = was + fifths;
      };
      for (const el of kids(m)) {
        if (el.tagName === "attributes") for (const key of kids(el, "key")) {
          const mark = child(key, "fifths");
          if (!mark) continue;
          was = num(mark);
          mark.textContent = String(written = was + fifths);
          drop(child(key, "cancel"));
        }
        if (["note", "backup", "forward"].includes(el.tagName)) begin();
        if (el.tagName === "harmony") for (const [name, letter, sign] of [["root", "root-step", "root-alter"], ["bass", "bass-step", "bass-alter"]]) {
          const at = child(el, name), step = child(at, letter);
          if (!at || !step) continue;
          const to = moveName(text(step), num(child(at, sign)), fifths);
          step.textContent = to.step;
          drop(child(at, sign));
          if (to.alter) at.insertBefore(make(doc, sign, String(to.alter)), step.nextSibling);
        }
        const p = el.tagName === "note" ? child(el, "pitch") : undefined;
        if (!p) continue;
        const to = movePitch({ step: text(child(p, "step")), alter: num(child(p, "alter")), octave: num(child(p, "octave")) }, fifths, shift.semitones), pitch = make(doc, "pitch");
        pitch.appendChild(make(doc, "step", to.step));
        if (to.alter) pitch.appendChild(make(doc, "alter", String(to.alter)));
        pitch.appendChild(make(doc, "octave", String(to.octave)));
        el.replaceChild(pitch, p);
        // A sign that the page prints as a reminder stays one.
        const sign = child(el, "accidental");
        if (sign) sign.textContent = SIGNS[to.alter];
        if (alone.has(text(child(el, "staff")))) drop(child(el, "stem"));
      }
      begin();
    });
    for (const m of measures) respellMeasure(doc, m, new Set());
  }
  return toXml(doc);
}

const isPitch = (name: string | undefined): name is string => name !== undefined && /^[A-G](#{0,2}|b{0,2})\d$/.test(name);

/** Which measure each edit is about: by its place, by its note, or by the note that an earlier edit has added. */
function placesOf(p: Project, edits: Edit[]): (e: Edit) => string | undefined {
  const score = readScore(p.xml, p.voices), at = new Map(score.notes.map((n) => [n.id, score.measures[n.measure].id]));
  for (const e of edits) if (e.op === "insert" && e.at && e.noteId) at.set(e.noteId, e.at.measureId);
  return (e) => e.at?.measureId ?? at.get(e.noteId ?? "");
}

function moveEdit(e: Edit, fifths: number, semitones: number): Edit {
  // A signature counts sharps, or flats below 0, so it moves by the number of fifths itself.
  if (e.field === "key-signature") return { ...e, before: String(Number(e.before) + fifths), after: String(Number(e.after) + fifths) };
  const pitched = e.field === "pitch" || e.field === undefined && (e.op === "insert" || e.op === "delete"), named = e.field === "chord-name" || e.field === "key";
  if (!pitched && !named) return e;
  const move = (value: string): string => (e.field === "chord-name" ? moveChord(value, fifths) : e.field === "key" ? moveKey(value, fifths) : isPitch(value) ? pitchName(movePitch(parsePitch(value), fifths, semitones)) : value);
  return { ...e, ...(e.before === undefined ? {} : { before: move(e.before) }), ...(e.after === undefined ? {} : { after: move(e.after) }) };
}

/** The song in the key that a person chose, for everything that is shown, played and corrected. The song itself stays as it is. */
export function transposeProject(p: Project): { view: Project; shift: Shift } | null {
  if (!p.transpose) return null;
  // A misread signature is put right first, because the spelling of the new key depends on it.
  const xml = correctSignatures(p.xml, p.edits).xml, shift = shiftOf(xml, p.transpose), place = placesOf(p, p.edits);
  const reading = p.reading && { ...p.reading, notes: Object.fromEntries(Object.entries(p.reading.notes).map(([id, n]) => {
    const where = place({ noteId: id } as Edit);
    return [id, n.alternatives ? { ...n, alternatives: n.alternatives.map((a) => (isPitch(a.pitch) ? { ...a, pitch: pitchName(movePitch(parsePitch(a.pitch), fifthsAt(shift, where), shift.semitones)) } : a)) } : n];
  })) };
  return { shift, view: { ...p, xml: transposeXml(xml, shift), edits: p.edits.map((e) => moveEdit(e, fifthsAt(shift, place(e)), shift.semitones)), reading } };
}

/** Turns edits that were made in the chosen key into edits of the song itself. Those that it has already come back exactly as they were. */
export function editsBack(p: Project, view: Project, shift: Shift, edits: Edit[]): Edit[] {
  const mine = new Map(view.edits.map((e, i) => [e.id, { shown: e, own: p.edits[i] }])), place = placesOf(p, edits);
  return edits.map((e) => {
    const known = mine.get(e.id);
    if (!known || known.shown.before !== e.before || known.shown.after !== e.after || known.shown.field !== e.field) return moveEdit(e, -fifthsAt(shift, place(e)), -shift.semitones);
    const { before: _, after: __, ...rest } = e;
    return { ...rest, ...(known.own.before === undefined ? {} : { before: known.own.before }), ...(known.own.after === undefined ? {} : { after: known.own.after }) };
  });
}

/** The names of keys and chords in one measure, in the chosen key. */
export const keyThere = (shift: Shift, measureId: string, name: string): string => moveKey(name, fifthsAt(shift, measureId));
export const chordThere = (shift: Shift, measureId: string, name: string): string => moveChord(name, fifthsAt(shift, measureId));

/** "up 2 half steps". */
export const howFar = (semitones: number): string => `${semitones > 0 ? "up" : "down"} ${Math.abs(semitones)} half ${Math.abs(semitones) === 1 ? "step" : "steps"}`;
