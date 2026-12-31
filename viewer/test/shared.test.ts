import assert from "node:assert/strict";
import { test } from "node:test";
import "./setup.ts";
import { readScore, type Score } from "../src/score.ts";
import { applyEdits } from "../src/edits.ts";
import { sharedWords, singTogether, togetherIn, writtenTwice } from "../src/shared.ts";

const PARTS = { T: ["P1", "1"], L: ["P1", "2"], R: ["P2", "1"], B: ["P2", "2"] } as const;
const voices = Object.entries(PARTS).map(([id, [part, voice]]) => ({ id, name: id, part, voice })) as unknown as Parameters<typeof readScore>[1];

/** One measure of four singers. "2:love" is a note of two beats, "1" one without a word, "1:mel-" a word that goes on, and "r1" a rest. */
const song = (lines: Record<keyof typeof PARTS, string>): Score => readScore(file(lines), voices);
function file(lines: Record<keyof typeof PARTS, string>): string {
  const line = (id: keyof typeof PARTS): string => lines[id].split(" ").map((x, i) => {
    const [length, word] = x.replace("r", "").split(":");
    return `<note id="${id}${i}">${x.startsWith("r") ? "<rest/>" : "<pitch><step>C</step><octave>4</octave></pitch>"}<duration>${length}</duration><voice>${PARTS[id][1]}</voice>${word ? `<lyric number="1"><syllabic>${word.endsWith("-") ? "begin" : "single"}</syllabic><text>${word.replace(/-$/, "")}</text></lyric>` : ""}</note>`;
  }).join("");
  const part = (id: string, a: keyof typeof PARTS, b: keyof typeof PARTS): string => `<part id="${id}"><measure number="1" id="m1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${line(a)}<backup><duration>4</duration></backup>${line(b)}</measure></part>`;
  return `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>a</part-name></score-part><score-part id="P2"><part-name>b</part-name></score-part></part-list>${part("P1", "T", "L")}${part("P2", "R", "B")}</score-partwise>`;
}

test("one line of words serves all four singers", () => {
  const score = song({ T: "1 1 1 1", L: "1:mel- 1:low 1:old 1:tunes", R: "1 1 1 1", B: "2 2" });
  for (const v of ["T", "R"]) assert.deepEqual(sharedWords(score, 0, v), { voice: "L", words: "mel-low old tunes" });
  assert.deepEqual(sharedWords(score, 0, "B"), { voice: "L", words: "mel-old" });
  assert.equal(sharedWords(score, 0, "L"), null);
});

test("a comma or a capital does not make it another word", () => {
  const score = song({ T: "1 1 1 1", L: "1:Old 1:tunes, 1:we 1:sing", R: "r1 1:tunes 1:we 1:sing.", B: "1 1 1 1" });
  assert.deepEqual(sharedWords(score, 0, "B"), { voice: "L", words: "Old tunes, we sing" });
});

test("singers with other words keep them, and one without any takes those that fit", () => {
  const score = song({ T: "1:doo 1:dah 1:doo 1:dah", L: "2:old 2:tunes", R: "1:doo 1:dah 1:doo 1:dah", B: "1 1 1 1" });
  for (const v of ["T", "L", "R"]) assert.equal(sharedWords(score, 0, v), null);
  assert.deepEqual(sharedWords(score, 0, "B"), { voice: "R", words: "doo dah doo dah" });
  assert.equal(sharedWords(song({ T: "1:doo 1 1 1", L: "4:old", R: "r4", B: "r1 3" }), 0, "B"), null);
});

const MARKED = { T: "1 1:Slowly 1 1", L: "1 1 1 1", R: "1:mel- 1:low 1:old 1:tunes", B: "2 2" };
const wordsOf = (score: Score, voice: string): string[] => score.notes.filter((n) => n.voice === voice).map((n) => n.lyrics[0]?.text ?? "");

test("one line for all takes out the words that one singer had, and leaves the printed line where it is", () => {
  const xml = file(MARKED), score = readScore(xml, voices), rows = togetherIn(score, 0, 1);
  assert.deepEqual(rows.map((r) => r.words[0]), ["mel", "low", "old", "tunes"]);
  const edits = singTogether(score, [], rows), after = readScore(applyEdits(xml, edits, voices).xml, voices);
  assert.equal(edits.length, 1);
  assert.deepEqual(wordsOf(after, "T"), ["", "", "", ""]);
  for (const v of ["T", "L"]) assert.deepEqual(sharedWords(after, 0, v), { voice: "R", words: "mel-low old tunes" });
  assert.deepEqual(singTogether(after, edits, togetherIn(after, 0, 1)), edits);
});

test("the same words written for every singer count as one line", () => {
  const written = (id: string, after: string): Parameters<typeof writtenTwice>[1][number] => ({ id: `p-${id}`, op: "set", noteId: id, field: "lyric", before: "", after, by: { kind: "person" } });
  const all = song({ T: "1:mel 1:low 1:old 1:tunes", L: "1:mel 1:low 1:old 1:tunes", R: "1:mel- 1:low 1:old 1:tunes", B: "2:mel 2:old" });
  const mine = (ids: string): Parameters<typeof writtenTwice>[1] => all.notes.filter((n) => ids.includes(n.voice)).map((n) => written(n.id, n.lyrics[0]!.text));
  assert.deepEqual([...writtenTwice(all, mine("TLB"))].map((id) => id[0]).join(""), "BBTTTTLLLL");
  assert.deepEqual([...writtenTwice(all, mine("TLRB"))].map((id) => id[0]).join(""), "BBRRRRTTTT");
  assert.equal(writtenTwice(all, []).size, 0);
  assert.equal(writtenTwice(all, [written("T1", "low")]).size, 0, "a printed line with one corrected word stays");
  const other = song({ T: "1:mel 1:low 1:new 1:tunes", L: "1:mel 1:low 1:old 1:tunes", R: "1 1 1 1", B: "4" });
  assert.equal(writtenTwice(other, other.notes.map((n) => written(n.id, "x"))).size, 0);
  const holds = song({ T: "1:mel 1 1:old 1:tunes", L: "1:mel 1:low 1:old 1:tunes", R: "1 1 1 1", B: "4" });
  assert.equal(writtenTwice(holds, holds.notes.filter((n) => n.voice === "T").map((n) => written(n.id, "x"))).size, 0, "the tenor holds a syllable there");
});
