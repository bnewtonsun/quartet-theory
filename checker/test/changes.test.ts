import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { corrections, Names, ties, type Verdict } from "../src/changes.ts";
import type { Edit } from "../src/contract.ts";
import { type Printed, readLine, sameWord, writeLine } from "../src/line.ts";
import { Corrected, inQuarters, type Note, readScore, type Score } from "../src/score.ts";
import { otherMarks, readSigns, writeSigns } from "../src/signs.ts";

const SURE: Verdict = { sure: true, confidence: 0.95, reason: "Seen.", model: "test-model" };
const person = { by: { kind: "person" as const } };

/** One singer, one measure for each line. */
function song(...lines: string[]): Score {
  const notes: Score["notes"] = new Map();
  lines.forEach((line, m) => readLine(line, 0)!.forEach((p, i) => {
    const id = `n${m + 1}.${i + 1}`;
    notes.set(id, { id, measure: `m${m + 1}`, singer: "T", start: p.start, length: p.length, pitch: p.pitch, word: p.word, goesOn: false, tied: p.tied, strike: id });
  }));
  return { notes, octaves: {}, measures: lines.map((_, i) => ({ id: `m${i + 1}`, number: String(i + 1), full: 3840, meter: "4/4", fifths: 0, printed: { signs: [], marks: [] } })) };
}

function correct(score: Score, page: string, earlier: Edit[] = [], verdict = SURE, measure = "m1"): { edits: Edit[]; line: string | null } {
  const now = Corrected.of(score, earlier), names = new Names(score.notes.keys(), earlier), printed = readLine(page, 0)!;
  const edits = corrections(now, measure, "T", printed, verdict, earlier, names);
  edits.push(...ties(now, measure, "T", printed, verdict, [...earlier, ...edits], names));
  // Following the corrections from the start must give what was followed on the way.
  assert.deepEqual([...Corrected.of(score, [...earlier, ...edits]).notes.values()], [...now.notes.values()]);
  return { edits, line: writeLine(now.line(measure, "T"), 3840, 0, (n) => now.isTied(n)) };
}
const brief = (e: Edit): string => [e.op, e.noteId, e.field, e.before, e.after, e.status].filter((x) => x !== undefined).join(" ");

