/** Slows one piece of a voice down with the Rubber Band Library, away from the page so that the page stays quick. See viewer/slow. */
import file from "../assets/slow.wasm?url";

export interface Order { id: number; sound: Float32Array; rate: number; /** Samples in the piece, and where they go. */ from: number[]; to: number[]; length: number }
export interface Result { id: number; sound?: Float32Array; trouble?: string }
interface Made { memory: WebAssembly.Memory; _initialize(): void; malloc(size: number): number; free(at: number): void; slow(sound: number, length: number, rate: number, ratio: number, from: number, to: number, marks: number, out: number, room: number): number }

const made = (async () => {
  const module = await WebAssembly.compile(await (await fetch(file)).arrayBuffer());
  // It asks for a clock and a place for messages, and needs neither.
  const wants: Record<string, Record<string, () => number>> = {};
  for (const i of WebAssembly.Module.imports(module)) (wants[i.module] ??= {})[i.name] = () => 0;
  const { exports } = await WebAssembly.instantiate(module, wants), ready = exports as unknown as Made;
  ready._initialize();
  return ready;
})();
const page = self as unknown as { onmessage: (event: MessageEvent<Order>) => void; postMessage(result: Result, give?: Transferable[]): void };

page.onmessage = async ({ data: { id, sound, rate, from, to, length } }) => {
  try {
    const x = await made, places: number[] = [];
    const put = (numbers: Float32Array | Uint32Array): number => {
      const at = x.malloc(numbers.byteLength);
      if (!at) throw new Error("There is not enough memory.");
      places.push(at);
      new Uint8Array(x.memory.buffer).set(new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength), at);
      return at;
    };
    const out = new Float32Array(length), room = put(out);
    const got = x.slow(put(sound), sound.length, rate, length / sound.length, put(Uint32Array.from(from)), put(Uint32Array.from(to)), from.length, room, length);
    out.set(new Float32Array(x.memory.buffer, room, Math.min(got, length)));
    for (const at of places) x.free(at);
    page.postMessage({ id, sound: out }, [out.buffer]);
  } catch (error) { page.postMessage({ id, trouble: String(error) }); }
};
