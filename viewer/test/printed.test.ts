import assert from "node:assert/strict";
import { test } from "node:test";
import type { PageText } from "../src/contract.ts";
import { linesOf, type Piece, sortOut, sortPrinted, type Spans } from "../src/printed.ts";

const piece = (text: string, x: number, y: number, w: number, h = 0.015): Piece => ({ text, box: [x, y, w, h] });
const line = (role: string, text: string, page: number, y: number, x = 0.3, h = 0.015): PageText => ({ role, text, confidence: 0.99, page, box: [x, y, 0.4, h] });
const spans: Spans = new Map([[1, { top: 0.2, bottom: 0.8 }], [2, { top: 0.1, bottom: 0.8 }], [3, { top: 0.1, bottom: 0.4 }]]);

test("pieces on one line are joined, and columns stay apart", () => {
  const lines = linesOf([piece("by Paul", 0.2, 0.1, 0.05), piece("Music", 0.14, 0.1, 0.05), piece("Arranged", 0.7, 0.1, 0.1), piece("below", 0.14, 0.12, 0.05)], 1.3);
  assert.deepEqual(lines.map((l) => l.text), ["Music by Paul", "Arranged", "below"]);
});

test("credits that an older reader mixed up are put right with the words of the PDF", () => {
  const mixed: PageText[] = [line("copyright", "RIVER, 1 Copyright Arranged and 1974 by STARS Adam Samples", 1, 0.04)];
  const pages = new Map([[1, [piece("RIVER, and STARS", 0.3, 0.04, 0.4, 0.03), piece("Arranged by Adam", 0.6, 0.1, 0.3), piece("doo doo doo", 0.2, 0.17, 0.5), piece("Copyright 1974 Samples", 0.3, 0.93, 0.4)]]]);
  assert.deepEqual(sortOut(mixed, pages, spans).map((t) => [t.role, t.text]), [["title", "RIVER, and STARS"], ["arranger", "Arranged by Adam"], ["copyright", "Copyright 1974 Samples"]]);
});

test("a page whose words are not in the PDF keeps what the reader gave", () => {
  const texts = [line("title", "Something Else Entirely", 1, 0.04)];
  assert.deepEqual(sortOut(texts, new Map([[1, [piece("Watermark", 0.3, 0.04, 0.4)]]]), spans), texts);
});

test("notes are kept from the top and bottom of every page, and repeated page headings are not", () => {
  const { head, foot, rest } = sortPrinted([
    line("title", "River and Stars", 1, 0.04), line("arranger", "Arranged by Adam", 1, 0.1), line("other", "Chorus", 1, 0.15), line("copyright", "Copyright 1974", 1, 0.93), line("other", "Sing it slowly.", 1, 0.82),
    line("other", "RIVER AND STARS, p. 2", 2, 0.03), line("other", "*Or the low note", 2, 0.05), line("other", "doo doo", 2, 0.07), line("copyright", "Copyright 1974", 2, 0.93),
    line("other", "Springfield", 3, 0.45), line("performance-note", "History of the song", 3, 0.6), line("other", "River and Stars", 4, 0.03), line("other", "About the arranger", 4, 0.1),
  ], "River and Stars", spans, new Set(["doo"]), ["Chorus"]);
  const texts = (all: PageText[]): string[] => all.map((t) => t.text);
  assert.deepEqual([texts(head), texts(foot)], [["River and Stars", "Arranged by Adam"], ["Copyright 1974"]]);
  assert.deepEqual(rest.map((r) => [r.page, r.where, texts(r.lines)]), [[1, "bottom", ["Sing it slowly."]], [2, "top", ["*Or the low note"]], [3, "end", ["Springfield", "History of the song"]], [4, "page", ["About the arranger"]]]);
});

test("credits without places, as in a MusicXML file, go where they usually are", () => {
  const { head, foot, rest } = sortPrinted([{ role: "title", text: "Song", confidence: 1 }, { role: "arranger", text: "Arr. Ann", confidence: 1 }, { role: "copyright", text: "© Ann", confidence: 1 }, { role: "other", text: "A note", confidence: 1 }], "Song", new Map(), new Set(), []);
  assert.deepEqual([head.map((t) => t.text), foot.map((t) => t.text), rest.map((r) => r.lines[0].text)], [["Song", "Arr. Ann"], ["© Ann"], ["A note"]]);
});

test("a name below a credit stays, even when it was taken for sung words", () => {
  const by = line("arranger", "Arrangement by", 1, 0.13), name = line("other", "PAUL SAMPLE", 1, 0.147);
  const { head } = sortPrinted([line("title", "Song", 1, 0.04), by, name], "Song", spans, new Set(["PAUL", "SAMPLE"]), []);
  assert.deepEqual(head.map((t) => t.text), ["Song", "Arrangement by", "PAUL SAMPLE"]);
});
