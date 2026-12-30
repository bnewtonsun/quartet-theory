/** Corrects the details of a song in the built page: title, arranger, key, tempo and style. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true }); });

async function opened(score = SCORE): Promise<Page> {
  writeFileSync(tune, score);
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
  await page.click("#details-tab-key");
  await page.selectOption("#details-signature", "-1");
  await page.hover("text=What does this do?");
  assert.match(await page.locator("#details-key-help").innerText(), /No note moves on the staff/);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "key.png") });
  await page.focus("text=What does this do?");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#details-key-help"), false);
  assert.equal(await page.isVisible("dialog.details"), true);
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
  await page.click("#details-tab-swing");
  await page.click(".swing-ticks button:has-text('Triplet')");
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
  assert.match(await page.locator(".swing-said").textContent() ?? "", /Triplet · 2:1/);
  assert.equal(await page.locator("dialog.details [aria-label^='Tempo from measure 3, beat 3']").count() > 0, true);
  await page.click("dialog.details >> text=Cancel");
  await page.close();
});

test("swing can be tried, set by degrees and changed partway", async () => {
  const page = await opened();
  await page.click("#song-details");
  await page.focus("#details-tab-info");
  await page.keyboard.press("End");
  await page.focus("#details-swing");
  await page.keyboard.press("PageUp");
  assert.match(await page.locator(".swing-said").textContent() ?? "", /Septuplet · 4:3 · 57.1%/);
  await page.keyboard.press("ArrowRight");
  await page.click("#details-add-swing");
  await page.locator("[aria-label='Measure where the swing changes']").selectOption("2");
  // Dragging close to a named amount lands on it.
  const box = (await page.locator("#details-swing").boundingBox())!, there = (share: number): number => box.x + 8 + (box.width - 16) * (share - 50) / 25;
  await page.mouse.move(there(55), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(there(62.2), box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.match(await page.locator(".swing-said").textContent() ?? "", /Golden ratio · 5:3 · 62.5%/);
  assert.match(await page.locator("#swing-reach").textContent() ?? "", /about 8 beats in this stretch/);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "swing.png") });
  await page.click("#swing-play");
  await page.waitForSelector(".swing-now[visibility=visible]", { state: "attached" });
  await page.waitForTimeout(3500); // longer than one time through
  assert.equal(await page.textContent("#swing-play"), "Stop");
  if (process.env.SHOTS) { await page.locator(".swing-try").scrollIntoViewIfNeeded(); await page.screenshot({ path: join(process.env.SHOTS, "swing-play.png") }); }
  await page.click("#swing-song");
  assert.deepEqual([await page.textContent("#swing-play"), await page.textContent("#swing-song")], ["Play the pattern", "Stop"]);
  await page.click("#swing-song");
  assert.equal(await page.textContent("#swing-song"), "Hear it in the song");
  await commit(page);
  await page.waitForSelector("dialog.details", { state: "detached" });
  await page.waitForFunction(() => document.querySelector(".sheet")?.textContent?.includes("62.5%"));
  const p = await project(page);
  assert.deepEqual(p.edits.map((e) => [e.at?.measureId, e.after]), [["m1", "Swing 57.6%"], ["m3", "Swing 62.5%"]]);
  await page.close();
});

test("a song in 6/8 says why it doesn't swing, and an empty tempo is shown", async () => {
  const page = await opened(SCORE.replaceAll("<beats>4</beats><beat-type>4</beat-type>", "<beats>8</beats><beat-type>8</beat-type>"));
  await page.click("#song-details");
  await page.click("#details-tab-tempo");
  await page.click("#details-add-tempo");
  await page.click("#details-tab-swing");
  assert.match(await page.locator("#swing-none").textContent() ?? "", /no pairs to swing/);
  await commit(page);
  assert.equal(await page.isVisible("#details-page-tempo"), true);
  await page.close();
});

test("notes about the song are saved and stand in the clean copy", async () => {
  const page = await opened();
  await page.click("#song-details");
  await page.click("#details-notes");
  await page.click("#notes-heading");
  await page.keyboard.type("Our plan");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Start ");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("softly");
  await page.keyboard.press("Control+b");
  await page.keyboard.type(" and grow.");
  await page.keyboard.press("Enter");
  await page.click("#notes-list");
  await page.keyboard.type("Breathe together");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Watch the lead");
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "notes.png") });
  await commit(page);
  const text = "# Our plan\nStart **softly** and grow.\n- Breathe together\n- Watch the lead\n";
  await page.waitForSelector("dialog.details", { state: "detached" });
  assert.equal(new TextDecoder().decode((await project(page)).extras["viewer/song-notes.md"]), text);
  await page.click("#song-details");
  assert.equal(await page.locator("#details-notes h3").textContent(), "Our plan");
  await commit(page); // Nothing has changed.
  await page.click("#menu-button");
  await page.click("#export-menu summary");
  await page.click("#export-menu button:has-text('Clean new copy')");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("dialog >> text=Export PDF")]) as [Download, void], copy = join(process.env.SHOTS ?? folder, "notes.pdf");
  await file.saveAs(copy);
  if (spawnSync("pdftotext", ["-v"]).status === 0) {
    const all = execFileSync("pdftotext", ["-layout", copy, "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
    assert.match(all, /Quartet Theory additions .*which the user wrote\..* Notes Our plan Start softly and grow\. • Breathe together • Watch the lead/);
  }
  await page.close();
});

test("the page reported no errors", () => { assert.deepEqual(problems, []); });
