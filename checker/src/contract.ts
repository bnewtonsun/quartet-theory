/** The parts of contract/schemas that the checker uses. */

export interface VoiceName { id: string; name: string; part: string; voice: string }

/** x, y, width, height as fractions of the page. */
export type Box = [number, number, number, number];

export interface Reading {
  voices: VoiceName[];
  notes: Record<string, { confidence: { pitch: number; rhythm: number; voice: number; lyric?: number }; page?: number; box?: Box }>;
  issues: { kind: string; noteIds: string[]; message: string; measureId?: string }[];
}

export interface Edit {
  id: string;
  op: "confirm" | "set" | "insert" | "delete" | "reject";
  noteId?: string;
  at?: { measureId: string; offset: string };
  duration?: string;
  voice?: string;
  field?: "pitch" | "duration" | "voice" | "lyric" | "tie" | "chord-name" | "key" | "signs" | "mark" | "melody" | "title" | "arranger" | "key-signature";
  /** For a lyric: the verse, when it is not the first. */
  verse?: number;
  before?: string;
  after?: string;
  by?: { kind: "person" | "ai"; name?: string };
  status?: "applied" | "proposed" | "undone";
  confidence?: number;
  reason?: string;
  /** Edits with the same group are one decision. */
  group?: string;
  /** On a person's edits: the proposal they answer, as its group, or its id when it has none. */
  answers?: string;
}

/** Below this the reader itself calls a note doubtful. */
export const DOUBT = 0.85;

export const isApplied = (e: Edit): boolean => (e.status ?? "applied") === "applied";
export const isPerson = (e: Edit): boolean => e.by?.kind !== "ai";
