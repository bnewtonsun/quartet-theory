/** The "Check notes" tab after a check that asked, corrected and remarked: one steady list of questions. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const example = new URL("./aura-lee.barbershop", import.meta.url).pathname;
const LOWER = "All three tenor notes are printed one octave lower.", ai = { kind: "ai" }, problems: string[] = [];
let server: PreviewServer, browser: Browser, page: Page;

/** The reader doubts three tenor and three lead notes in one measure. Claude has one idea about the tenor and made four corrections. */
function song(): Buffer {
  const files = unzipSync(new Uint8Array(readFileSync(example)));
  const reading = JSON.parse(strFromU8(files["reading.json"])), corrections = JSON.parse(strFromU8(files["corrections.json"]));
  for (const id of ["n13T", "n14T", "n16T", "n13L", "n14L", "n15L"]) reading.issues.push({ kind: "low-confidence", measureId: "m5", noteIds: [id], message: `The reader is unsure of the pitch of this ${id.endsWith("T") ? "tenor" : "lead"} note.` });
  corrections.contractVersion = "0.8";
  corrections.edits = [
    ...["n13T", "n14T", "n16T"].map((noteId, i) => ({ id: `e${i + 1}`, op: "set", noteId, field: "pitch", before: "D4", after: "D3", by: ai, status: "proposed", confidence: 0.5, reason: LOWER })),
    ...[["n8L", "B3", "B2"], ["n9L", "A3", "A2"]].map(([noteId, was, is], i) => ({ id: `e${i + 4}`, op: "set", noteId, field: "pitch", before: was, after: is, by: ai, confidence: 0.99, reason: "Both lead notes are printed lower." })),
  ];
  return Buffer.from(zipSync({ ...files, "reading.json": strToU8(JSON.stringify(reading)), "corrections.json": strToU8(JSON.stringify(corrections)) }));
}

before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4196 }, logLevel: "error" });
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(server.resolvedUrls!.local[0]);
  await page.setInputFiles("input[type=file]", { name: "asked.barbershop", mimeType: "application/zip", buffer: song() });
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-check");
});
after(async () => { await browser?.close(); await server?.close(); });
const list = (): Promise<string> => page.locator("#panel-body").innerText();
const scrolled = (): Promise<number> => page.locator("#panel-body").evaluate((e) => e.scrollTop);
const scrollTo = (y: number): Promise<void> => page.locator("#panel-body").evaluate((e, to) => { e.scrollTop = to; }, y);
const shot = async (name: string): Promise<void> => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

test("notes that raise the same question are asked about once, apart from what is already changed", async () => {
  assert.equal(await page.locator(".asked .task").count(), 1);
  assert.match(await page.locator(".asked .task").innerText(), /tenor[^]*one octave lower[^]*Answer/);
  assert.equal(await page.locator(".unsure .task", { hasText: "3 notes" }).count(), 1);
  assert.equal(await page.locator(".unsure .task", { hasText: "Measure 5, tenor" }).count(), 0);
  assert.equal(await page.locator(".tally").innerText(), `${await page.locator(".task, [data-word]").count()} questions for you`);
  assert.equal(await page.locator("#tab-check").innerText().then((t) => /\d+/.exec(t)?.[0]), String(await page.locator(".task, [data-word]").count()));
  assert.equal(await page.locator(".ai").count(), 1);
  assert.equal(await page.locator(".ai").isVisible(), false);
  await shot("list");
});

test("the list does not change with the chord chosen in the music, and a chord can be let go", async () => {
  const was = await list();
  await page.locator('[id="n1L"] .notehead').click();
  assert.equal(await page.locator("#tab-chord").getAttribute("aria-selected"), "true");
  await page.click("#tab-check");
  assert.equal(await list(), was);
  for (const leave of [() => page.keyboard.press("Escape"), () => page.locator(".sheet").click({ position: { x: 6, y: 6 } }), () => page.click("text=Unselect")]) {
    await page.locator('[id="n1L"] .notehead').click();
    await page.waitForSelector("g.note.picked");
    await leave();
    await page.waitForSelector("g.note.picked", { state: "detached" });
    assert.equal(await page.locator("g.note.on, .band").count(), 0);
  }
  await page.click("#tab-check");
});

test("a question shows its place, and one answer settles its notes", async () => {
  await page.locator(".asked .task").click();
  await page.waitForSelector("rect.asking");
  await page.waitForSelector(".snippet svg");
  assert.match(await list(), /Question 1 of \d/);
  await shot("question");
  await page.locator("text=Commit this alternative").or(page.locator("text=Keep it as it is")).first().waitFor({ state: "attached" });
  await page.setViewportSize({ width: 1440, height: 620 }); // too low for a whole question
  await scrollTo(500);
  assert.ok(await scrolled() > 100);
  await page.click("text=Commit this recommendation");
  await page.waitForSelector("g.note.corrected#n16T");
  assert.match(await list(), /Question 1 of \d/); // on to the next question
  assert.equal(await scrolled(), 0, "it starts at the top");
  await scrollTo(200);
  await page.click("text=Skip");
  assert.equal(await scrolled(), 0);
  await page.click("text=Back to the list");
  await scrollTo(120);
  await page.locator(".task").last().click();
  assert.equal(await scrolled(), 0);
  await page.click("text=Back to the list");
  assert.ok(await scrolled() > 0, "the list stays where it was left");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".unsure .task", { hasText: "3 notes" }).click();
  await page.waitForSelector(".snippet svg");
  await shot("several");
  await page.click("text=All of these match the page");
  await page.waitForFunction(() => !document.querySelector("g.note.doubtful#n13L"));
  if (await page.locator(".steps-bar").count()) await page.click("text=Back to the list");
  assert.equal(await page.locator(".asked").count(), 0);
});

test("a suggestion that was taken can be opened again as a whole", async () => {
  await page.locator("summary", { hasText: "Settled" }).click();
  await page.locator(".item", { hasText: "octave lower" }).click();
  await page.click("text=Undo my answer");
  await page.waitForSelector("g.note.doubtful#n16T");
  if (await page.locator(".steps-bar").count()) await page.click("text=Back to the list");
  assert.equal(await page.locator(".asked .task").count(), 1);
});

test("Claude's corrections can be found in the music and taken back together", async () => {
  await page.locator("summary", { hasText: "Changed by Claude (2)" }).click();
  await page.locator(".ai >> text=Show").click();
  await page.waitForSelector("rect.asking");
  await shot("changed");
  await page.locator(".ai >> text=Undo").click();
  await page.waitForSelector("g.note.corrected#n9L", { state: "detached" });
  assert.equal(await page.locator(".ai").count(), 0);
  assert.deepEqual(problems, []);
});
