/** Reads descriptions aloud with recordings of a natural voice. tools/voice makes them. */
import { cut, type Piece, type VoiceIndex } from "./cut.ts";
import { hushComputer, sayByComputer } from "./speech.ts";
import indexUrl from "../assets/voice/index.json?url";

const FILES = import.meta.glob("../assets/voice/*.mp3", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

let context: AudioContext | null = null;
let index: Promise<VoiceIndex> | null = null;
const files = new Map<number, Promise<AudioBuffer>>();
let sounding: { sources: AudioBufferSourceNode[]; done: () => void } | null = null;
let turn = 0;

async function get(url: string): Promise<Response> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error("The recorded voice could not be loaded.");
  return answer;
}

function recording(file: number): Promise<AudioBuffer> {
  let found = files.get(file);
  if (!found) {
    found = get(FILES[`../assets/voice/${file}.mp3`]).then((r) => r.arrayBuffer()).then((b) => context!.decodeAudioData(b));
    found.catch(() => files.delete(file));
    files.set(file, found);
  }
  return found;
}

/** Fetches what these lines need, so that there is no wait between them. */
export function prepareVoice(lines: string[]): void {
  context ??= new AudioContext();
  index ??= get(indexUrl).then((r) => r.json() as Promise<VoiceIndex>);
  index.then((all) => { for (const line of lines) for (const p of cut(line, all) ?? []) recording(p.file).catch(() => {}); }, () => { index = null; });
}

/** Resolves when the words have been said, or when hush stops them. Words without a recording get the computer's voice. */
export async function say(words: string): Promise<void> {
  const mine = turn;
  prepareVoice([]);
  void context!.resume();
  let pieces: Piece[] | null, sounds: AudioBuffer[];
  try {
    pieces = cut(words, await index!);
    sounds = await Promise.all((pieces ?? []).map((p) => recording(p.file)));
  } catch (error) { console.warn(error); pieces = null; sounds = []; }
  if (mine !== turn) return;
  if (!pieces) return sayByComputer(words);
  let at = context!.currentTime + 0.03;
  const sources = pieces.map((p, i) => {
    const source = context!.createBufferSource();
    source.buffer = sounds[i];
    source.connect(context!.destination);
    // The silence around each recording makes room for the small shift that decoders add.
    source.start(at, Math.max(0, p.start - 0.03), p.length + 0.08);
    at += p.length + p.pause;
    return source;
  });
  if (!sources.length) return;
  await new Promise<void>((done) => {
    sounding = { sources, done };
    sources.at(-1)!.onended = () => { setTimeout(done, 120); };
  });
}

export function hush(): void {
  turn++;
  for (const s of sounding?.sources ?? []) s.stop();
  sounding?.done();
  sounding = null;
  hushComputer();
}
