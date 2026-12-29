/** The English words that a spell check knows. They are loaded only when a song is open. */
const lines = (text: string): string[] => text.split(/\s+/).filter(Boolean);

export async function wordList(): Promise<{ common: Set<string>; all: Set<string> }> {
  const [common, more] = (await Promise.all([import("../../reader/wordlist/common.txt?raw"), import("../../reader/wordlist/more.txt?raw")])).map((m) => lines(m.default));
  return { common: new Set(common), all: new Set([...common, ...more]) };
}
