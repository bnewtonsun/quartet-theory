import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { along, courseOf, cutsOf, type HeldNote } from "../src/slow.ts";

const note = (start: number, end: number, ...sounds: [string, number][]): HeldNote => ({ start, end, sounds: sounds.map(([symbol, at]) => ({ symbol, at })) });
const near = (a: number, b: number, by = 1e-6): void => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const song = [note(0, 1, ["b", -0.08], ["ae", 0], ["d", 0.8]), note(1, 2, ["s", 0.88], ["ih", 1], ["ng", 1.75]), note(2, 2.2, ["m", 2]), note(2.2, 4)];

test("beats fall where the speed puts them, and consonants keep their length", () => {
  for (const speed of [0.5, 0.75, 0.9, 1.25]) {
    const course = courseOf(song, speed, -1, 5);
    for (const n of song) { near(along(course, n.start), n.start / speed); near(along(course, n.end), n.end / speed); }
    near(along(course, 2) - along(course, 1.75), 0.25); // the "ng"
    near(along(course, 1) - along(course, 0.8), 0.2); // the "d" and the "s" after it
    for (let i = 1; i < course.length; i++) assert.ok(course[i][0] > course[i - 1][0] && course[i][1] > course[i - 1][1], "it never goes back");
    for (const at of [-0.5, 0.3, 1.4, 3, 4.7]) near(along(course, along(course, at), true), at);
  }
});

test("a note without a vowel, or too fast to keep its consonants, changes as a whole", () => {
  const course = courseOf(song, 0.5, 0, 5);
  near(along(course, 2.1), 4.2);
  const quick = courseOf([note(0, 0.25, ["ae", 0], ["d", 0.13])], 1.25, 0, 1);
  near(along(quick, 0.125), 0.1);
});

test("a recording is divided where it is quiet", () => {
  const rate = 1000, sound = Float32Array.from({ length: 30 * rate }, (_, i) => (i > 8200 && i < 8300 ? 0 : Math.sin(i)));
  const cuts = cutsOf(sound, rate);
  assert.ok(cuts[1] >= 8200 && cuts[1] <= 8300, String(cuts));
  assert.deepEqual([cuts[0], cuts.at(-1)], [0, 30 * rate]);
  assert.deepEqual(cutsOf(sound.slice(0, 3000), rate), [0, 3000]);
});

test("the Rubber Band Library makes a tone longer and keeps its pitch", async () => {
  const module = await WebAssembly.compile(readFileSync(new URL("../assets/slow.wasm", import.meta.url))), wants: Record<string, Record<string, () => number>> = {};
  for (const i of WebAssembly.Module.imports(module)) (wants[i.module] ??= {})[i.name] = () => 0;
  const x = (await WebAssembly.instantiate(module, wants)).exports as unknown as { memory: WebAssembly.Memory; _initialize(): void; malloc(n: number): number; slow(...n: number[]): number };
  x._initialize();
  const rate = 44100, n = 2 * rate, sound = x.malloc(4 * n), out = x.malloc(8 * n), from = x.malloc(4), to = x.malloc(4);
  new Float32Array(x.memory.buffer, sound, n).set(Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / rate)));
  new Uint32Array(x.memory.buffer, from, 1)[0] = rate;
  new Uint32Array(x.memory.buffer, to, 1)[0] = 2.4 * rate;
  assert.equal(x.slow(sound, n, rate, 2, from, to, 1, out, 2 * n), 2 * n);
  const made = new Float32Array(x.memory.buffer, out, 2 * n);
  let rises = 0;
  for (let i = rate; i < 3 * rate; i++) if (made[i - 1] < 0 && made[i] >= 0) rises++;
  assert.ok(Math.abs(rises - 440) <= 1, `${rises} waves in two seconds`);
});
