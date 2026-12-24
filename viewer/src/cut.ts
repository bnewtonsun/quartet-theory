/** Cuts sentences into the phrases that the recorded voice has. */

/** Words, then the file, where it starts and how long it is. A comma at the end marks a phrase that leads on. */
export type VoiceIndex = Record<string, [file: number, start: number, length: number]>;
export interface Piece { file: number; start: number; length: number; /** Seconds of silence after it. */ pause: number }

const PAUSES: Record<string, number> = { ",": 0.12, ":": 0.32, ".": 0.4 };
const LONGEST = 24;

/** Null when some of the words have not been recorded. */
export function cut(text: string, index: VoiceIndex): Piece[] | null {
  const words = text.replace(/\bA\.(?=[ :,])/g, "A").replace(/[-–]/g, " ").split(/\s+/).map((w) => ({ word: w.toLowerCase().replace(/[^a-z']/g, ""), mark: /[,.:]/.exec(w.slice(-2))?.[0] ?? "" })).filter((w) => w.word);
  // The fewest pieces sound best, so work back from the end and keep the shortest way to finish from each word.
  const best: (Piece[] | null)[] = Array(words.length + 1).fill(null);
  best[words.length] = [];
  for (let i = words.length - 1; i >= 0; i--) {
    let key = "";
    for (let j = i; j < Math.min(words.length, i + LONGEST); j++) {
      key += (key && " ") + words[j].word;
      const mark = words[j].mark, rest = best[j + 1], ends = mark === "." || mark === ":" || j === words.length - 1;
      const found = ends ? index[key] ?? index[`${key},`] : index[`${key},`] ?? index[key];
      if (found && rest && (!best[i] || rest.length + 1 < best[i]!.length)) best[i] = [{ file: found[0], start: found[1], length: found[2], pause: PAUSES[mark] ?? 0.02 }, ...rest];
      if (mark === "." || mark === ":") break;
    }
  }
  return best[0];
}
