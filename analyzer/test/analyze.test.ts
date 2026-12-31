import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type Analysis, analyze, CHORD_TYPES, CorrectionError, type Edit, isChordName } from "../src/index.ts";
import { score } from "./score.ts";

const names = (a: Analysis): string[] => a.chords.map((c) => c.name);
const functions = (a: Analysis): string[] => a.chords.map((c) => c.function);
const kinds = (a: Analysis): string[] => a.progressions.map((p) => p.kind);
/** What has one right answer. The sample's levels are made up, so they are left out with the wording and the confidence. */
const facts = (a: Analysis) => JSON.parse(JSON.stringify(a.chords, (key, value) => (["confidence", "alternatives", "explanation", "level", "balance", "balanceFrom"].includes(key) ? undefined : value)));

test("agrees with the contract's hand-made sample", async () => {
  const folder = new URL("../../contract/sample/", import.meta.url);
  const want: Analysis = JSON.parse(readFileSync(new URL("analysis.json", folder), "utf8"));
  const got = await analyze(readFileSync(new URL("score.musicxml", folder), "utf8"));
  assert.equal(got.scoreSha256, want.scoreSha256);
  assert.deepEqual(got.keys.map((k) => [k.tonic, k.mode, k.fifthsFromC, k.matchesPrinted]), [["F", "major", -1, true]]);
  assert.deepEqual(facts(got), facts(want));
});

// Three names share the notes C, Eb, G and A. Where the chord goes next decides between them.
test("C Eb G A is F9 when it falls to Bb", async () => {
  const a = await analyze(score(["F4 D4 Bb3 Bb2", "A4 Eb4 G3 C3", "F4 D4 Bb3 Bb2"], -2));
  assert.deepEqual(names(a), ["Bb", "F9", "Bb"]);
  assert.deepEqual(a.chords[1].missing, ["1"]);
  assert.match(a.chords[1].explanation, /Nobody sings the root/);
});

test("C Eb G A is Cm6 when it settles to G", async () => {
  const a = await analyze(score(["G4 D4 B3 G2", "E4 C4 G3 C3", "A4 Eb4 G3 C3", "G4 D4 B3 G2"], 1));
  assert.deepEqual(names(a), ["G", "C", "Cm6", "G"]);
  assert.equal(a.chords[2].function, "iv6");
});

test("A C Eb G is Am7b5 when it leads to D7 in G minor", async () => {
  const a = await analyze(score(["G4 D4 Bb3 G2", "G4 Eb4 C4 A2", "F#4 C4 A3 D3", "G4 D4 Bb3 G2"], -2));
  assert.deepEqual(names(a), ["Gm", "Am7b5", "D7", "Gm"]);
  assert.deepEqual(functions(a), ["i", "iiø7", "V7", "i"]);
  assert.ok(kinds(a).includes("ii-V-I"));
});

// The chord outline of "Down Our Way" as published by Barbershop Arranging: A Modern Guide, voiced for this test.
test("follows a published barbershop circle of fifths, with its tritone substitute", async () => {
  const a = await analyze(score(["F4 D4 Bb3 Bb2", "F#4 C4 A3 D3", "F4 B3 G3 G2", "E4 Bb3 G3 C3", "Eb4 A3 F3 F2", "Eb4 A3 Gb3 Cb3", "D4 Bb3 F3 Bb2"], -2));
  assert.deepEqual(names(a), ["Bb", "D7", "G7", "C7", "F7", "Cb7", "Bb"]);
  assert.deepEqual(functions(a), ["I", "V7/vi", "V7/ii", "V7/V", "V7", "subV7", "I"]);
  assert.deepEqual(a.chords[5].standsFor, { name: "F7", root: "F", fifthsFromC: -1, relation: "tritone-substitute" });
  const circle = a.progressions.find((p) => p.kind === "circle-of-fifths");
  assert.deepEqual(circle?.chordIds, ["c2", "c3", "c4", "c5", "c6", "c7"]);
});

test("a seventh on the fourth step is not treated as leading down a fifth", async () => {
  const a = await analyze(score(["G4 E4 C4 C3", "A4 Eb4 C4 F3", "G4 E4 C4 C3"]));
  assert.deepEqual(functions(a), ["I", "IV7", "I"]);
});

test("a diminished chord is spelled as the arranger printed it", async () => {
  const a = await analyze(score(["G4 E4 C4 C3", "G4 E4 Bb3 C#3", "F4 D4 A3 D3", "F4 D4 B3 G2", "G4 E4 C4 C3"]));
  assert.equal(a.chords[1].name, "C#dim7");
  assert.equal(a.chords[1].function, "vii°7/ii");
});

