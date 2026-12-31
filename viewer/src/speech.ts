/** Words for reading aloud, and the voice built into the browser for whatever has not been recorded. */
import type { Chord, Member } from "./contract.ts";
import { degreeName, midiOf, parsePitch, spokenPitch } from "./pitch.ts";

const synth = (): SpeechSynthesis | null => (typeof speechSynthesis === "undefined" ? null : speechSynthesis);

/** Resolves when the words have been said. Where there is no voice, it waits as long as reading them would take. */
export function sayByComputer(words: string): Promise<void> {
  const pause = words.split(/\s+/).length * 0.33 * 1000 + 400;
  // Some browsers also offer voices that send the words to a server. About promises that nothing is sent.
  const voices = (synth()?.getVoices() ?? []).filter((v) => v.localService);
  return new Promise((resolve) => {
    if (!voices.length) { setTimeout(resolve, pause); return; }
    const line = new SpeechSynthesisUtterance(words);
    line.lang = "en-US";
    line.voice = voices.find((v) => v.default && v.lang.startsWith("en")) ?? voices.find((v) => v.lang.startsWith("en")) ?? null;
    line.onend = line.onerror = () => resolve();
    setTimeout(resolve, pause * 3);
    synth()!.speak(line);
  });
}

export const hushComputer = (): void => synth()?.cancel();

/** Chrome fills its list of voices only after it is first asked for. */
export const wakeVoices = (): void => { synth()?.getVoices(); };

const TYPES: Record<string, string> = {
  sus2: "suspended second", "69": "sixth ninth", maj9: "major ninth", m9: "minor ninth", madd9: "minor added ninth", mmaj7: "minor major seventh",
  "7b9": "seventh flat nine", "7#9": "seventh sharp nine",
  m7b5: "half-diminished seventh", maj7: "major seventh", dim7: "diminished seventh", aug7: "augmented seventh", "7sus4": "seventh suspended fourth", add9: "added ninth", sus4: "suspended fourth",
  "7b5": "seventh flat five", dim: "diminished", aug: "augmented", m7: "minor seventh", m6: "minor sixth", m: "minor", "13": "thirteenth", "9": "ninth", "7": "seventh", "6": "sixth",
};
const CHORD = new RegExp(`\\b([A-G](?:#{1,2}|b{1,2})?)(${Object.keys(TYPES).join("|")})?(?![\\w#])`, "g");

/** Chord names inside a sentence, as words: "Gb7" becomes "G flat seventh". */
export const speakable = (sentence: string): string =>
  sentence.replace(CHORD, (name, root: string, type?: string) => (name === "A" ? name : spokenPitch(root).replace(/\.$/, "") + (type ? ` ${TYPES[type]}` : "")));

export const spokenChord = (c: Chord): string => (c.root === null ? "No chord" : c.name === "A" ? "A major" : speakable(c.name));

/** From the lowest note up, as a chord is built. */
export const fromBelow = (c: Chord): Member[] => [...c.members].sort((a, b) => midiOf(parsePitch(a.printed)) - midiOf(parsePitch(b.printed)));

export const spokenMember = (m: Member, singer: string): string => `${singer}: ${speakable(m.spelled.slice(0, -1))} is ${m.degree === "non-chord" ? "outside the chord" : `the ${degreeName(m.degree)}`}.`;

/** What the chord does, which is the last sentence of its explanation. The rest repeats what has been read out by then. */
export function spokenRole(c: Chord): string {
  const last = c.explanation.match(/[^.]+\.\s*$/)?.[0].trim() ?? "";
  return /^Nobody|^The \w+'s printed| has (the|a|an) /.test(last) ? "" : speakable(last);
}

/** Everything that "Explain aloud" says about a chord. */
export const explanationOf = (c: Chord, nameOf: (voice: string) => string): string[] =>
  [`${spokenChord(c)}.`, ...fromBelow(c).map((m) => spokenMember(m, nameOf(m.voice))), spokenRole(c), speakable(c.balance ?? "")].filter(Boolean);
