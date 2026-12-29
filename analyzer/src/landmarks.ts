/**
 * The places where a singer gains most from knowing what comes: larger steps while the chord changes, tritones,
 * one note held through many chords, the first note in a new key, and notes a half step from another singer's.
 *
 * Why these: Liz Garnett (helpingyouharmonise.com, "Am I Arranging in Tune?") finds leaps easier to tune within one chord than
 * across a change, and warns of long rows of one note. Carole Prietto's "Arranging Barbershop Harmony" names tritones, and moves
 * the tenor by small steps. Fine, Berry and Rosner (Psychology of Music, 2006) saw more wrong notes where melody or harmony was
 * unexpected. Garnett also writes about notes a half step apart ("Interval Class and Vocal Style"). Nobody has measured how these
 * compare, so the numbers below are this project's own estimates.
 *
 * A message says where the notes go, `why` says why it is listed, and `tip` what to do. None ever says that a place is hard. Singers
 * who expect trouble are more likely to have it.
 */
import type { Analysis, ChordEntry, KeyEntry } from "./analyze.ts";
import { degreeName } from "./explain.ts";
import { leap } from "./first-pitch.ts";
import type { VoiceName } from "./musicxml.ts";
import { midi, parsePitch } from "./pitch.ts";

export interface Landmark {
  kind: "move" | "hold" | "key" | "clash";
  /** The notes it is about, in order. */
  noteIds: string[];
  /** Its first and last measure, and those of the same thing later in the song. */
  from: string;
  to: string;
  again: { from: string; to: string }[];
  message: string;
  /** Why it is worth knowing. */
  why: string;
  /** What to do there. Only advice that a named expert has published: see `TIPS`. */
  tip: string;
}

export interface PartNotes {
  voice: string;
  lowest: string;
  highest: string;
  /** Four fifths of the singing lies between these two. */
  low: string;
  high: string;
  landmarks: Landmark[];
}

/** From this many points on, a step is a landmark. Each half step is a point, and these are added. */
const ENOUGH = 12;
const CHORD_CHANGES = 4, TRITONE = 6;
/** The tenor mostly moves by small steps, and the bass is used to larger ones. */
const USED_TO: Record<string, number> = { tenor: 2, bass: -2 };
/** Smaller steps than a fourth are never counted. An octave is as easy to hear as a fifth. */
const SMALL = 5, OCTAVE = 7;
/** This many times the same note in a row. */
const ROW = 8;

/** In our words. A new tip needs a source here, in viewer/src/about.ts and in app/licenses/credits.txt. */
const TIPS: Record<Landmark["kind"], string> = {
  // Barbershop Harmony Society, "Directing a Barbershop Chorus", 7.1: singing in tune is based on hearing inwardly.
  // Timothy Chenette, "Foundations of Aural Skills", Pitch Accuracy: for a leap, find the notes in your head or aloud first.
  move: "Hear the new note in your head before you sing it.",
  // Jim Henry, "I Love to Ring 'Em": each repeated note an onion skin higher.
  hold: "Sing each one an onion skin higher than the one before.",
  // Chenette, Performing Modulation: sing or imagine a note or two of the new key.
  key: "Imagine a note or two of the new key before you come in.",
  // Liz Garnett, "Interval Class and Vocal Style": half steps buzz, and need a lighter touch.
  clash: "Sing it with a light touch.",
};

interface Sung { ids: string[]; pitch: string; height: number; first: ChordEntry; last: ChordEntry; degree: string; length: number; afterRest: boolean; /** Whether the reader is sure of this note, and of the whole chord it begins in. */ sure: boolean; chordSure: boolean }

const lengthOf = (duration: string): number => { const [a, b = "1"] = duration.split("/"); return Number(a) / Number(b); };

/** `held` names the notes that only go on with the note tied before them. What depends on a `doubtful` note is left out, since it may be misread. */
export function partNotes(analysis: Analysis, voices: VoiceName[], held: Set<string> = new Set(), doubtful: Set<string> = new Set()): PartNotes[] {
  return voices.flatMap((v) => {
    const line = lineOf(analysis.chords, v.id, held, doubtful);
    return line.length ? [{ voice: v.id, ...rangeOf(line), landmarks: landmarksOf(analysis, line, USED_TO[v.name.toLowerCase()] ?? 0, clashesOf(analysis.chords, v.id, voices, doubtful)) }] : [];
  });
}

function lineOf(chords: ChordEntry[], voice: string, held: Set<string>, doubtful: Set<string>): Sung[] {
  const line: Sung[] = [];
  let rested = false;
  for (const c of chords) {
    const m = c.members.find((x) => x.voice === voice), before = line.at(-1);
    if (!m) { rested = true; continue; }
    if (before && !rested && (before.ids.at(-1) === m.noteId || held.has(m.noteId) && before.pitch === m.printed)) {
      if (before.ids.at(-1) !== m.noteId) before.ids.push(m.noteId);
      before.last = c;
      before.length += lengthOf(c.duration);
      continue;
    }
    line.push({ ids: [m.noteId], pitch: m.printed, height: midi(parsePitch(m.printed)), first: c, last: c, degree: m.degree, length: lengthOf(c.duration), afterRest: rested, sure: !doubtful.has(m.noteId), chordSure: !c.members.some((x) => doubtful.has(x.noteId)) });
    rested = false;
  }
  return line;
}

/** Whether the harmony is a new one, and not the same chord with a note added, such as G7 after G. */
function moves(from: ChordEntry, to: ChordEntry): boolean {
  const sounds = (c: ChordEntry): number[] => c.members.map((m) => midi(parsePitch(m.printed)) % 12), before = new Set(sounds(from));
  return from.root !== to.root || new Set(sounds(to).filter((x) => !before.has(x))).size > 1;
}

