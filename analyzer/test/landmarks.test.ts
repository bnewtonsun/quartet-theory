/** The landmarks and the range of a part. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, type PartNotes, partNotes } from "../src/index.ts";
import { score } from "./score.ts";

const VOICES = [["T", "Tenor"], ["L", "Lead"], ["R", "Baritone"], ["B", "Bass"]].map(([id, name], i) => ({ id, name, part: i < 2 ? "P1" : "P2", voice: String(i % 2 + 1) }));
type Song = Parameters<typeof score>[0];
async function parts(chords: Song, doubtful: string[] = [], held: string[] = []): Promise<Record<string, PartNotes>> {
  const a = await analyze(score(chords));
  return Object.fromEntries(partNotes(a, VOICES, new Set(held), new Set(doubtful)).map((p) => [p.voice, p]));
}
/** The lead goes from E4 down to F3 while C becomes G7, which is a step of eleven half steps. */
const LEAP = ["G4 E4 C4 C3", "D4 F3 B3 G2"], CALM = ["E4 C4 G3 C3", "F4 D4 G3 B2", "E4 C4 G3 C3"];

test("a large step across a chord change is a landmark, and says where it goes", async () => {
  const { L } = await parts(LEAP);
  assert.deepEqual(L.landmarks, [{ kind: "move", noteIds: ["n1L", "n2L"], from: "m1", to: "m2", again: [], message: "Down from E4 to F3, the flat seventh of G7.",
    why: "This step is a major seventh, and the chord changes with it from C to G7.", tip: "Hear the new note in your head before you sing it." }]);
});

test("small steps, and a larger one within a chord, are not", async () => {
  for (const p of Object.values(await parts(CALM))) assert.deepEqual(p.landmarks, []);
  assert.deepEqual((await parts(["G4 E4 C4 C3", "E4 G3 C4 C3"])).L.landmarks, [], "a sixth within C");
});

test("the same step later is listed once", async () => {
  const { L } = await parts([...LEAP, "E4 E3 C4 C3", ...LEAP]);
  assert.deepEqual(L.landmarks.filter((l) => l.message.startsWith("Down from E4")).map((l) => l.again), [[{ from: "m4", to: "m5" }]]);
});

test("a row of one note counts sung notes, not tied ones", async () => {
  const eight = Array.from({ length: 8 }, (_, i) => (i % 2 ? "F4 D4 G3 B2" : "E4 C4 G3 C3"));
  const hold = (await parts(eight)).R.landmarks;
  assert.equal(hold.length, 1);
  assert.match(hold[0].message, /^G3 stays for 8 notes while the chords move around it\./);
  assert.deepEqual([hold[0].from, hold[0].to], ["m1", "m8"]);
  assert.deepEqual((await parts(eight, [], ["n8R"])).R.landmarks, []);
});

test("nothing rests on a doubtful note, not even one of another singer in the chord", async () => {
  for (const id of ["n1L", "n2L", "n2T"]) assert.deepEqual((await parts(LEAP, [id])).L.landmarks, [], id);
});

test("notes a half step apart are listed for both singers, with the reason", async () => {
  const song = ["E4 C4 G3 C3", "C4 B3 G3 E3", "D4 B3 G3 G2", "C4 B3 G3 E3"], { T, L, R } = await parts(song);
  const clash = (p: PartNotes) => p.landmarks.filter((l) => l.kind === "clash");
  assert.deepEqual(clash(T).map((l) => [l.message, l.noteIds, l.from, l.again]), [["Your C4 is a half step above the lead's B3.", ["n2T", "n2L"], "m2", [{ from: "m4", to: "m4" }]]]);
  assert.equal(clash(L)[0].message, "Your B3 is a half step below the tenor's C4.");
  assert.match(clash(L)[0].why, /buzz/);
  assert.deepEqual(clash(R), []);
  assert.deepEqual(clash((await parts(song, ["n2T", "n4T"])).L), [], "a doubtful note makes no clash");
});

test("every landmark says why it is listed", async () => {
  for (const song of [LEAP, Array.from({ length: 8 }, () => "E4 C4 G3 C3")]) for (const p of Object.values(await parts(song))) for (const l of p.landmarks) for (const words of [l.why, l.tip]) assert.match(words, /\w.*\.$/);
});

test("the range names the ends and where most of the singing lies", async () => {
  const { T } = await parts([{ notes: "C5 E4 G3 C3", quarters: 1 }, ...Array.from({ length: 5 }, () => "G4 E4 C4 C3"), { notes: "E4 C4 G3 C3", quarters: 1 }]);
  assert.deepEqual([T.lowest, T.low, T.high, T.highest], ["E4", "G4", "G4", "C5"]);
});

test("no message calls a place hard", async () => {
  for (const song of [LEAP, [...LEAP, ...CALM, ...LEAP]]) for (const p of Object.values(await parts(song))) for (const l of p.landmarks) assert.doesNotMatch(l.message + l.why + l.tip, /hard|difficult|trouble|tricky|careful|watch out|practi/i);
});

test("a singer without notes is left out", async () => {
  assert.equal("T" in await parts(["- C4 G3 C3", "- D4 G3 B2"]), false);
});
