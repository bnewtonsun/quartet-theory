/** Builds small four-part scores for the tests. */

export interface Chord {
  /** Tenor, lead, baritone, bass, such as "C4 A3 F3 F2". "-" is a rest. */
  notes: string;
  quarters?: number;
  lyric?: string;
}

const VOICES = [["P1", "1", "T"], ["P1", "2", "L"], ["P2", "1", "R"], ["P2", "2", "B"]] as const;

/** One chord to a measure. */
export function score(chords: (Chord | string)[], fifths = 0): string {
  const all = chords.map((c) => (typeof c === "string" ? { notes: c } : c));
  const part = (id: string): string => all.map((c, i) => {
    const length = c.quarters ?? 4;
    const voices = VOICES.flatMap(([p, voice, name], v) => {
      if (p !== id) return [];
      const note = c.notes.split(" ")[v];
      const alter = note.split("#").length - 1 - (note.slice(1).split("b").length - 1);
      const body = note === "-" ? "<rest/>" : `<pitch><step>${note[0]}</step><alter>${alter}</alter><octave>${note.at(-1)}</octave></pitch>`;
      const lyric = c.lyric && name === "L" ? `<lyric><text>${c.lyric}</text></lyric>` : "";
      return [`<note id="n${i + 1}${name}">${body}<duration>${length}</duration><voice>${voice}</voice>${lyric}</note>`];
    });
    const attributes = i ? "" : `<attributes><divisions>1</divisions><key><fifths>${fifths}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>`;
    return `<measure number="${i + 1}" id="m${i + 1}">${attributes}${voices.join(`<backup><duration>${length}</duration></backup>`)}</measure>`;
  }).join("");
  return `<?xml version="1.0"?><score-partwise version="4.0"><part-list/><part id="P1">${part("P1")}</part><part id="P2">${part("P2")}</part></score-partwise>`;
}
