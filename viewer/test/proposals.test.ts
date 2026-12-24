import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./setup.ts";
import type { Analysis, Corrections, Edit, Reading } from "../src/contract.ts";
import { applyEdits, openProposals } from "../src/edits.ts";
import { accept, aiChanges, confirmAll, describe, findItems, misfit, reopen, tasks, turnDown, undo } from "../src/review.ts";
import { type Score, readScore } from "../src/score.ts";

const file = (name: string): string => readFileSync(new URL(`../../contract/sample-project/${name}`, import.meta.url), "utf8");
const xml = file("score.musicxml"), reading = JSON.parse(file("reading.json")) as Reading;
const saved = (JSON.parse(file("corrections.json")) as Corrections).edits;
const voices = reading.voices;
const scoreWith = (edits: Edit[]): Score => readScore(applyEdits(xml, edits, voices).xml, voices);
/** The sample's edits before a person answered. */
const asked = saved.filter((e) => !e.answers);
const group = (edits: Edit[]) => openProposals(edits).find((p) => p.name === "g1")!;

test("suggestions are listed once each, and an answered one is settled", () => {
  const list = (edits: Edit[]) => findItems(scoreWith(edits), reading, { suspectNotes: [] } as unknown as Analysis, edits).filter((i) => i.proposals).map((i) => [i.proposals![0].name, i.settled]);
  assert.deepEqual(list(asked).sort(), [["e4", false], ["g1", false]]);
  assert.deepEqual(list(saved).sort(), [["e4", true], ["g1", true]]);
});

test("a word that a person changed is settled, and the verse is named", () => {
  const word: Edit = { id: "w", op: "set", noteId: "n1L", field: "lyric", verse: 2, before: "", after: "Sing", by: { kind: "person" } };
  const item = findItems(scoreWith([word]), reading, { suspectNotes: [] } as unknown as Analysis, [word]).find((i) => i.key === "n1L")!;
  assert.equal(item.settled, true);
  assert.equal(describe(word, scoreWith([word]), () => "Lead"), "Lead: the word is “Sing” in verse 2");
});

test("a person takes, turns down and reopens a suggestion as a whole", () => {
  const p = group(asked), taken = accept(asked, [p]);
  const added = taken.slice(asked.length);
  assert.equal(added.length, 2);
  assert.ok(added.every((e) => e.by?.kind === "person" && e.answers === "g1" && e.group === added[0].group && !e.status && !e.reason));
  assert.notEqual(added[0].group, "g1");
  assert.deepEqual(applyEdits(xml, taken, voices).skipped, []);
  assert.equal(misfit(scoreWith(asked), scoreWith(taken), [p]), "");
  assert.ok(scoreWith(taken).notes.some((n) => n.id === "x2"));
  assert.ok(!group(taken));
  assert.ok(group(reopen(taken, [p])));

  const no = turnDown(scoreWith(asked), asked, [p]);
  assert.deepEqual([no.at(-1)!.op, no.at(-1)!.answers], ["reject", "g1"]);
  assert.equal(applyEdits(xml, no, voices).xml, applyEdits(xml, asked, voices).xml);
  assert.ok(!group(no));
  assert.ok(group(reopen(no, [p])));
});

test("a suggestion that no longer fits is not taken", () => {
  const changed: Edit[] = [...asked, { id: "p1", op: "set", noteId: "n6L", field: "duration", before: "4", after: "1", by: { kind: "person" } }];
  const p = { name: "g1", edits: asked.filter((e) => e.group === "g1") };
  assert.match(misfit(scoreWith(changed), scoreWith(accept(changed, [p])), [p]), /has changed/);
  const long = { name: "g1", edits: p.edits.map((e) => (e.op === "insert" ? { ...e, duration: "3" } : e)) };
  assert.match(misfit(scoreWith(asked), scoreWith(accept(asked, [long])), [long]), /too long/);
});

test("edits made as one are undone as one, whoever made them", () => {
  const taken = accept(asked, [group(asked)]);
  assert.ok(undo(scoreWith(taken), taken, ["n6L"]).slice(asked.length).every((e) => e.status === "undone"));
  const applied = asked.map((e) => (e.group === "g1" ? { ...e, status: "applied" as const } : e));
  assert.deepEqual(aiChanges(applied).map((p) => p.edits.length), [2]);
});

test("suggestions are put in words", () => {
  const words = asked.filter((e) => e.by?.kind === "ai").map((e) => describe(e, scoreWith(asked), (v) => ({ T: "Tenor", L: "Lead" })[v] ?? v));
  assert.deepEqual(words, ["Tenor: tied to the next note", "Lead: whole note becomes half note", "Lead: add A3, half note, on beat 3"]);
});

test("suggestions with one reason are one question, and turning it down settles the reader's doubts too", () => {
  const score = scoreWith([]), [a, b] = score.notes.filter((n) => n.voice === "T" && n.pitch), ai = { kind: "ai" as const };
  const same = score.notes.filter((n) => n.voice === "T" && n.pitch && score.notes.filter((m) => m.voice === "T" && m.measure === n.measure && m.pitch).length > 1).slice(0, 2);
  const two = same.length === 2 && same[0].measure === same[1].measure ? same : [a, b];
  const edits = two.map((n, i): Edit => ({ id: `e${i + 1}`, op: "set", noteId: n.id, field: "pitch", before: `${n.pitch!.step}${n.pitch!.octave}`, after: "C3", by: ai, status: "proposed", reason: "Printed lower." }));
  const doubts = { ...reading, issues: two.map((n) => ({ kind: "low-confidence", measureId: score.measures[n.measure].id, noteIds: [n.id], message: "Unsure." })) } as unknown as Reading;
  const items = (all: Edit[]) => findItems(scoreWith(all), doubts, { suspectNotes: [] } as unknown as Analysis, all);
  const [task, ...others] = tasks(items(edits), score), one = two[0].measure === two[1].measure;
  assert.equal(others.length, one ? 0 : 1);
  assert.deepEqual(task.items[0].covers, one ? two.map((n) => n.id) : [two[0].id]);
  const no = turnDown(score, edits, task.items[0].proposals!, task.items[0].covers);
  assert.equal(tasks(items(no), score).length, others.length);
  assert.equal(tasks(items(reopen(no, task.items[0].proposals!, task.items[0].covers)), score).length, others.length + 1);
  const doubted = tasks(items([]), score);
  assert.equal(doubted.length, others.length + 1);
  assert.equal(tasks(items(confirmAll(score, [], two.map((n) => n.id))), score).length, 0);
});