test("finds a printed key change", async () => {
  const up = (notes: string, key: number) => score([notes], key);
  assert.equal((await analyze(up("G4 E4 C4 C3", 0))).keys[0].tonic, "C");
  const first = ["G4 E4 C4 C3", "F4 D4 B3 G2", "G4 E4 C4 C3"], second = ["Ab4 F4 Db4 Db3", "Gb4 Eb4 C4 Ab2", "Ab4 F4 Db4 Db3"];
  let measure = 0;
  const xml = score([...first, ...second]).replaceAll(/<measure number="4" id="m4">/g, (m) => { measure++; return `${m}<attributes><key><fifths>-5</fifths></key></attributes>`; });
  assert.equal(measure, 2);
  const a = await analyze(xml);
  assert.deepEqual(a.keys.map((k) => [k.measureId, k.tonic, k.mode, k.matchesPrinted]), [["m1", "C", "major", true], ["m4", "Db", "major", true]]);
  assert.equal(a.chords[3].keyIndex, 1);
});

test("tells minor from its relative major", async () => {
  const a = await analyze(score(["E4 C4 A3 A2", "F4 D4 A3 D3", "E4 D4 G#3 E3", "E4 C4 A3 A2"]));
  assert.deepEqual([a.keys[0].tonic, a.keys[0].mode], ["A", "minor"]);
});

test("names mixolydian and dorian only when their special note is used throughout", async () => {
  const mixolydian = ["D4 B3 G3 G2", "C4 A3 F3 F2", "E4 C4 G3 C3", "D4 B3 G3 G2", "C4 A3 F3 F2", "D4 B3 G3 G2"];
  assert.deepEqual((await analyze(score(mixolydian))).keys.map((k) => [k.tonic, k.mode, k.matchesPrinted]), [["G", "mixolydian", true]]);
  const dorian = ["D4 A3 F3 D3", "D4 B3 G3 G2", "D4 A3 F3 D3", "E4 C4 G3 C3", "D4 B3 G3 G2", "D4 A3 F3 D3"];
  assert.deepEqual((await analyze(score(dorian))).keys.map((k) => [k.tonic, k.mode, k.matchesPrinted]), [["D", "dorian", true]]);
});

test("names nothing for a unison or a lone voice", async () => {
  const a = await analyze(score(["C4 C4 C4 C3", "- E4 - -", "G4 E4 C4 C3"]));
  assert.deepEqual(names(a), ["N.C.", "N.C.", "C"]);
  assert.ok(a.chords[0].root === null && a.chords[0].motion === undefined && a.chords[0].function === "");
});

test("points at a misread note and does not change it", async () => {
  const good = ["C4 A3 F3 F2", "C4 A3 F#3 D3", "D4 B3 F3 G2", "E4 Bb3 G3 C3", "F4 A3 C3 F2"];
  assert.deepEqual((await analyze(score(good, -1))).suspectNotes, []);
  const a = await analyze(score(good.with(2, "D4 C4 F3 G2").with(4, "F4 B3 C3 F2"), -1));
  assert.ok(a.suspectNotes.some((s) => s.noteId === "n5L" && s.suggestedPitch === "A3"), JSON.stringify(a.suspectNotes));
  assert.equal(a.chords[4].members[1].printed, "B3");
});

