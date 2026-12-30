/** The one place where the subsystems meet. They do not know about each other. */
import { analyze, checkVoicing, CHORD_TYPES, dissonance, firstPitch, isChordName, KINDS_OF_CHORD, levelsBy, partNotes, rangesOf, songForm } from "@barbershop-chords/analyzer";
import { mountViewer } from "@barbershop-chords/viewer";
import versions from "../changes.json";
import { answerClaude, connectClaude, songFiles as filesForClaude } from "./assistant.ts";
import { checkPages } from "./checker.ts";
import { desktop } from "./desktop.ts";
import { findSongs, readPages } from "./reader.ts";
import { songFiles } from "./songfile.ts";
import { learningTracks, singSongs } from "./vocals.ts";
import { wordList } from "./words.ts";

const viewer = mountViewer(document.getElementById("app")!, {
  analyze,
  firstPitch: (analysis, voices, key) => firstPitch(analysis as Parameters<typeof firstPitch>[0], voices, key),
  partNotes: (analysis, voices, held, doubtful) => partNotes(analysis as Parameters<typeof partNotes>[0], voices, held, doubtful),
  songForm,
  chordKinds: { all: KINDS_OF_CHORD, levels: levelsBy },
  dissonance,
  readPages,
  findSongs,
  checkPages,
  wordList,
  singSongs,
  learningTracks,
  connectClaude,
  songFiles: filesForClaude,
  voicing: { check: (analysis, voices, usual) => checkVoicing(analysis as Parameters<typeof checkVoicing>[0], voices, new Map(Object.entries(usual))), ranges: (analysis) => Object.fromEntries(rangesOf(analysis as Parameters<typeof rangesOf>[0])) },
  ...(desktop ? { save: desktop.save, ...(songFiles ? { songFileWindows: songFiles } : {}) } : {}),
  chordNames: { types: CHORD_TYPES, known: isChordName },
  pdfAssets: new URL("pdfjs/", document.baseURI).href,
  versions,
  async version() {
    const found = await fetch("/api/app").then((a) => a.ok ? a.json() : null) as { build?: string } | null;
    return found?.build ?? null;
  },
  review: {
    async available() { return (await fetch("/api/app").then((a) => a.ok ? a.json() : null) as { store?: boolean } | null)?.store ?? false; },
    async open() { if (!(await fetch("/api/vocals/open/review", { method: "POST" })).ok) throw new Error("The Store did not open."); },
  },
  async licenses() {
    const answer = await fetch(new URL("licenses.txt", document.baseURI));
    if (!answer.ok) throw new Error("There is no list of licenses.");
    return answer.text();
  },
});

desktop?.onOpen(({ files, song }) => void viewer.open(files, song));
void answerClaude(viewer);