interface Clash { noteIds: string[]; from: string; to: string; same: string; at: number; message: string }

/** Where another singer is a half step away, once for each pair of notes that sound together. */
function clashesOf(chords: ChordEntry[], voice: string, voices: VoiceName[], doubtful: Set<string>): Clash[] {
  const found = new Map<string, Clash>();
  chords.forEach((c, at) => {
    const mine = c.members.find((m) => m.voice === voice);
    if (!mine || doubtful.has(mine.noteId)) return;
    for (const other of c.members) {
      const apart = midi(parsePitch(other.printed)) - midi(parsePitch(mine.printed)), pair = `${mine.noteId}/${other.noteId}`;
      if (Math.abs(apart) !== 1 || doubtful.has(other.noteId)) continue;
      const before = found.get(pair);
      if (before) { before.to = c.measureId; continue; }
      const name = voices.find((v) => v.id === other.voice)?.name.toLowerCase() ?? other.voice;
      found.set(pair, { noteIds: [mine.noteId, other.noteId], from: c.measureId, to: c.measureId, at, same: `${mine.printed}/${other.voice}/${other.printed}`,
        message: `Your ${mine.printed} is a half step ${apart > 0 ? "below" : "above"} the ${name}'s ${other.printed}.` });
    }
  });
  return [...found.values()];
}

function rangeOf(line: Sung[]): Omit<PartNotes, "voice" | "landmarks"> {
  const sorted = [...line].sort((a, b) => a.height - b.height), all = line.reduce((sum, n) => sum + n.length, 0);
  const at = (share: number): string => { let sum = 0; return sorted.find((n) => (sum += n.length) >= share * all - 1e-9)!.pitch; };
  return { lowest: sorted[0].pitch, highest: sorted.at(-1)!.pitch, low: at(0.1), high: at(0.9) };
}

function whyMove(from: Sung, to: Sung, changes: boolean): string {
  const steps = Math.abs(to.height - from.height), size = steps === 6 ? "a tritone, exactly half an octave" : leap(parsePitch(from.pitch), parsePitch(to.pitch)).interval;
  return `This step is ${size}${changes ? `, and the chord changes with it${from.last.root && to.first.root && from.last.name !== to.first.name ? ` from ${from.last.name} to ${to.first.name}` : ""}` : ""}.`;
}

function landmarksOf(analysis: Analysis, line: Sung[], usedTo: number, clashes: Clash[]): Landmark[] {
  /** Every landmark with what makes two of them the same. */
  const found: (Omit<Landmark, "again" | "tip"> & { same: string; at: number })[] = [];
  const add = (kind: Landmark["kind"], notes: Sung[], same: string, message: string, why: string): void => {
    if (notes.every((n) => n.sure) && (kind === "hold" || notes.at(-1)!.chordSure)) found.push({ kind, noteIds: notes.flatMap((n) => n.ids), from: notes[0].last.measureId, to: notes.at(-1)!.first.measureId, message, why, same: `${kind}/${same}`, at: analysis.chords.indexOf(notes[0].last) });
  };
  const place = (n: Sung): string => (n.first.root === null || n.degree === "non-chord" ? "" : `, the ${degreeName(n.degree)} of ${n.first.name}`);

  const newKey = new Set<Sung>();
  analysis.keys.slice(1).forEach((key: KeyEntry, i) => {
    const n = line.find((x) => (x.first.keyIndex ?? 0) >= i + 1);
    if (!n || (n.first.keyIndex ?? 0) !== i + 1) return;
    newKey.add(n);
    add("key", [n], `${i}`, `The key is now ${key.tonic} ${key.mode}. You ${n.afterRest ? "come in" : "begin it"} on ${n.pitch}${place(n)}.`,
      `From here on ${key.tonic} is home.`);
  });

  line.forEach((n, i) => {
    const b = line[i - 1];
    if (!b || newKey.has(n)) return;
    const steps = Math.abs(n.height - b.height), changes = moves(b.last, n.first);
    if (steps < SMALL) return;
    const points = (steps === 12 ? OCTAVE : steps) + (changes ? CHORD_CHANGES : 0) + (steps === 6 ? TRITONE : 0) + usedTo;
    if (points >= ENOUGH) add("move", [b, n], `${n.height - b.height}/${b.degree}/${n.degree}`, `${n.height > b.height ? "Up" : "Down"} from ${b.pitch} to ${n.pitch}${place(n)}.`, whyMove(b, n, changes));
  });

  for (let i = 0; i < line.length;) {
    let to = i;
    while (line[to + 1]?.height === line[i].height) to++;
    const row = line.slice(i, to + 1), roots = new Set(row.map((n) => n.first.root));
    if (row.length >= ROW) add("hold", row, `${row.length}/${row[0].degree}`, `${row[0].pitch} stays for ${row.length} notes${roots.size > 1 ? " while the chords move around it" : ""}. `.replace(/ $/, ""),
      roots.size > 1 ? "The same note has a new place in each chord." : "One note comes many times in a row.");
    i = to + 1;
  }

  for (const { same, ...c } of clashes) found.push({ kind: "clash", ...c, same: `clash/${same}`, why: "Two notes this close buzz against each other." });

  const out = new Map<string, Landmark>();
  for (const { same, at: _, ...mark } of found.sort((a, b) => a.at - b.at)) {
    const first = out.get(same);
    if (first) first.again.push({ from: mark.from, to: mark.to }); else out.set(same, { ...mark, tip: TIPS[mark.kind], again: [] });
  }
  return [...out.values()];
}
