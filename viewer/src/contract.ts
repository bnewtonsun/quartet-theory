/** The parts of contract/schemas that the viewer uses. */

export interface VoiceName { id: string; name: string; part: string; voice: string }

/** `typed` is only set while the song is open: a person typed this text, so it is not what the page shows. */
export interface PageText { role: string; text: string; confidence: number; page?: number; box?: Box; typed?: boolean }

/** x, y, width, height as fractions of the page. */
export type Box = [number, number, number, number];

export interface NoteReading {
  confidence: { pitch: number; rhythm: number; voice: number; lyric?: number };
  page?: number;
  box?: Box;
  alternatives?: { confidence: number; pitch?: string; duration?: string; voice?: string }[];
}

export interface Issue { kind: string; noteIds: string[]; message: string; measureId?: string }

export interface Reading {
  contractVersion: string;
  scoreSha256: string;
  reader: { name: string; version: string };
  source: { fileName: string; kind: string; pageCount: number };
  voices: VoiceName[];
  text: PageText[];
  notes: Record<string, NoteReading>;
  issues: Issue[];
  /** Dashed lines on the page that lead the melody from a note to another singer's. */
  melodyLines?: { from: string; to: string; /** Where the line is, in two pieces when it runs over the end of a system. x and y are fractions of the page. */ printed?: { page: number; from: [number, number]; to: [number, number] }[] }[];
}

export interface KeyEntry { measureId: string; offset: string; tonic: string; mode: string; confidence: number; matchesPrinted: boolean; fifthsFromC?: number }

export interface Member { noteId: string; voice: string; degree: string; printed: string; spelled: string; nonChordKind?: string;
  /** Decibels compared with full volume. The loudest note of a chord has 0, unless a person made it softer. */
  level?: number }

export interface Chord {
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
  /** Why the levels are as they are. Left out when a person chose them. */
  balance?: string;
  /** Whose levels these are, when a person chose them: for this chord, or for every chord of its kind. */
  balanceFrom?: "chord" | "kind";
  keyIndex?: number;
  fifthsFromC?: number;
  motion?: { toChordId: string; steps: number; kind: string };
  /** The edit that gave this name. */
  fromCorrection?: string;
  standsFor?: { name: string; root: string; fifthsFromC: number; relation: string };
}

export interface Progression { id: string; kind: string; name: string; chordIds: string[]; confidence: number; explanation: string }

/** From here on this singer has the melody. `source` is what says so: habit, a line on the page, the notes and words, or a person. */
export interface MelodyTurn { measureId: string; offset: string; voice: string; source: "usual" | "printed" | "heard" | "person"; fromCorrection?: string }

export interface Analysis {
  contractVersion: string;
  scoreSha256: string;
  analyzer: { name: string; version: string };
  keys: KeyEntry[];
  chords: Chord[];
  suspectNotes: { noteId: string; reason: string; suggestedPitch?: string }[];
  progressions?: Progression[];
  melody?: MelodyTurn[];
}

export interface Edit {
  id: string;
  op: "confirm" | "set" | "insert" | "delete" | "reject";
  /** Edits with the same group stand together, and are applied, answered and undone as one. */
  group?: string;
  /** The proposal that a person accepts or turns down with this: its group, or its id when it has none. */
  answers?: string;
  noteId?: string;
  /** Used before version 0.4, when chord names were tied to a chord's id. */
  chordId?: string;
  /** A place in the corrected score, for an insert, a chord name, a key, signs or a mark. Quarter notes from the start of the measure. */
  at?: { measureId: string; offset: string };
  duration?: string;
  /** The singer of an inserted note. */
  voice?: string;
  field?: "pitch" | "duration" | "voice" | "lyric" | "tie" | "chord-name" | "key" | "signs" | "mark" | "melody" | "key-signature" | "title" | "arranger";
  /** For a lyric: the verse, when it is not the first. */
  verse?: number;
  before?: string;
  after?: string;
  /** `through` names the assistant that made a person's edit because the person asked for it. */
  by?: { kind: "person" | "ai"; name?: string; through?: string };
  status?: "applied" | "proposed" | "undone";
  confidence?: number;
  reason?: string;
}

/** `transpose` is how many half steps the song is moved from the key of the page. Everything else in the file is in the key of the page. */
export interface Corrections { contractVersion: string; scoreSha256: string; transpose?: number; edits: Edit[] }

const DETAILS = ["key-signature", "title", "arranger"];
/** A project that uses nothing new stays readable for programs that only know the version before. */
export const correctionsVersion = (edits: Edit[], transpose = 0): string => (edits.some((e) => DETAILS.includes(e.field ?? "")) ? "0.35" : edits.some((e) => e.field === "melody") ? "0.29" : transpose ? "0.24" : edits.some((e) => e.by?.through !== undefined) ? "0.22" : "0.12");

export async function sha256(data: string | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data.slice());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
