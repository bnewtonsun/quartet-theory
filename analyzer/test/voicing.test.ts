import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, checkVoicing, rangesOf, type VoiceName } from "../src/index.ts";
import { score } from "./score.ts";

/** What stands out in these chords, each written as tenor, lead, baritone and bass. */
async function found(chords: string[], usual?: string[], fifths = 0): Promise<string[]> {
  const a = await analyze(score(chords, fifths)), names = ["Tenor", "Lead", "Baritone", "Bass"];
  const voices = a.chords[0].members.map((m, i): VoiceName => ({ id: m.voice, name: names[i] }) as VoiceName);
  return checkVoicing(a, voices, usual && rangesOf(await analyze(score(usual, fifths)))).map((f) => `${f.kind}: ${f.message}`);
}

test("good barbershop chords pass, also with the baritone above the lead", async () => {
  assert.deepEqual(await found(["E4 C4 G3 C3", "F4 B3 G3 G2", "E4 C4 G3 C3", "G4 C4 E4 C3"]), []);
});

test("crossed outer parts are named", async () => {
  assert.deepEqual(await found(["C4 E4 G3 C3"]), ["crossing: The lead's E4 is above the tenor's C4."]);
  assert.match((await found(["E4 C4 C3 G3"])).join(), /crossing: The baritone's C3 is below the bass's G3/);
});

test("notes out of range are named once, unless the printed song has them too", async () => {
  const low = ["E4 C4 G3 C2"];
  assert.deepEqual(await found(low), ["range: The bass's C2 is lower than a bass usually sings (F2)."]);
  assert.deepEqual(await found(low, low), []);
});

test("incomplete chords, two thirds and weak bass notes are named", async () => {
  assert.match((await found(["C4 C4 G3 C3"])).join(), /^(incomplete|chord): /);
  assert.match((await found(["E4 C4 G3 E3", "F4 B3 G3 G2", "E4 C4 G3 C3"])).join(), /bass: The bass has the third of C/);
  assert.match((await found(["E4 G3 E3 C3", "F4 B3 G3 G2", "E4 C4 G3 C3"])).join(), /doubling: Two singers have the third of C/);
});

test("a leap that is hard to hit is named", async () => {
  assert.deepEqual(await found(["E4 G3 C4 C3", "C5 G4 E4 C3"]), ["leap: The lead leaps from G3 to G4."]);
});
