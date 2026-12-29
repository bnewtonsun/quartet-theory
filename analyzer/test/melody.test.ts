import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, type Edit, type MelodyTurn } from "../src/index.ts";
import { score } from "./score.ts";

const VOICES = { T: ["P1", "1"], L: ["P1", "2"], R: ["P2", "1"], B: ["P2", "2"] } as const;
type Line = string;
/** Each measure gives the four singers' lines, such as "C4:2:doo E4 E4". A length is in quarter notes and is 1 when left out. */
function song(measures: Partial<Record<keyof typeof VOICES, Line>>[]): string {
  const part = (id: string): string => measures.map((m, i) => {
    const lines = (Object.keys(VOICES) as (keyof typeof VOICES)[]).filter((v) => VOICES[v][0] === id).map((v) => (m[v] ?? "-:4").split(" ").map((n, k) => {
      const [pitch, length = "1", word = ""] = n.split(":");
      return `<note id="${v}${i + 1}.${k + 1}">${pitch === "-" ? "<rest/>" : `<pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch>`}<duration>${length}</duration><voice>${VOICES[v][1]}</voice>${word ? `<lyric><text>${word}</text></lyric>` : ""}</note>`;
    }).join(""));
    return `<measure number="${i + 1}" id="m${i + 1}">${i ? "" : "<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"}${lines.join("<backup><duration>4</duration></backup>")}</measure>`;
  }).join("");
  return `<score-partwise version="4.0"><part-list/><part id="P1">${part("P1")}</part><part id="P2">${part("P2")}</part></score-partwise>`;
}
const together = { T: "G4 G4 G4 G4", L: "E4:1:sing E4:1:a D4:1:hap C4:1:py", R: "G3 G3 G3 G3", B: "C3 C3 C3 C3" };
const tell = (turns: MelodyTurn[] | undefined): string => (turns ?? []).map((t) => `${t.measureId}+${t.offset} ${t.voice} ${t.source}`).join(", ");
const bassEdit = (id: string, measureId: string, duration: string, voice = "B"): Edit => ({ id, op: "set", field: "melody", at: { measureId, offset: "0" }, duration, after: voice });

test("the lead has the melody while all sing together", async () => {
  assert.equal(tell((await analyze(song([together, together, together]))).melody), "m1+0 L usual");
});

test("a singer who moves alone while the others hold a note has it", async () => {
  const solo = { T: "G4:4:ooh", L: "E4:4:ooh", R: "C4:4:ooh", B: "C3:1:down E3:1:by F3:1:the G3:1:mill" };
  const { melody } = await analyze(song([together, solo, solo, together, together]));
  assert.equal(tell(melody), "m1+0 L usual, m2+0 B heard, m4+0 L usual");
});

test("singing doo together with the lead is not the melody", async () => {
  const under = { ...together, B: "C3:1:doo E3:1:doo C3:1:doo E3:1:doo" };
  assert.equal(tell((await analyze(song([together, under, under, together]))).melody), "m1+0 L usual");
});

test("a line on the page moves the melody, and another one brings it back", async () => {
  const xml = song([together, together, together, together]), lines = [{ from: "L1.4", to: "B2.2" }, { from: "B3.2", to: "L3.3" }];
  assert.equal(tell((await analyze(xml, undefined, [], {}, [], lines)).melody), "m1+0 L usual, m2+1 B printed, m3+2 L printed");
});

test("without a line back, the melody returns with the end of the words, or stays to the end of a tag", async () => {
  const more = (n: number): (typeof together)[] => Array(n).fill(together), ends = { ...together, L: "E4:1:sing E4 D4:1:song. C4" };
  const line = [{ from: "L1.4", to: "B2.1" }];
  assert.equal(tell((await analyze(song([together, together, ends, ...more(12)]), undefined, [], {}, [], line)).melody), "m1+0 L usual, m2+0 B printed, m3+3 L usual");
  assert.equal(tell((await analyze(song([together, together, ends, ...more(2)]), undefined, [], {}, [], line)).melody), "m1+0 L usual, m2+0 B printed");
});

test("a person's decision comes before the page, and the later of two decisions counts", async () => {
  const xml = song([together, together, together, together, together]), lines = [{ from: "L1.4", to: "B2.1" }, { from: "B4.4", to: "L5.1" }];
  const { melody } = await analyze(xml, undefined, [bassEdit("e1", "m3", "4", "T"), bassEdit("e2", "m5", "4", "R"), { ...bassEdit("e3", "m2", "4", "L"), status: "undone" }], {}, [], lines);
  assert.equal(tell(melody), "m1+0 L usual, m2+0 B printed, m3+0 T person, m4+0 B printed, m5+0 R person");
  assert.equal(melody!.find((t) => t.voice === "T")!.fromCorrection, "e1");
  await assert.rejects(analyze(xml, undefined, [bassEdit("e1", "m9", "4")]), /no longer has a measure/);
});

test("the balance keeps the melody clear, whoever has it", async () => {
  const xml = score(["E4 C4 G3 C3", "E4 C4 G3 C3"]);
  const { chords } = await analyze(xml, undefined, [bassEdit("e1", "m2", "4")]);
  assert.match(chords[0].balance, /the lead's melody clear/);
  assert.match(chords[1].balance, /the bass's melody clear/);
  assert.equal(chords[1].members.find((m) => m.voice === "B")!.level, 0);
});

test("a score without a lead has no melody until a person says so", async () => {
  const voices = [{ id: "V1", name: "Voice 1", part: "P1", voice: "1" }, { id: "V2", name: "Voice 2", part: "P1", voice: "2" }];
  const xml = song([together, together]);
  assert.equal((await analyze(xml, voices)).melody, undefined);
  assert.equal(tell((await analyze(xml, voices, [bassEdit("e1", "m2", "4", "V2")])).melody), "m1+0 V2 usual, m2+0 V2 person");
});