/** Asks the contract's own rules about corrections. */
function problems(cases: { score: Score; edits: Edit[] }[]): string[][] {
  const script = `
import json, sys
from fractions import Fraction as F
from edits import apply_edits
out = []
for c in json.load(sys.stdin):
    notes = {n["id"]: dict(part="P1", voice="1", measure=n["measure"], start=F(n["start"]), dur=F(n["length"]), pitch=n["pitch"], tie=n["tied"]) for n in c["notes"]}
    out.append(apply_edits(c["edits"], notes, {m: F(4) for m in c["measures"]}, {("P1", "1"): "T"})[0])
print(json.dumps(out))`;
  const input = JSON.stringify(cases.map(({ score, edits }) => ({
    notes: [...score.notes.values()].map((n) => ({ ...n, start: inQuarters(n.start), length: inQuarters(n.length) })), measures: score.measures.map((m) => m.id), edits,
  })));
  const run = spawnSync(process.env.PYTHON ?? "python3", ["-c", script], { input, encoding: "utf8", maxBuffer: 1e8, env: { ...process.env, PYTHONPATH: new URL("../../contract", import.meta.url).pathname } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as string[][];
}

test("a line is written and read back", () => {
  const line = "q. Bb4 Keep | e C5~ the | e3 C5 | e3 r | e3 D5 a_b | q E5";
  const { notes } = song(line);
  assert.equal(writeLine([...notes.values()].filter((n) => n.pitch), 3840, 0, (n) => n.tied), line);
  assert.equal(writeLine([], 3840, 0, () => false), "w r");
  assert.equal(writeLine([...song("q C5 | h. D5").notes.values()], 3840, -1, () => false), "q C4 | h. D4");
  assert.equal(readLine("q C5 | x D5", 0), null);
  assert.ok(sameWord("Keep,", "keep") && !sameWord("mcl", "mel") && !sameWord("a", ""));
});

test("a wrong pitch and a wrong word are separate decisions", () => {
  const { edits, line } = correct(song("h C5 mcl | h D5"), "h C#5 mel | h D5");
  assert.deepEqual(edits.map(brief), ["set n1.1 pitch C5 C#5 applied", "set n1.1 lyric mcl mel applied"]);
  assert.ok(edits.every((e) => !e.group));
  assert.equal(line, "h C#5 mel | h D5");
});

test("each verse has words of its own", () => {
  const { edits, line } = correct(song("h C5 An | h D5 gels/herds"), "h C5 An-/Shep- | h D5 gels/herd");
  assert.deepEqual(edits.map((e) => [brief(e), e.verse]), [["set n1.1 lyric  Shep applied", 2], ["set n1.2 lyric herds herd applied", 2]]);
  assert.equal(line, "h C5 An/Shep | h D5 gels/herd");
  assert.deepEqual(correct(song("w C5 a/a"), "w C5 a").edits, []); // a refrain, written once
  assert.deepEqual(correct(song("w C5 a/b"), "w C5 /b").edits.map((e) => [brief(e), e.verse]), [["set n1.1 lyric a  applied", undefined]]);
  const mine = { ...edits[0], ...person, after: "Shop", id: "p" };
  assert.deepEqual(correct(song("h C5 An | h D5"), "h C5 On/Shep | h D5", [mine]).edits.map((e) => [e.verse, e.status]), [[undefined, "applied"], [2, "proposed"]]);
});

test("a changed rhythm is one decision", () => {
  const { edits, line } = correct(song("q C5 | q D5 | h E5"), "q. C5 | e D5 | h E5");
  assert.deepEqual(edits.map(brief), ["set n1.1 duration 1 3/2 applied", "set n1.2 duration 1 1/2 applied"]);
  assert.equal(new Set(edits.map((e) => e.group)).size, 1);
  assert.equal(line, "q. C5 | e D5 | h E5");
});

test("missed and invented notes", () => {
  assert.equal(correct(song("q C5 | h. E5"), "q C5 | q D5 new | h E5").line, "q C5 | q D5 new | h E5");
  assert.equal(correct(song("q C5 | q D5 | h E5"), "h C5 | h E5").line, "h C5 | h E5");
  assert.deepEqual(correct(song("h C5 | h r"), "h C5 | h E5").edits.map(brief), ["set n1.2 pitch  E5 applied"]);
  assert.deepEqual(correct(song("h C5 | h E5"), "h C5 | h r").edits.map(brief), ["delete n1.2 applied"]);
});

test("ties, also across a barline, and never between different notes", () => {
  assert.deepEqual(correct(song("w C5", "w C5"), "w C5~").edits.map(brief), ["set n1.1 tie  start applied"]);
  assert.deepEqual(correct(song("w C5~", "w C5"), "w C5").edits.map(brief), ["set n1.1 tie start  applied"]);
  assert.deepEqual(correct(song("w C5", "w D5"), "w C5~").edits, []);
  assert.deepEqual(correct(song("h C5 | h D5"), "h C5~ | h C5").edits.map(brief), ["set n1.2 pitch D5 C5 applied", "set n1.1 tie  start applied"]);
});

test("a person is never overridden", () => {
  const pitch: Edit = { id: "e1", op: "set", noteId: "n1.1", field: "pitch", before: "C5", after: "D5", ...person };
  assert.deepEqual(correct(song("h C5 | h E5"), "h C5 | h F5", [pitch]).edits.map(brief), ["set n1.1 pitch D5 C5 proposed", "set n1.2 pitch E5 F5 applied"]);
  // One part that a person decided holds back the whole group.
  const length: Edit = { id: "e1", op: "confirm", noteId: "n1.1", field: "duration", before: "1", after: "1", ...person };
  const { edits, line } = correct(song("q C5 | q D5 | h E5"), "q. C5 | e D5 | h E5", [length]);
  assert.deepEqual(edits.map((e) => e.status), ["proposed", "proposed"]);
  assert.equal(line, "q C5 | q D5 | h E5");
  const gone: Edit = { id: "e1", op: "delete", noteId: "n1.2", ...person };
  assert.deepEqual(correct(song("h C5 | h E5"), "h C5 | h E5", [gone]).edits.map((e) => e.status), ["proposed"]);
});

test("a proposal is made once, also after a person turned it down", () => {
  const unsure = { ...SURE, sure: false, confidence: 0.4 }, score = song("q C5 | h. E5"), page = "q C5 | q D5 | h E5";
  const first = correct(score, page, [], unsure).edits;
  assert.ok(first.length > 1 && first.every((e) => e.status === "proposed" && e.group === first[0].group));
  assert.deepEqual(correct(score, page, first).edits, []);
  const no: Edit = { id: "e9", op: "reject", answers: first[0].group, ...person };
  assert.deepEqual(correct(score, page, [...first, no]).edits, []);
});

test("random measures become the printed line, by the contract's rules", () => {
  let seed = 7;
  const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <T>(all: T[]): T => all[random(all.length)];
  const line = (): string => {
    const out: string[] = [];
    for (let left = 3840; left > 0;) {
      const [name, ticks] = pick(([["h", 1920], ["q.", 1440], ["q", 960], ["e", 480], ["e.", 720], ["s", 240]] as [string, number][]).filter(([, t]) => t <= left));
      out.push(`${name} ${pick(["r", "C5", "C5", "D5", "Eb5", "D#5"])}`);
      left -= ticks;
    }
    return out.map((x, i) => (x.endsWith(" r") || random(4) ? x : `${x}~`) + (x.endsWith(" r") || random(2) ? "" : ` w${i}`)).join(" | ");
  };
  /** The page is often almost the same as the reading. */
  const near = (text: string): string => {
    const pieces = text.split(" | ");
    pieces[random(pieces.length)] = pieces[random(pieces.length)];
    const all = readLine(pieces.join(" | "), 0)!;
    return all.reduce((sum: number, p: Printed) => sum + p.length, 0) === 3840 ? pieces.join(" | ") : line();
  };
  const cases: { score: Score; edits: Edit[] }[] = [];
  for (let i = 0; i < 3000; i++) {
    const before = line(), score = song(before, line()), ids = [...score.notes.values()].filter((n) => n.measure === "m1" && n.pitch);
    const earlier: Edit[] = [];
    if (ids.length && random(3) === 0) {
      const n: Note = pick(ids);
      earlier.push(pick<Edit>([
        { id: "e1", op: "delete", noteId: n.id, ...person }, { id: "e1", op: "set", noteId: n.id, field: "pitch", before: n.pitch!, after: "G5", ...person },
        { id: "e1", op: "confirm", noteId: n.id, field: "duration", before: inQuarters(n.length), after: inQuarters(n.length), ...person },
      ]));
    }
    const page = random(2) ? line() : near(before), verdict = random(4) ? SURE : { ...SURE, sure: false, confidence: 0.4 };
    const result = correct(score, page, earlier, verdict);
    if (!earlier.length && verdict.sure) {
      const strip = (l: string): string => writeLine(readLine(l, 0)!.filter((p) => p.pitch).map((p, k) => ({ ...p, id: String(k), measure: "", singer: "", goesOn: false, strike: "" })) as Note[], 3840, 0, () => false)!;
      assert.equal(strip(result.line!), strip(page), `${before}  ->  ${page}`);
    }
    cases.push({ score, edits: [...earlier, ...result.edits] });
  }
  const wrong: Edit = { id: "c1", op: "set", noteId: "n1.1", field: "duration", before: "2", after: "3", by: { kind: "ai", name: "x" }, status: "proposed", confidence: 0.4, reason: "x" };
  assert.equal(problems([{ score: song("h C5 | h D5"), edits: [wrong] }])[0].length, 1); // the rules do notice a change that does not fit
  const bad = problems(cases).flatMap((p, i) => (p.length ? [{ p, edits: cases[i].edits.map(brief), notes: [...cases[i].score.notes.values()].map((n) => `${n.id} ${n.start} ${n.length} ${n.pitch}`) }] : []));
  assert.deepEqual(bad.slice(0, 2), [], `${bad.length} of ${cases.length} break the contract`);
});

test("the signs for the order of singing are read, once for both staves", () => {
  const end = '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>';
  const part = (id: string, words = ""): string => `<part id="${id}"><measure id="m1" number="1">${words}${end}</measure></part>`;
  const start = '<barline location="left"><ending number="1" type="start"/></barline>', word = (w: string, sound = ""): string => `<direction><direction-type><words>${w}</words></direction-type>${sound}</direction>`;
  const xml = `<score-partwise>${part("P1", start + word("D.C.", '<sound dacapo="yes"/>') + word("rit.") + word("Chorus"))}${part("P2", start)}</score-partwise>`;
  assert.deepEqual(readScore(xml, []).measures[0].printed.signs, ["ending-1", "repeat-end", "da-capo"]);
  assert.equal(writeSigns(readScore(xml, []).measures[0].printed), "ending-1 repeat-end da-capo; rit. @1");
});

test("hairpins are read as two marks", () => {
  const wedge = (type: string, offset = 0): string => `<direction><direction-type><wedge type="${type}"/></direction-type><offset>${offset}</offset></direction>`;
  const xml = `<score-partwise><part id="P1"><measure id="m1" number="1"><attributes><divisions>1</divisions></attributes>${wedge("crescendo")}${wedge("stop", 2)}</measure></part></score-partwise>`;
  const line = writeSigns(readScore(xml, []).measures[0].printed);
  assert.equal(line, "none; crescendo hairpin @1; hairpin ends @3");
  assert.deepEqual(readSigns(line, 4)?.marks.map((m) => m.at), [0, 2]);
});

test("signs are written for Claude and read back", () => {
  assert.deepEqual(readSigns("to-coda segno; rit. @3; mf @1.5", 4), { signs: ["segno", "to-coda"], marks: [{ at: 2, text: "rit." }, { at: 0.5, text: "mf" }] });
  assert.deepEqual(readSigns("none", 4), { signs: [], marks: [] });
  for (const bad of ["D.S.", "segno segno", "none; Chorus @1", "none; rit. @9", "none; rit."]) assert.equal(readSigns(bad, 4), null, bad);
  assert.deepEqual(otherMarks([{ at: 2, text: "rit." }, { at: 0, text: "Tag" }], [{ at: 3, text: "Rit" }]), { gone: [], more: [] });
});

test("a sharp holds through a tie into the next measure", () => {
  const score = song("h. B4 | q C#5~", "e C#5 | q C#5 | e C#5 | h D5");
  assert.deepEqual(correct(score, "e C5 | q C#5 | e C#5 | h D5", [], SURE, "m2").edits, []);
  assert.deepEqual(correct(score, "e B4 | q C#5 | e C#5 | h D5", [], SURE, "m2").edits.map(brief), ["set n2.1 pitch C#5 B4 applied"]);
  const loose = song("h. B4 | q C#5", "e C#5 | q C#5 | e C#5 | h D5");
  assert.deepEqual(correct(loose, "e C5 | q C#5 | e C#5 | h D5", [], SURE, "m2").edits.map(brief), ["set n2.1 pitch C#5 C5 applied"]);
});
