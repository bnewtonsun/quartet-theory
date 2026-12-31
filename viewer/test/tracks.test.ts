import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import "./setup.ts";
import type { Reading } from "../src/contract.ts";
import { readScore } from "../src/score.ts";
import { openTracks } from "../src/tracks.ts";

const folder = new URL("../../contract/sample-project/", import.meta.url);
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(name, folder)));
const files = (): Record<string, Uint8Array> => Object.fromEntries(readdirSync(new URL("vocals/tracks/", folder)).map((n) => [`vocals/tracks/${n}`, read(`vocals/tracks/${n}`)]));
const voices = (JSON.parse(new TextDecoder().decode(read("reading.json"))) as Reading).voices;
const score = readScore(new TextDecoder().decode(read("corrected/score.musicxml")), voices);
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test("sung tracks are timed by their own song file", async () => {
  const sung = (await openTracks(files()))!, p = sung.perform(score);
  assert.deepEqual(sung.tracks.map((t) => [t.voice, t.songStart, t.db]), [["T", 0.5, -1.9], ["L", 0.5, -2.9], ["R", 0.5, -1.2], ["B", 0.75, 1]]);
  // Without the balance, neither the notes nor the singers as a whole keep any of it.
  const song = JSON.parse(new TextDecoder().decode(files()["vocals/tracks/song.json"])).parts as { level: number; notes: { loudness: number }[] }[];
  sung.tracks.forEach((t, i) => t.even.forEach((e, k) => near(e.level, -song[i].level - song[i].notes[k].loudness)));
  assert.equal(p.spans.length, 4);
  near(p.spans[3].start, 9); // twelve beats at 80
  near(p.duration, 9 + (4 * 60) / 72);
  near(p.timeIn(3, p.spans[3].startTick + 2 * score.ticksPerQuarter), 9 + 120 / 72);
  assert.deepEqual(p.notes.find((n) => n.ids.includes("n5T"))!.ids, ["n4T", "n5T"]);
});

test("a click plays the syllable from its first consonant to the next one", async () => {
  const sung = (await openTracks(files()))!;
  const second = sung.syllable("n2T", 0)!;
  assert.equal(second.voice, "T");
  near(second.from, 1.5 - 0.06);
  near(second.to, 3 - 0.06);
  assert.deepEqual(sung.syllable("n5T", 0), sung.syllable("n4T", 0));
  assert.equal(sung.syllable("n1T", 0)!.from, 0);
  assert.equal(sung.syllable("nobody", 0), null);
});

test("a project without tracks has none, and mismatched files are refused", async () => {
  assert.equal(await openTracks({}), null);
  await assert.rejects(openTracks({ ...files(), "vocals/tracks/song.json": read("vocals/settings.json") }), /do not belong together/);
});

test("the sung words are known by note, without the notes that only hold one", async () => {
  const { words } = (await openTracks(files()))!, all = JSON.parse(new TextDecoder().decode(files()["vocals/tracks/song.json"])).parts.flatMap((p: { notes: unknown[] }) => p.notes) as { noteIds: string[]; word?: string; extends?: true }[];
  const first = all.find((n) => n.word && !n.extends)!, held = all.find((n) => n.extends);
  assert.ok(words[first.noteIds[0]].split("/").includes(first.word!));
  if (held && !all.some((n) => !n.extends && n.noteIds[0] === held.noteIds[0])) assert.equal(words[held.noteIds[0]], undefined);
});
