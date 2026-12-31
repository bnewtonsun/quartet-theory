import "./setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { onlyVoices } from "../src/parts.ts";
import { adopt, readScore } from "../src/score.ts";

const note = (id: string, voice: number, what: string, length = 4, more = ""): string => `<note id="${id}">${what === "r" ? "<rest><display-step>B</display-step><display-octave>4</display-octave></rest>" : `<pitch><step>${what}</step><octave>4</octave></pitch>`}<duration>${length}</duration><voice>${voice}</voice><stem>up</stem>${more}</note>`;
const back = "<backup><duration>4</duration></backup>", word = (t: string): string => `<lyric number="1"><text>${t}</text></lyric>`;
const start = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>';
const song = (one: string[], two: string[]): string => `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Tenor / Lead</part-name></score-part><score-part id="P2"><part-name>Baritone / Bass</part-name></score-part></part-list>${[one, two].map((p, i) => `<part id="P${i + 1}">${p.map((m, k) => `<measure number="${k + 1}" id="m${k + 1}">${k ? "" : start}${m}</measure>`).join("")}</part>`).join("")}</score-partwise>`;
const VOICES = [["T", "Tenor", "P1", "1"], ["L", "Lead", "P1", "2"], ["R", "Baritone", "P2", "1"], ["B", "Bass", "P2", "2"]].map(([id, name, part, voice]) => ({ id, name, part, voice }));
const sound = (xml: string, voices = VOICES): string[] => readScore(xml, voices).notes.map((n) => `${n.id} ${n.voice} ${n.start} ${n.length}`);

const xml = song(
  [note("t1", 1, "C") + back + note("l1", 2, "A", 2, word("sing")) + '<direction placement="above"><direction-type><words>rit.</words></direction-type></direction>' + note("l2", 2, "A", 2, word("out")), note("r1", 1, "r") + '<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>'],
  [note("b1", 1, "F", 2) + note("b2", 1, "F", 2) + back + note("s1", 2, "F", 4), note("r2", 1, "r")]);

test("signs, repeats and words go along to the staff that stays, and no note moves", () => {
  const { xml: some, lent } = onlyVoices(xml, readScore(xml, VOICES), new Set(["R", "B"]));
  assert.doesNotMatch(some, /P1|Tenor/);
  assert.match(some, /b1"[^]*rit\.[^]*b2"/);
  assert.match(some, /light-heavy[^]*backward/);
  assert.deepEqual(readScore(some, VOICES).notes.map((n) => [n.id, n.lyrics[0]?.text]), [["b1", "sing"], ["s1", undefined], ["b2", "out"], ["r2", undefined]]);
  assert.deepEqual([...lent], [["l1", "b1"], ["l2", "b2"]]);
  assert.deepEqual(sound(some), sound(xml).filter((n) => /^(b|s|r2)/.test(n)));
});

test("one singer of a staff has stems as for one voice, keeps the rests that are printed once, and gives the staff its name", () => {
  const { xml: some } = onlyVoices(xml, readScore(xml, VOICES), new Set(["L", "R", "B"]));
  const [top, bottom] = some.split('<part id="P2">');
  assert.doesNotMatch(top, /t1|<stem>|display-step|backup/);
  assert.match(bottom, /<stem>/);
  assert.match(some, /<part-name>Lead<\/part-name>/);
  assert.match(some, /Baritone \/ Bass/);
  assert.deepEqual(sound(some).filter((n) => / L /.test(n)), ["l1 L 0 2", "l2 L 2 2", "r1 L 4 4"]);
});

test("two staves of one part are thinned out in the same way", () => {
  const staff = (n: number): string => `<staff>${n}</staff>`;
  const piano = adopt(`<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Quartet</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><staves>2</staves><clef number="1"><sign>G</sign></clef><clef number="2"><sign>F</sign></clef></attributes>${[1, 2, 3, 4].map((v) => note(`n${v}`, v, "C", 4, staff(v > 2 ? 2 : 1))).join(back)}</measure></part></score-partwise>`);
  const { xml: some } = onlyVoices(piano.xml, readScore(piano.xml, piano.voices), new Set(["B"]));
  assert.match(some, /<staves>1<\/staves><clef number="1"><sign>F<\/sign>/);
  assert.doesNotMatch(some, /<sign>G|number="2"|<staff>2/);
  assert.deepEqual(sound(some, piano.voices), ["n4 B 0 4"]);
});

test("a song as the reader writes it keeps every note of the parts in view", () => {
  const sample = readFileSync(new URL("../../contract/sample/score.musicxml", import.meta.url), "utf8");
  for (const shown of ["T", "L", "R", "B", "TL", "TB", "LRB"]) {
    const some = onlyVoices(sample, readScore(sample, VOICES), new Set(shown)).xml;
    assert.deepEqual(sound(some), sound(sample).filter((n) => shown.includes(n.split(" ")[1])), shown);
  }
});
