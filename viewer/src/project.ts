/** Opens and saves projects. A project is a zip file, so the music in it can be recovered without the app. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { type Analysis, type Corrections, correctionsVersion, type Edit, type Reading, sha256, type VoiceName } from "./contract.ts";
import { adopt } from "./score.ts";

export const EXTENSION = ".barbershop";

export interface Project {
  name: string;
  /** The score exactly as the reader wrote it. */
  xml: string;
  reading: Reading | null;
  voices: VoiceName[];
  edits: Edit[];
  /** How many half steps the song is shown and played above the key of the page, or below it. Left out, it is in that key. */
  transpose?: number;
  /** The file the person opened: a PDF, or a picture of a page. */
  original: Uint8Array | null;
  /** What other programs keep in the project file. It is saved again as it was. */
  extras: Record<string, Uint8Array>;
  /** Things the person should know about what was opened. */
  notes: string[];
}

/** The pages have to be read into notes first. */
export class NeedsReader extends Error {
  readonly file: string;
  readonly type: string;
  constructor(file: string, type: string) { super("This has not been read into notes yet."); this.file = file; this.type = type; }
}

const starts = (b: Uint8Array, ...with_: number[]): boolean => with_.every((x, i) => b[i] === x);
/** The content type of a page that can be shown and read, or null for any other file. */
export const pageType = (b: Uint8Array): "application/pdf" | "image/png" | "image/jpeg" | null =>
  starts(b, 37, 80, 68, 70) ? "application/pdf" : starts(b, 137, 80, 78, 71) ? "image/png" : starts(b, 255, 216, 255) ? "image/jpeg" : null;
const ENDINGS = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };
const OURS = /^(score\.musicxml|corrections\.json|reading\.json|original\.\w+|corrected\/.*)$/;
const isZip = (b: Uint8Array): boolean => b[0] === 80 && b[1] === 75;

export async function openFiles(files: { name: string; bytes: Uint8Array }[]): Promise<Project> {
  const extras: Project["extras"] = {};
  const all = files.flatMap((f): { name: string; bytes: Uint8Array }[] => {
    if (!isZip(f.bytes)) return [f];
    try {
      const entries = Object.entries(unzipSync(f.bytes)).filter(([n]) => !n.endsWith("/"));
      const saved = entries.some(([n]) => n === "corrections.json");
      if (saved) for (const [n, bytes] of entries) if (!OURS.test(n)) extras[n] = bytes;
      return entries.filter(([n]) => !n.startsWith("corrected/") && !n.startsWith("META-INF") && !(n in extras)).map(([name, bytes]) => ({ name, bytes }));
    } catch { throw new Error(`${f.name} is damaged and cannot be opened.`); }
  });
  const pages = all.find((f) => pageType(f.bytes));
  const json = <T>(name: string): T | null => {
    const f = all.find((x) => x.name.split("/").at(-1) === name);
    if (!f) return null;
    try { return JSON.parse(strFromU8(f.bytes)) as T; } catch { throw new Error(`${name} is damaged and cannot be opened.`); }
  };
  const music = all.find((f) => /\.(musicxml|xml)$/i.test(f.name));
  if (!music) {
    if (pages) throw new NeedsReader(pages.name, pageType(pages.bytes)!);
    throw new Error("No music was found. Open a PDF, a project or a MusicXML file.");
  }
  let original = decode(music.bytes);
  const notes: string[] = [];
  let hash = await sha256(original);
  let reading = json<Reading>("reading.json");
  const corrections = json<Corrections>("corrections.json");
  // The first reader for Windows changed the line ends after taking the hash. The music is the same.
  const plain = original.replaceAll("\r\n", "\n"), plainHash = plain === original ? hash : await sha256(plain);
  if (hash !== plainHash && [reading, corrections].some((x) => x?.scoreSha256 === plainHash)) [original, hash] = [plain, plainHash];
  if (reading && reading.scoreSha256 !== hash) { reading = null; notes.push("This file and its list of doubtful notes do not belong together, so no doubtful notes are marked. You can still fix any note: click it and choose Fix."); }
  if (corrections && corrections.scoreSha256 !== hash) notes.push("The saved corrections were made for another version of this music, so they were left out.");
  const edits = corrections?.scoreSha256 === hash ? corrections.edits : [];
  const moved = corrections?.scoreSha256 === hash ? corrections.transpose : undefined, transpose = moved && Number.isInteger(moved) && Math.abs(moved) <= 12 ? moved : undefined;
  const { xml, voices } = reading ? { xml: original, voices: reading.voices } : adopt(original);
  const main = files.find((f) => !/\.json$/i.test(f.name)) ?? files[0];
  const name = (/^score\.(musicxml|xml)$/i.test(main.name) && reading ? reading.source.fileName : main.name).replace(/\.\w+$/, "");
  return { name, xml, reading, voices, edits, ...(transpose ? { transpose } : {}), original: pages?.bytes ?? null, extras, notes };
}

/** MusicXML may be UTF-16, which some notation programs still write. */
function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

/** `p` is the song in the key of the page. `correctedXml` and `analysis` are in the key that the person chose.
 *  The corrected score and its analysis are stored beside the original, for programs that only want the result. */
export async function saveProject(p: Project, correctedXml: string, analysis: Analysis): Promise<Uint8Array<ArrayBuffer>> {
  const corrections: Corrections = { contractVersion: correctionsVersion(p.edits, p.transpose), scoreSha256: await sha256(p.xml), ...(p.transpose ? { transpose: p.transpose } : {}), edits: p.edits };
  const pack = (value: unknown): Uint8Array => strToU8(`${JSON.stringify(value, null, 1)}\n`);
  return zipSync({
    // Compressing sound again takes long and saves nothing.
    ...Object.fromEntries(Object.entries(p.extras).map(([name, bytes]) => [name, /\.(mp3|flac|wav|ogg|m4a)$/i.test(name) ? [bytes, { level: 0 as const }] as [Uint8Array, { level: 0 }] : bytes])),
    "score.musicxml": strToU8(p.xml),
    "corrections.json": pack(corrections),
    ...(p.reading ? { "reading.json": pack(p.reading) } : {}),
    ...(p.original ? { [`original.${ENDINGS[pageType(p.original) ?? "application/pdf"]}`]: [p.original, { level: 0 as const }] as [Uint8Array, { level: 0 }] } : {}),
    "corrected/score.musicxml": strToU8(correctedXml),
    "corrected/analysis.json": pack(analysis),
  }) as Uint8Array<ArrayBuffer>;
}
