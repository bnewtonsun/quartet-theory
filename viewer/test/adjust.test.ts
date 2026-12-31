import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import "./setup.ts";
import { readByHand, sameChord, setLevels, usualChords, withLevels, writeByHand } from "../src/adjust.ts";
import { balance } from "../src/balance.ts";
import type { Analysis, Reading } from "../src/contract.ts";
import { readScore } from "../src/score.ts";
import { openTracks } from "../src/tracks.ts";

const folder = new URL("../../contract/sample-project/", import.meta.url);
const text = (name: string): string => readFileSync(new URL(name, folder), "utf8");
const analysis = (): Analysis => JSON.parse(text("corrected/analysis.json").replace('"balanceFrom": "chord",', "")) as Analysis;
const kinds = { all: [], levels: (c: { members: unknown[] }) => c.members.map(() => -5) };
const levels = (a: Analysis, i: number): (number | undefined)[] => a.chords[i].members.map((m) => m.level);

test("a chord by hand comes before its kind, and both can go back to what they were", () => {
  const a = analysis(), before = structuredClone(a), hand = withLevels([], [a.chords[1]], { T: -2, L: -2, R: -2, B: 0 });
  setLevels(a, hand, { [a.chords[1].quality]: { tones: { "1": 0 }, singers: true } }, kinds, () => "L");
  assert.deepEqual([a.chords[1].balanceFrom, levels(a, 1).toSorted()], ["chord", [-2, -2, -2, 0]]);
  assert.deepEqual([a.chords[3].balanceFrom, levels(a, 3), a.chords[3].balance], ["kind", [-5, -5, -5, -5], undefined]);
  assert.equal(a.contractVersion, "0.34");
  assert.deepEqual(usualChords(a.chords).map((c) => c.members), before.chords.map((c) => c.members));
  setLevels(a, [], {}, kinds, () => "L");
  assert.deepEqual(a.chords.map((c) => [c.members, c.balance, c.balanceFrom]), before.chords.map((c) => [c.members, c.balance, undefined]));
});

test("what was set by hand is read as it was written, and nonsense is left out", () => {
  const hand = [{ measureId: "m2", offset: "1/2", levels: { T: -3, L: 0 } }];
  assert.deepEqual(readByHand(writeByHand(hand)), hand);
  assert.deepEqual(readByHand(new TextEncoder().encode(JSON.stringify({ chords: [{ measureId: "m2", offset: "0", levels: { L: 40 } }, ...hand] }))), hand);
  assert.equal(readByHand(readFileSync(new URL("viewer/balance.json", folder))).length, 1);
});

test("the same notes sung again right away count as one chord", () => {
  const { chords } = analysis(), again = { ...chords[1], id: "again", offset: "3" }, all = [chords[0], chords[1], again, chords[2]];
  assert.deepEqual(sameChord(all, again), [chords[1], again]);
  assert.deepEqual(sameChord(all, chords[0]), [chords[0]]);
});

test("the singing gets only what differs from the balance it was sung with", async () => {
  const score = readScore(text("corrected/score.musicxml"), (JSON.parse(text("reading.json")) as Reading).voices);
  const files = Object.fromEntries(readdirSync(new URL("vocals/tracks/", folder)).map((n) => [`vocals/tracks/${n}`, new Uint8Array(readFileSync(new URL(`vocals/tracks/${n}`, folder)))]));
  const sung = (await openTracks(files))!, p = sung.perform(score), a = analysis();
  const change = (): ReturnType<typeof sung.toBalance> => sung.toBalance(balance(p, score, a.chords), balance(p, score, usualChords(a.chords)));
  // The sample was sung with the third chord as a person had set it.
  setLevels(a, readByHand(readFileSync(new URL("viewer/balance.json", folder))), {}, kinds, () => "L");
  assert.equal(change(), null);
  setLevels(a, [...readByHand(readFileSync(new URL("viewer/balance.json", folder))), ...withLevels([], [a.chords[1]], { T: 0, L: 0, R: 0, B: -4 })], {}, kinds, () => "L");
  const bass = change()!.get("B")!, was = usualChords(a.chords)[1].members.find((m) => m.voice === "B")!.level!;
  assert.deepEqual(bass.map((x) => x.level), [0, -4 - was, 0, 0, 0, 0]);
});
