/** The one place where the subsystems meet. They do not know about each other. */
import { analyze, checkVoicing, CHORD_TYPES, firstPitch, isChordName, rangesOf } from "@barbershop-chords/analyzer";
import { mountViewer } from "@barbershop-chords/viewer";
import versions from "../changes.json";
import { answerClaude, connectClaude, songFiles } from "./assistant.ts";
import { checkPages } from "./checker.ts";
import { desktop } from "./desktop.ts";
import { readPages } from "./reader.ts";
import { learningTracks, singSongs } from "./vocals.ts";

const viewer = mountViewer(document.getElementById("app")!, {
  analyze,
  firstPitch: (analysis, voices, key) => firstPitch(analysis as Parameters<typeof firstPitch>[0], voices, key),
  readPages,
  checkPages,
  singSongs,
  learningTracks,
  connectClaude,
  songFiles,
  voicing: { check: (analysis, voices, usual) => checkVoicing(analysis as Parameters<typeof checkVoicing>[0], voices, new Map(Object.entries(usual))), ranges: (analysis) => Object.fromEntries(rangesOf(analysis as Parameters<typeof rangesOf>[0])) },
  ...(desktop ? { save: desktop.save } : {}),
  chordNames: { types: CHORD_TYPES, known: isChordName },
  pdfAssets: new URL("pdfjs/", document.baseURI).href,
  versions,
  async version() {
    const found = await fetch("/api/app").then((a) => a.ok ? a.json() : null) as { build?: string } | null;
    return found?.build ?? null;
  },
  async licenses() {
    const answer = await fetch(new URL("licenses.txt", document.baseURI));
    if (!answer.ok) throw new Error("There is no list of licenses.");
    return answer.text();
  },
  examples: [{ title: "Aura Lee", about: "A public domain song, arranged for this project and read from a simulated scan", load: async () => {
    const answer = await fetch(new URL("examples/aura-lee.barbershop", document.baseURI));
    if (!answer.ok) throw new Error("The example could not be loaded.");
    return [new File([await answer.arrayBuffer()], "Aura Lee.barbershop")];
  } }],
});

desktop?.onOpen((files) => void viewer.open(files));
void answerClaude(viewer);
