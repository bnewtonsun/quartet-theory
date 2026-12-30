import assert from "node:assert/strict";
import { test } from "node:test";
import "./setup.ts";
import { readScore, type Score } from "../src/score.ts";
import { sharedWords } from "../src/shared.ts";

const PARTS = { T: ["P1", "1"], L: ["P1", "2"], R: ["P2", "1"], B: ["P2", "2"] } as const;
const voices = Object.entries(PARTS).map(([id, [part, voice]]) => ({ id, name: id, part, voice })) as unknown as Parameters<typeof readScore>[1];

/** One measure of four singers. "2:love" is a note of two beats, "1" one without a word, "1:mel-" a word that goes on, and "r1" a rest. */
function song(lines: Record<keyof typeof PARTS, string>): Score {
  const line = (id: keyof typeof PARTS): string => lines[id].split(" ").map((x, i) => {
    const [length, word] = x.replace("r", "").split(":");
    return `<note id="${id}${i}">${x.startsWith("r") ? "<rest/>" : "<pitch><step>C</step><octave>4</octave></pitch>"}<duration>${length}</duration><voice>${PARTS[id][1]}</voice>${word ? `<lyric number="1"><syllabic>${word.endsWith("-") ? "begin" : "single"}</syllabic><text>${word.replace(/-$/, "")}</text></lyric>` : ""}</note>`;
  }).join("");
  const part = (id: string, a: keyof typeof PARTS, b: keyof typeof PARTS): string => `<part id="${id}"><measure number="1" id="m1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${line(a)}<backup><duration>4</duration></backup>${line(b)}</measure></part>`;
  return readScore(`<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>a</part-name></score-part><score-part id="P2"><part-name>b</part-name></score-part></part-list>${part("P1", "T", "L")}${part("P2", "R", "B")}</score-partwise>`, voices);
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
