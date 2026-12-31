import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutMap, PAPERS, type MapSheet, type Shape } from "../src/mappdf.ts";
import { blank, type Melody } from "../src/plan.ts";

/** About as wide as the letters of the app's font. */
const measure = (words: string, _: string, size: number): number => words.length * size * 0.5;
/** A song of `count` sections with 8 measures each, two phrases in each, and a note and texts for every section. */
function sheet(count: number, more = 0): MapSheet {
  const song: Melody = { bars: [], notes: [], phrases: [], length: count * 32 };
  for (let i = 0; i < count * 8; i++) song.bars.push({ id: `m${i}`, at: i * 4, length: 4, number: `${i + 1}`, heading: "" });
  for (let i = 0; i < count * 32; i++) song.notes.push({ at: i, length: 1, midi: 60 + (i % 7), step: 28 + (i % 5), word: `w${i}` });
  for (let i = 0; i < count * 2; i++) song.phrases.push({ from: i * 16, to: i * 16 + 16, words: song.notes.slice(i * 16, i * 16 + 16).map((n) => n.word).join(" ") });
  const plan = blank(song, Array.from({ length: count }, (_, i) => ({ from: i * 8, letter: "ABC"[i % 3], name: `Part ${i + 1}` })));
  plan.line = plan.line.map((_, i) => (Math.sin(i / 30) + 1) / 2);
  plan.sections.forEach((s, i) => { s.happens = `Happens${i} and a few more words about it`; if (i > 2) s.change = `Change${i}`; });
  plan.notes = Array.from({ length: count + more }, (_, i) => ({ id: `n${i}`, at: (i * song.length) / (count + more), kind: i % 2 ? "story" as const : "singing" as const, text: `Note${i} for the singers` }));
  Object.assign(plan, { peak: song.length - 1, story: "Theme of it all", hooks: [16] });
  return { title: "A song", credits: "Somebody", song, plan };
}
const words = (shapes: Shape[]): string => shapes.flatMap((s) => (s.kind === "text" ? s.words : [])).join(" ");

for (const [name, map] of [["a short song", sheet(2)], ["a long song", sheet(12)], ["a very long song", sheet(26)], ["a song full of notes", sheet(6, 60)]] as const) test(`${name} fits on every page size with all of its words`, () => {
  for (const paper of Object.values(PAPERS)) {
    const page = layoutMap(map, paper, measure), all = ` ${words(page.shapes)} `;
    for (const s of page.shapes) {
      const [xs, ys] = s.kind === "text" ? [[s.x, s.x + measure(s.words, s.style, s.size)], [s.y - s.size * 0.8, s.y]] : s.kind === "box" ? [[s.x, s.x + s.width], [s.y, s.y + s.height]] : s.kind === "dot" ? [[s.x], [s.y]] : [s.points.map((p) => p[0]), s.points.map((p) => p[1])];
      assert.ok(xs.every((x) => x >= 10 && x <= paper.width - 10) && ys.every((y) => y >= 10 && y <= paper.height - 10), `${paper.name}: ${JSON.stringify(s)}`);
    }
    for (const n of map.song.notes) assert.ok(all.includes(` ${n.word} `), `${paper.name}: ${n.word}`);
    map.plan.notes.forEach((_, i) => assert.ok(all.includes(` Note${i} `)));
    map.plan.sections.forEach((s, i) => assert.ok(all.includes(` Happens${i} `) && (!s.change || all.includes(` Change${i} `))));
    assert.match(all, /Theme of it all/);
    assert.match(all, /High point/);
    if (map !== undefined && name !== "a very long song") assert.ok(page.smallest >= 6.5, `${paper.name}: ${page.smallest}`);
  }
});

test("a larger page has larger words, or the usual ones", () => {
  const map = sheet(12);
  assert.ok(layoutMap(map, PAPERS.tabloid, measure).smallest >= layoutMap(map, PAPERS.letter, measure).smallest);
  assert.equal(layoutMap(sheet(2), PAPERS.letter, measure).lines, 1);
});
test("a map without anything on it can be printed, to draw on", () => {
  const { song } = sheet(3), page = layoutMap({ title: "A song", credits: "", song, plan: blank(song, [{ from: 0, letter: "A", name: "" }]) }, PAPERS.letter, measure);
  assert.ok(!page.shapes.some((s) => s.kind === "curve"));
});
test("the line of the chords is on the page when it is given, and the legend leaves room for the rest", () => {
  const map = sheet(4), chords = Array.from({ length: 64 }, (_, i) => ({ at: i * 2, length: 2, value: (i % 5) / 5, doubtful: i % 9 === 8 }));
  assert.doesNotMatch(words(layoutMap(map, PAPERS.letter, measure).shapes), /Consonant/);
  const { shapes } = layoutMap({ ...map, chords }, PAPERS.letter, measure), foot = shapes.filter((s) => s.kind === "text").filter((s) => s.y > PAPERS.letter.height - 40).sort((a, b) => a.x - b.x);
  assert.match(words(shapes), /Consonant.*Bowling/);
  assert.ok(shapes.some((s) => s.kind === "line" && s.color === "#1f6f5c" && s.dash));
  foot.slice(1).forEach((s, i) => assert.ok(s.x >= foot[i].x + measure(foot[i].words, foot[i].style, foot[i].size) - 0.01, foot.map((f) => f.words).join(" | ")));
});