test("every sung note gets a number or a reason", async () => {
  const xml = readFileSync(new URL("../../contract/sample/score.musicxml", import.meta.url), "utf8");
  const a = await analyze(xml);
  const ids = [...xml.matchAll(/<note id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(new Set(a.chords.flatMap((c) => c.members.map((m) => m.noteId))), new Set(ids));
});

// Both of these were learned from chord names a singer had written on two arrangements.
test("a sixth chord may leave out its fifth when the bass sings the root", async () => {
  const a = await analyze(score(["Db4 G3 Eb3 Bb2", "Eb4 C4 G3 Eb3", "Db4 Bb3 G3 Eb3", "C4 Ab3 Eb3 Ab2"], -4));
  assert.deepEqual(names(a), ["Eb7", "Eb6", "Eb7", "Ab"]);
});

test("a ninth without its root is still a ninth when it slides through the tritone substitute", async () => {
  const a = await analyze(score(["D4 B3 G3 G2", "C#4 B3 G3 E3", "Db4 Bb3 G3 Eb3", "C4 A3 F#3 D3", "D4 B3 G3 G2"], 1));
  assert.deepEqual(names(a), ["G", "A9", "Eb7", "D7", "G"]);
});

test("notices a repeated measure whose accidental differs", async () => {
  const phrase = ["C4 Ab3 Eb3 Ab2", "D4 Bb3 Ab3 F3", "Db4 G3 Bb3 Eb3", "C4 Ab3 Eb3 Ab2"];
  const quarter = (bar: string[]): string[] => [0, 1, 2, 3].map((v) => bar.map((c) => c.split(" ")[v]).join(" "));
  const build = (measures: string[][]): string => {
    const part = (id: string, voices: number[]): string => `<part id="${id}">${measures.map((bar, m) => `<measure number="${m + 1}" id="m${m + 1}">${m ? "" : "<attributes><divisions>1</divisions><key><fifths>-4</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"}${voices.map((v, k) =>
      quarter(bar)[v].split(" ").map((n, i) => `<note id="m${m + 1}v${v}n${i}"><pitch><step>${n[0]}</step><alter>${n.includes("b") ? -1 : 0}</alter><octave>${n.at(-1)}</octave></pitch><duration>1</duration><voice>${k + 1}</voice></note>`).join("")).join("<backup><duration>4</duration></backup>")}</measure>`).join("")}</part>`;
    return `<score-partwise version="4.0"><part-list/>${part("P1", [0, 1])}${part("P2", [2, 3])}</score-partwise>`;
  };
  assert.deepEqual((await analyze(build([phrase, phrase]))).suspectNotes, []);
  const a = await analyze(build([phrase, phrase.with(1, "Db4 Bb3 Ab3 F3")]));
  const [suspect] = a.suspectNotes;
  assert.deepEqual([suspect?.noteId, suspect?.suggestedPitch], ["m2v0n1", "D4"]);
  assert.match(suspect.reason, /measure 1/);
});

const chordEdit = (id: string, measureId: string, after: string, duration = "4", more: Partial<Edit> = {}): Edit =>
  ({ id, op: "set", field: "chord-name", at: { measureId, offset: "0" }, duration, after, by: { kind: "person" }, ...more });
const keyEdit = (id: string, measureId: string, after: string, more: Partial<Edit> = {}): Edit =>
  ({ id, op: "set", field: "key", at: { measureId, offset: "0" }, after, by: { kind: "person" }, ...more });

test("agrees with the contract's sample project, which names a chord and a key", async () => {
  const folder = new URL("../../contract/sample-project/", import.meta.url);
  const read = (name: string): string => readFileSync(new URL(name, folder), "utf8");
  const want: Analysis = JSON.parse(read("corrected/analysis.json"));
  const got = await analyze(read("corrected/score.musicxml"), JSON.parse(read("reading.json")).voices, JSON.parse(read("corrections.json")).edits);
  assert.deepEqual(got.keys, want.keys);
  assert.deepEqual(facts(got), facts(want));
  assert.equal(got.chords[4].confidence, 1);
});

test("a named chord holds past the barline, and the rest is worked out around it", async () => {
  const xml = score(["F4 D4 Bb3 Bb2", "A4 Eb4 G3 C3", "A4 Eb4 G3 C3", "F4 D4 Bb3 Bb2"], -2);
  const a = await analyze(xml, undefined, [chordEdit("e1", "m2", "Cm6", "8")]);
  assert.deepEqual(names(a), ["Bb", "Cm6", "Cm6", "Bb"]);
  assert.deepEqual(a.chords.map((c) => c.fromCorrection), [undefined, "e1", "e1", undefined]);
  assert.deepEqual(a.chords[1].members.map((m) => m.degree), ["6", "b3", "5", "1"]);
  assert.equal(a.chords[1].alternatives[0].name, "F9");
});

test("a named chord helps to name its neighbors", async () => {
  const xml = score(["G4 D4 B3 G2", "A4 Eb4 G3 C3", "G4 D4 Bb3 G2"], 1);
  assert.deepEqual(names(await analyze(xml)), ["G", "Cm6", "Gm"]);
  assert.deepEqual(names(await analyze(xml, undefined, [chordEdit("e1", "m3", "Bb6")])), ["G", "F9", "Bb6"]);
});

test("a named chord keeps its spelling, and other notes become non-chord tones", async () => {
  const a = await analyze(score(["E4 C4 G3 C3", "E4 Bb3 C#4 F#2", "E4 C4 G3 C3"]), undefined, [chordEdit("e1", "m2", "Gb7"), chordEdit("e2", "m3", "Am")]);
  assert.deepEqual(names(a), ["C", "Gb7", "Am"]);
  assert.deepEqual(a.chords[1].members.map((m) => m.spelled), ["Fb4", "Bb3", "Db4", "Gb2"]);
  assert.deepEqual(a.chords[2].members.map((m) => m.degree), ["5", "b3", "non-chord", "b3"]);
  assert.deepEqual(a.chords[2].missing, ["1"]);
});

test("the later of two names wins, but the AI check never overrides a person", async () => {
  const xml = score(["E4 C4 G3 C3", "D4 B3 G3 G2", "E4 C4 G3 C3"]);
  const middle = async (...edits: Edit[]): Promise<string | undefined> => (await analyze(xml, undefined, edits)).chords[1].fromCorrection;
  assert.equal(await middle(chordEdit("e1", "m2", "G7"), chordEdit("e2", "m2", "G")), "e2");
  assert.equal(await middle(chordEdit("e1", "m2", "G7"), chordEdit("e2", "m2", "G", "4", { by: { kind: "ai" } })), "e1");
  assert.equal(await middle(chordEdit("e1", "m2", "G7", "4", { status: "undone" })), undefined);
});

test("a named key holds until the next change that the analyzer hears", async () => {
  const inC = ["E4 C4 G3 C3", "F4 B3 G3 G2", "E4 C4 G3 C3"], inE = ["E4 B3 G#3 E2", "D#4 A3 F#3 B2", "E4 B3 G#3 E2"];
  const xml = score([...inC, ...inC, ...inE, ...inE]);
  const keys = async (...edits: Edit[]): Promise<string[]> => (await analyze(xml, undefined, edits)).keys.map((k) => `${k.measureId} ${k.tonic} ${k.mode} ${k.fromCorrection ?? ""}`.trim());
  assert.deepEqual(await keys(), ["m1 C major", "m7 E major"]);
  assert.deepEqual(await keys(keyEdit("e1", "m1", "C lydian")), ["m1 C lydian e1", "m7 E major"]);
  assert.deepEqual(await keys(keyEdit("e1", "m4", "G major")), ["m1 C major", "m4 G major e1", "m7 E major"]);
  const roles = await analyze(xml, undefined, [keyEdit("e1", "m1", "G major")]);
  assert.deepEqual(functions(roles).slice(0, 3), ["IV", "V7/IV", "IV"]);
});

test("accepts N.C., and reports a name it does not know instead of guessing", async () => {
  const xml = score(["E4 C4 G3 C3", "F4 B3 G3 G2", "E4 C4 G3 C3"]);
  const a = await analyze(xml, undefined, [chordEdit("e1", "m2", "N.C.")]);
  assert.deepEqual([a.chords[1].name, a.chords[1].root, a.chords[1].fromCorrection], ["N.C.", null, "e1"]);
  const refuses = (edit: Edit, message: RegExp) => assert.rejects(analyze(xml, undefined, [edit]), (e) => e instanceof CorrectionError && e.editId === "e9" && message.test(e.message));
  await refuses(chordEdit("e9", "m2", "G7#11"), /"G7#11"/);
  await refuses(keyEdit("e9", "m1", "C blues"), /"C blues"/);
  await refuses(chordEdit("e9", "m40", "G7"), /"m40"/);
  assert.deepEqual(["Bb7", "F#m7b5", "N.C.", "H7", "Bb7#11", "toString"].map(isChordName), [true, true, true, false, false, false]);
  assert.ok(CHORD_TYPES.every((t) => isChordName(`Eb${t.suffix}`)));
});

const sure = (a: Analysis): boolean[] => a.chords.map((c) => c.confidence >= 0.8);

// Singers name a chord by every note in it, so these are settled and should not be shown as doubtful.
test("C E A C over C, between two F chords, is a sure C6", async () => {
  const a = await analyze(score(["F4 C4 A3 F3", "C5 A4 E4 C3", "F4 C4 A3 F3"], -1));
  assert.deepEqual(names(a), ["F", "C6", "F"]);
  assert.deepEqual(sure(a), [true, true, true]);
});

test("a seventh chord is not doubted because its triad would fit too", async () => {
  const a = await analyze(score(["F4 C4 A3 F3", "E4 Bb3 G3 C3", "F4 C4 A3 F3"], -1));
  assert.deepEqual(names(a), ["F", "C7", "F"]);
  assert.ok(sure(a)[1]);
  assert.ok(a.chords[1].alternatives.every((x) => x.name !== "C"));
});

test("a passing flat sixth that falls to the fifth does not make an augmented seventh", async () => {
  // D7 for two beats, Bb on the third, and A again on the fourth, all in one measure.
  const xml = score(["G4 D4 B3 G2", { notes: "F#4 C4 A3 D3", quarters: 2 }, { notes: "F#4 C4 Bb3 D3", quarters: 1 }, { notes: "F#4 C4 A3 D3", quarters: 1 }, "G4 D4 B3 G2"], 1)
    .replaceAll(/<\/measure><measure number="[34]" id="m[34]">/g, "");
  const a = await analyze(xml);
  assert.deepEqual([...new Set(names(a))], ["G", "D7"]);
  assert.ok(sure(a).every(Boolean));
});

test("a diminished seventh is named for where it goes, or else for its bass", async () => {
  const up = await analyze(score(["G4 D4 B3 G2", "A4 Eb4 C4 F#3", "B4 D4 G3 G3"], 1));
  assert.equal(names(up)[1], "F#dim7");
  const stays = await analyze(score(["G4 E4 C4 C3", "F#4 D#4 A3 C3", "G4 E4 C4 C3"]));
  assert.equal(names(stays)[1], "Cdim7");
});

test("the harmony questions a note only where the reader doubts it", async () => {
  const xml = score(["C4 A3 F3 F2", "C4 A3 F#3 D3", "D4 C4 F3 G2", "E4 Bb3 G3 C3", "F4 B3 C3 F2"], -1);
  const about = async (pitch?: number): Promise<string[]> =>
    (await analyze(xml, undefined, [], pitch === undefined ? {} : { n5L: { confidence: { pitch } } })).suspectNotes.map((s) => s.noteId);
  assert.ok((await about(0.6)).includes("n5L"));
  assert.ok(!(await about(0.99)).includes("n5L"));
  assert.ok((await about()).includes("n5L"));
});

test("a common chord raises no question when nothing is known about the reading", async () => {
  // G7 with its seventh in the bass, and a walking tenor.
  const a = await analyze(score(["G4 D4 B3 G3", "G4 D4 B3 F3", "G4 C4 G3 E3", "F4 D4 B3 G2", "E4 C4 G3 C3"]));
  assert.equal(a.chords[1].name, "G7");
  assert.deepEqual(a.suspectNotes, []);
});

test("a second name for the same notes does not put a chord in doubt, but is still offered", async () => {
  const a = await analyze(score(["G4 C4 Bb3 E3", "A4 C4 F3 F2", "F4 D4 A3 C3", "G4 C4 Bb3 E3", "A4 C4 F3 F2"], -1));
  assert.equal(a.chords[2].name, "F6");
  assert.ok(sure(a)[2]);
  assert.deepEqual(a.chords[2].alternatives.map((x) => x.name), ["Dm7"]);
});

test("a held bass under a passing chord does not put the chord in doubt", async () => {
  const a = await analyze(score(["F4 F4 Db4 Ab3", { notes: "G4 Eb4 Bb3 Ab3", quarters: 1 }, "Ab4 Eb4 C4 Ab3"], -4));
  assert.equal(a.chords[1].name, "Eb");
  assert.ok(sure(a)[1]);
});

test("a voice that arrives half a beat late makes no chord of its own", async () => {
  const a = await analyze(score(["B3 G3 D3 G2", { notes: "C4 G3 F#3 D3", quarters: 0.5 }, "C4 A3 F#3 D3", "B3 G3 D3 G2"], 1).replaceAll("<divisions>1<", "<divisions>2<").replaceAll(/<duration>([\d.]+)</g, (_, d) => `<duration>${Number(d) * 2}<`));
  assert.deepEqual(names(a), ["G", "D7", "D7", "G"]);
});

test("a suspended second is named for its suspended fourth, unless a person says otherwise", async () => {
  const xml = score(["G4 D4 G3 C3"]);
  assert.deepEqual(names(await analyze(xml)), ["Gsus4"]);
  const a = await analyze(xml, undefined, [chordEdit("e1", "m1", "Csus2")]);
  assert.deepEqual([a.chords[0].name, a.chords[0].members.map((m) => m.degree)], ["Csus2", ["5", "2", "5", "1"]]);
});
