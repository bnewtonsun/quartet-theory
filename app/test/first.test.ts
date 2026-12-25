/** The "First pitch" tab: the pitch pipe, and every way to the first note. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";
import { score } from "../../analyzer/test/score.ts";

const example = new URL("../public/examples/aura-lee.barbershop", import.meta.url).pathname, problems: string[] = [];
let server: PreviewServer, browser: Browser, page: Page;

before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "error" });
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(server.resolvedUrls!.local[0]);
});
after(async () => { await browser?.close(); await server?.close(); });
/** The score of the analyzer's tests has no names for its parts, and without them nothing can be drawn. */
const drawable = (xml: string): string => xml.replace("<part-list/>", `<part-list>${["P1", "P2"].map((id) => `<score-part id="${id}"><part-name/></score-part>`).join("")}</part-list>`);
const body = (): Promise<string> => page.locator("#panel-body").innerText();
const choose = (id: string): Promise<void> => page.click(`.pick [data-choice="${id}"]`);
const shot = async (name: string): Promise<void> => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/first-${name}.png` }); };

test("the pipe marks the key note of the song and can be blown", async () => {
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-first");
  assert.equal(await page.locator(".pipe button").count(), 13);
  assert.equal(await page.locator(".pipe .key-note").getAttribute("data-midi"), "70");
  await page.click(".pipe .key-note");
  await page.waitForSelector(".pipe .sounding");
  await page.waitForSelector(".pipe .sounding", { state: "detached" });
  await page.selectOption("#pipe-model", "A");
  assert.equal(await page.locator(".pipe button").first().getAttribute("data-midi"), "69");
  assert.equal(await page.locator('.pipe [title*="nearest recorded"]').count(), 5);
  await page.click('.pipe [data-midi="81"]');
  await page.waitForSelector(".pipe .sounding");
  await page.selectOption("#pipe-model", "E");
  assert.equal(await page.locator('.pipe [title*="nearest recorded"]').count(), 0);
});

test("each singer gets an interval and a scale from the key note", async () => {
  await choose("L");
  assert.match(await body(), /first note is F, a perfect fourth below the key note/);
  await shot("interval");
  await choose("scale");
  assert.deepEqual(await page.locator(".walk strong").allInnerTexts(), ["do", "ti", "la", "sol"]);
  await page.click("text=/Come from the .* below instead/");
  assert.deepEqual(await page.locator(".walk strong").allInnerTexts(), ["do", "re", "mi", "fa", "sol"]);
  await page.click("text=Hear the scale");
  await page.waitForSelector(".walk .sounding[data-light=walk-4]");
  await shot("scale");
});

test("the chord builds up from the root, and lights in the music", async () => {
  await choose("build");
  assert.deepEqual(await page.locator(".build strong").allInnerTexts(), ["Bass: B♭", "Baritone: B♭", "Lead: F", "Tenor: D"]);
  await page.check("#without-me");
  await page.click("text=Hear it build");
  await page.waitForSelector(".build .sounding[data-light=first-T]");
  assert.equal(await page.locator("g.note.on").count(), 4);
  assert.equal(await page.locator("#tab-first").getAttribute("aria-selected"), "true");
  await shot("build");
  await choose("home");
  assert.match(await body(), /starts on its home chord/);
});

test("a song that starts away from home backs up from the first chord on the key note", async () => {
  await page.setInputFiles("input[type=file]", { name: "away.musicxml", mimeType: "text/xml", buffer: Buffer.from(drawable(score(["F4 B3 D4 G3", "E4 Bb3 C4 G3", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2"], -2))) });
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "away");
  await page.click("#tab-first");
  assert.match(await body(), /first B♭ chord, on the key note, comes in measure 4, 3 chords after the start/);
  assert.deepEqual(await page.locator(".back tr.me td").allInnerTexts(), ["B♭", "A", "B♭", "B"]);
  await page.waitForSelector(".sheet g.note .degree");
  await page.click("text=Hear it back up");
  await page.waitForSelector(".back .sounding[data-light=back-3]");
  assert.equal(await page.locator("g.note.on").count(), 4);
  await shot("home");
  await page.selectOption("#first-key", { label: "F major" });
  assert.equal(await page.locator(".pipe .key-note").getAttribute("data-midi"), "65");
  assert.deepEqual(problems, []);
});
