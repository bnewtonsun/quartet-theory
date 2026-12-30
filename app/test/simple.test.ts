/** The simple view: what it shows, that it follows one part, and that everything comes back. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const example = new URL("./aura-lee.barbershop", import.meta.url).pathname;
let server: PreviewServer, browser: Browser, page: Page;
const problems: string[] = [];
before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4203 }, logLevel: "error" });
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  page = await browser.newPage({ viewport: { width: 1060, height: 760 }, deviceScaleFactor: process.env.KEEP ? 2 : 1 });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(server.resolvedUrls!.local[0]);
});
after(async () => { await browser?.close(); await server?.close(); });
const shot = async (name: string): Promise<void> => { if (process.env.KEEP) await page.screenshot({ path: `${process.env.KEEP}/${name}.png` }); };
const tabs = (): Promise<string[]> => page.locator(".tabs [role=tab] > span:last-child").allTextContents();
const mine = (): Promise<string[]> => page.evaluate(() => [...new Set([...document.querySelectorAll(".sheet .my-part")].map((g) => g.id.at(-1)!))]);
const pressed = (): Promise<string | null> => page.locator("#bar-simple [aria-pressed=true]").first().textContent();
const open = async (): Promise<void> => { await page.setInputFiles("input[type=file]", example); await page.waitForSelector(".loaded g.note"); };

test("the app starts with everything, and the start screen offers the simple view", async () => {
  assert.ok(await page.isChecked("#view-full"));
  await shot("start-full");
  await open();
  await page.waitForSelector("g.note .degree");
  assert.deepEqual(await tabs(), ["Chord", "Check", "First pitch", "Notes"]);
  assert.ok(await page.isHidden("#view-mode"), "nobody asked for it yet");
  assert.ok(await page.isHidden("#i-sing"));
});

test("the simple view leaves out what is for studying and correcting", async () => {
  await page.click("#bar-view");
  await page.locator("#bar-view-row >> text=Tenor").click(); // a hidden part comes back
  await page.click("#tab-check");
  await page.click("#menu-button");
  await page.click("#view-entry");
  await page.waitForSelector(".simple .sheet .my-part");
  await page.waitForFunction(() => document.querySelectorAll(".sheet g.staff").length && !document.querySelector(".sheet .degree"));
  assert.deepEqual(await tabs(), ["Chord", "First pitch", "My part"]);
  for (const gone of ["#song-map", "#song-details", ".bar-tabs", "#bar-view-row", "#bar-hear-row", "#bar-control-row"]) assert.ok(await page.isHidden(gone), gone);
  assert.equal(await page.locator(".panel .circle").count(), 0);
  assert.equal(await page.locator(".sheet .degree, .sheet .melody path, .sheet .loudness *").count(), 0);
  assert.deepEqual(await mine(), ["L"]);
  await page.locator('[id="n1T"] .notehead').click();
  assert.equal(await page.locator(".members .picked th").innerText(), "Lead");
  assert.equal(await page.locator(".members button, .naming, .runs, #adjust-balance").count(), 0);
  await page.locator('[id="n1L"] .syl').click();
  assert.equal(await page.locator(".panel input").count(), 0, "a click on a word opens no editor");
  await shot("chord");
  await page.click("#menu-button");
  assert.deepEqual((await page.locator("#menu button:visible strong").allTextContents()).filter((t) => t !== "Save as…"), ["Open", "Save", "Show everything", "User guide", "About"]);
  await page.keyboard.press("Escape");
});

test("everything follows the chosen part", async () => {
  await page.selectOption("#i-sing", "R");
  await page.waitForFunction(() => document.querySelector('.sheet .my-part')?.id.endsWith("R"));
  assert.deepEqual(await mine(), ["R"]);
  await page.click("#hear-me");
  assert.equal(await pressed(), "Only me");
  await page.click("#tab-first");
  await page.waitForSelector("text=Your first note is");
  assert.equal(await page.locator(".pick, .ways, #first-key, .build").count(), 0);
  await page.waitForTimeout(600);
  assert.deepEqual(await mine(), ["R"], "the enlarged start has the colors too");
  await shot("first");
  await page.click("#tab-notes");
  await page.waitForSelector("text=New note for the baritone");
  assert.equal(await page.locator(".ways").count(), 0);
  await shot("notes");
});

test("the loop opens above its button here too", async () => {
  await page.click("#loop");
  const box = (await page.locator(".loop-parts").boundingBox())!, button = (await page.locator("#loop").boundingBox())!;
  assert.ok(box.y + box.height <= button.y && box.x < button.x + button.width && box.x + box.width > button.x);
  await shot("loop");
  await page.click("#loop");
});

test("the choice lasts, and a new song keeps the part and whom one hears", async () => {
  await page.reload();
  assert.ok(await page.isChecked("#view-simple"));
  await shot("start-simple");
  await open();
  await page.waitForSelector(".sheet .my-part");
  assert.deepEqual(await mine(), ["R"]);
  assert.equal(await page.inputValue("#i-sing"), "R");
  assert.equal(await pressed(), "All four");
});

test("the line about doubtful places leads to the questions, and there is a way back", async () => {
  await page.click("text=Look at them");
  await page.waitForSelector("text=6 questions for you");
  await page.waitForSelector("g.note .degree");
  assert.deepEqual(await tabs(), ["Chord", "Check", "First pitch", "Notes"]);
  assert.equal(await page.locator(".my-part").count(), 0);
  for (const id of ["#bar-hear", "#bar-control", "#bar-view"]) await page.click(id);
  assert.ok(await page.isVisible("#bar-view-row .zoom"));
  await page.click("#bar-control");
  assert.deepEqual(await page.locator("#bar-control-row > :visible").evaluateAll((all) => all.map((e) => e.querySelector("input, button")!.id || e.className)), ["tempo", "loop", "field transpose"]);
  await shot("full-again");
  await page.click("#view-mode");
  await page.waitForSelector(".sheet .my-part");
  assert.equal(await page.locator("#view-mode").innerText(), "Show everything");
});

test("the guide begins with what the simple view has, and marks the rest", async () => {
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  const guide = page.locator("dialog.guide"), group = guide.locator(".guide-overview section").last();
  assert.equal(await group.locator("h3").innerText(), "Only in the full view");
  assert.deepEqual(await group.locator("strong").allInnerTexts(), ["The song map", "Singing with Synthesizer V", "Checking and correcting", "Check with Claude", "Connect Claude"]);
  await shot("guide");
  await guide.locator(".guide-overview >> text=Learning tracks").click();
  assert.deepEqual(await guide.locator(".entry:visible:has(.needs-full) h4").evaluateAll((all) => all.map((e) => e.firstChild!.textContent)), ["Make them", "Mix your own"]);
  await shot("guide-tracks");
  await guide.locator("nav >> text=The song map").click();
  assert.ok(await guide.locator("p.needs-full:visible").isVisible());
  await guide.locator(".guide-all").click();
  await page.click("dialog.guide form button");
  await page.click("#view-mode");
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  assert.equal(await guide.locator(".needs-full").count(), 0);
  assert.equal(await guide.locator("text=Only in the full view").count(), 0);
  await page.click("dialog.guide form button");
  await page.click("#view-mode");
});

test("it fits a narrow window", async () => {
  await page.setViewportSize({ width: 400, height: 800 });
  await page.waitForTimeout(500);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot("narrow");
});

test("nothing went wrong in the page", () => assert.deepEqual(problems, []));
