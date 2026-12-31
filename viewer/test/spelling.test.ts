import assert from "node:assert/strict";
import { test } from "node:test";
import "./setup.ts";
import type { Edit } from "../src/contract.ts";
import { applyEdits } from "../src/edits.ts";
import { readScore, type Score } from "../src/score.ts";
import { doubtfulWords, isKnown, plainWord, settleSyllables, settleWord, wordAnswers, type WordList } from "../src/spelling.ts";

const common = new Set("down where about every never heaven listening love light the way sing singing happy holiday bear walk begin beginning wonder".split(" "));
const list: WordList = { common, all: common };
const voices = [{ id: "L", name: "Lead", part: "P1", staff: 1, voice: "1" }, { id: "R", name: "Baritone", part: "P2", staff: 1, voice: "1" }] as unknown as Parameters<typeof readScore>[1];

/** Two singers with a quarter note for each syllable. A hyphen at the end goes on with the next one. */
function song(lead: string, bari: string): string {
  const part = (id: string, name: string, words: string): string => {
    let going = false;
    const notes = words.split(" ").map((w, i) => {
      const on = w.endsWith("-"), syllabic = on ? (going ? "middle" : "begin") : going ? "end" : "single";
      going = on;
      return `<note id="${name}${i + 1}"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><lyric number="1"><syllabic>${syllabic}</syllabic><text>${w.replace(/-$/, "")}</text></lyric></note>`;
    });
    return `<part id="${id}"><measure number="1" id="m1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${notes.join("")}</measure></part>`;
  };
  return `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Lead</part-name></score-part><score-part id="P2"><part-name>Bari</part-name></score-part></part-list>${part("P1", "a", lead)}${part("P2", "b", bari)}</score-partwise>`;
}
const read = (xml: string, edits: Edit[] = []): Score => readScore(applyEdits(xml, edits, voices).xml, voices);

test("sung words are known with their apostrophes, endings and sounds", () => {
  for (const w of ["Heav'n,", "ev’ry", "ne'er", "list'nin'", "singin'", "lovelight", "Doo", "mmm", "dm", "I'll", "'tis", "Bear's", "beginnin’,"]) assert.ok(isKnown(plainWord(w), list), w);
  for (const w of ["doyn,", "wherer", "oer", "theway", "holday", "àbout"]) assert.ok(!isKnown(plainWord(w), list), w);
});

test("a misread word is found, and what the others sing is suggested first", () => {
  const xml = song("down the hap- py", "doyn, the hap- py"), score = read(xml), [doubt, ...more] = doubtfulWords(score, [], list);
  assert.equal(more.length, 0);
  assert.deepEqual([doubt.word, doubt.suggestions[0], doubt.places.length], ["doyn", "down", 1]);
  const edits = settleWord(score, [], doubt, "down"), after = read(xml, edits);
  assert.equal(after.notes.find((n) => n.id === "b1")!.lyrics[0]!.text, "down,");
  assert.equal(edits.length, 1);
  assert.deepEqual(doubtfulWords(after, edits, list), []);
});

test("a new word goes on the right syllable, everywhere that the old one stands", () => {
  const xml = song("Hol- day sing the", "Hol- day sing the"), score = read(xml), [doubt] = doubtfulWords(score, [], list);
  assert.equal(doubt.places.length, 2);
  const after = read(xml, settleWord(score, [], doubt, "holiday"));
  for (const v of ["L", "R"]) assert.deepEqual(after.notes.filter((n) => n.voice === v).map((n) => n.lyrics[0]?.text), ["Holi", "day", "sing", "the"]);
});

test("a speck that was read as an accent is taken away", () => {
  const [doubt] = doubtfulWords(read(song("Ŵalk the way love", "sing the way love")), [], list);
  assert.deepEqual([doubt.word, doubt.suggestions[0]], ["Ŵalk", "walk"]);
});

test("a word that a person kept is not asked about again, until the answer is undone", () => {
  const xml = song("Zorblat the way sing", "sing the way sing"), score = read(xml), [doubt] = doubtfulWords(score, [], list), edits = settleWord(score, [], doubt, null);
  assert.deepEqual(edits.map((e) => [e.op, e.field]), [["confirm", "lyric"]]);
  assert.deepEqual(doubtfulWords(read(xml, edits), edits, list), []);
  assert.equal(doubtfulWords(score, edits.map((e) => ({ ...e, status: "undone" as const })), list).length, 1);
});

test("a word that only lost its hyphen is right, and signs taken for words are one question", () => {
  const score = read(song("hap py nœ b˙", "sing the way sing")), found = doubtfulWords(score, [], list);
  assert.deepEqual(found.map((d) => [d.signs, d.places.length]), [[true, 2]]);
  assert.equal(settleWord(score, [], found[0], "").filter((e) => e.after === "").length, 2);
});

test("beats, clipped words and words that two singers break off together are not doubted", () => {
  const more: WordList = { common, all: new Set([...common, "stopping", "melody", "where's"]) };
  const of = (lead: string, bari: string): string[] => doubtfulWords(read(song(lead, bari)), [], more).map((d) => d.word);
  assert.deepEqual(of("dm d dm dm", "stop- in' the way"), []);
  assert.deepEqual(of("down d the way", "down the the way"), ["d"]);
  const broken = "mel- where's the mel- o- dy";
  assert.deepEqual(of(broken, broken), []);
  assert.deepEqual(of(broken, "down _ the mel- o- dy"), ["melwhere's"], "one singer alone may be misread");
});

test("what a person typed counts wherever the word stands, and every answer can be listed", () => {
  const xml = song("down doyn zyx way", "doyn doyn the way"), score = read(xml), [doyn, zyx] = doubtfulWords(score, [], list);
  assert.deepEqual(settleSyllables(score, [], doyn, ["doyn"]), [], "nothing typed, nothing changed");
  const edits = settleWord(score, settleSyllables(score, [], doyn, ["dawn"]), zyx, null), answers = wordAnswers(read(xml, edits), edits);
  assert.deepEqual(answers.map((a) => [a.was, a.now, a.kept, a.edits.length]), [["doyn doyn", "dawn dawn", false, 2], ["doyn", "dawn", false, 1], ["zyx", "zyx", true, 1]]);
  assert.deepEqual(wordAnswers(score, edits.map((e) => ({ ...e, status: "undone" as const }))), []);
});
