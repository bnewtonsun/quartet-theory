/** Corrects the details of a song in the built page: title, arranger, key, tempo and style. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Download, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";
import "../../viewer/test/setup.ts";
import { openFiles, type Project } from "../../viewer/src/project.ts";

const folder = mkdtempSync(join(tmpdir(), "details-")), tune = join(folder, "Tune.musicxml");
let server: PreviewServer, browser: Browser, address: string;
const problems: string[] = [];

/** Four singers on two staves. The page has one flat, and the signature was read without it, so every B is a B natural here. */
const CHORDS = [["F4", "C4", "A3", "F2"], ["E4", "B3", "G3", "C3"], ["F4", "B3", "D3", "B2"], ["F4", "C4", "A3", "F2"]];
const line = (m: number, singer: number): string => Array.from({ length: 8 }, (_, i) => { const p = CHORDS[m][singer]; return `<note id="n${m + 1}-${singer}-${i}"><pitch><step>${p[0]}</step><octave>${p[1]}</octave></pitch><duration>1</duration><voice>${singer % 2 + 1}</voice><type>eighth</type></note>`; }).join("");
const part = (id: string, first: number): string => `<part id="${id}">${CHORDS.map((_, m) => `<measure number="${m + 1}" id="m${m + 1}">${m ? "" : `<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>${first ? "F" : "G"}</sign><line>${first ? 4 : 2}</line></clef></attributes>`}${line(m, first)}<backup><duration>8</duration></backup>${line(m, first + 1)}</measure>`).join("")}</part>`;
const SCORE = `<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>Teh Tune</work-title></work><part-list><score-part id="P1"><part-name>Tenor Lead</part-name></score-part><score-part id="P2"><part-name>Bari Bass</part-name></score-part></part-list>${part("P1", 0)}${part("P2", 2)}</score-partwise>`;

before(async () => {
  writeFileSync(tune, SCORE);
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true }); });

async function opened(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(address);
  await page.setInputFiles("input[type=file]", tune);
  await page.waitForSelector("g.note .degree");
  return page;
}
async function project(page: Page): Promise<Project> {
  await page.click("#menu-button");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save")]) as [Download, void];
  return openFiles([{ name: "tune.barbershop", bytes: new Uint8Array(readFileSync(await file.path())) }]);
}
const commit = (page: Page): Promise<void> => page.click("text=Commit these details");
const hasText = (page: Page, selector: string, words: string): Promise<unknown> => page.waitForFunction(([s, w]) => document.querySelector(s)?.textContent?.includes(w), [selector, words]);

test("a missed flat is put right with its notes and chords, and can be undone", async () => {
  const page = await opened();
  await page.click("#song-details");
  await page.fill("#details-title", "The Tune");
  await page.fill("#details-arranger", "A. Person");
  await page.selectOption("#details-signature", "-1");
  await hasText(page, "#details-effect", "24 notes follow the signature");
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "dialog.png") });
  await commit(page);
  await hasText(page, "h1", "The Tune");
  await hasText(page, ".credits", "A. Person");
  await hasText(page, ".viewer", "24 notes follow the signature");
  await page.waitForFunction(() => [...document.querySelectorAll(".sheet .chord-name")].some((t) => t.textContent?.trim() === "C7"));
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "after.png") });
  const p = await project(page);
  assert.deepEqual(p.edits.map((e) => [e.field, e.after]), [["title", "The Tune"], ["arranger", "A. Person"], ["key-signature", "-1"]]);
  assert.match(p.xml, /<fifths>0<\/fifths>/);
  await page.click("button:text-is('Undo')");
  await hasText(page, "h1", "Teh Tune");
  await page.close();
});

test("a new tempo from a chord on and swing are heard, saved, and found again in the window", async () => {
  const page = await opened(), length = (): Promise<string> => page.locator(".where .clock").last().textContent().then((t) => t ?? "");
  await page.locator('g.note[id^="n3-0-4"], [data-id="n3-0-4"]').first().click();
  await page.click("text=Repeats, tempo and loudness");
  const was = await length();
  await page.click("#tempo-from-here");
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLSelectElement>("dialog.details .detail-rows:last-of-type select")].map((s) => s.value)).then((v) => v.slice(-2)), ["2", "2"]);
  await page.keyboard.type("46");
  await page.click("#details-swing");
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "tempo.png") });
  await commit(page);
  await page.waitForSelector("dialog.details", { state: "detached" });
  await page.waitForFunction((w) => [...document.querySelectorAll(".where .clock")].at(-1)?.textContent !== w, was);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "tempo-after.png") });
  const p = await project(page);
  assert.deepEqual(p.edits.map((e) => [e.at?.measureId, e.at?.offset, e.after]), [["m1", "0", "= 92"], ["m3", "2", "= 46"], ["m1", "0", "Swing"]]);
  await page.click("#menu-button");
  await page.click("text=Song details");
  assert.equal(await page.inputValue("#details-tempo"), "92");
  assert.equal(await page.isChecked("#details-swing"), true);
  assert.equal(await page.locator("dialog.details [aria-label^='Tempo from measure 3, beat 3']").count() > 0, true);
  await page.click("dialog.details >> text=Cancel");
  await page.close();
});

test("the page reported no errors", () => { assert.deepEqual(problems, []); });
