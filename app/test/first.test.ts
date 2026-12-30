/** The "First pitch" tab: the pitch pipe, and every way to the first note. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";
import { score } from "../../analyzer/test/score.ts";

const example = new URL("./aura-lee.barbershop", import.meta.url).pathname, problems: string[] = [];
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
const sing = (voice: string): Promise<void> => page.click(`.pick [data-voice="${voice}"]`);
const way = (id: string): Promise<void> => page.click(`#way-${id}`);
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
  assert.deepEqual(await page.locator(".ways [role=tab]").allInnerTexts(), ["Straight to your note", "Build the chord", "Back up from home"]);
  await sing("L");
  assert.match(await body(), /first note is F, a perfect fourth below the key note/);
  await shot("straight");
  assert.equal(await page.locator(".walk").count(), 0);
  await page.check("#walks-L");
  assert.deepEqual(await page.locator(".walk strong").allInnerTexts(), ["do", "ti", "la", "sol"]);
  await page.click("text=/Come from the .* below instead/");
  assert.deepEqual(await page.locator(".walk strong").allInnerTexts(), ["do", "re", "mi", "fa", "sol"]);
  await page.click('.steps [aria-label="Scale, Lead"]');
  await page.waitForSelector(".walk .sounding[data-light=mine-L-4]");
  await shot("scale");
  await page.click('.steps [aria-label="Arpeggio, Lead"]');
  await page.waitForSelector(".walk .sounding[data-light=mine-L-2]", { timeout: 5000 });
  assert.equal(await page.locator("g.note.picked").count(), 1, "the note to find is outlined in the music");
});

test("the chord builds up from the root, and lights in the music", async () => {
  await way("build");
  assert.deepEqual(await page.locator(".build li > strong").allInnerTexts(), ["Bass: B♭", "Baritone: B♭", "Lead: F", "Tenor: D"]);
  assert.equal(await page.locator(".build .walk").count(), 1, "only the lead has a check mark");
  await page.check("#walks-T");
  assert.deepEqual(await page.locator('.build li[data-light="first-T"] .walk strong').allInnerTexts(), ["do", "re", "mi"]);
  await page.uncheck("#walks-L");
  await page.check("#without-me");
  await page.click("text=Hear it build");
  await page.waitForSelector(".build .sounding[data-light=first-T-2]");
  await page.waitForSelector(".build .sounding[data-light=first-T]");
  assert.equal(await page.locator("g.note.on").count(), 3, "the lead is left out");
  assert.equal(await page.locator("g.note.picked").count(), 1);
  assert.equal(await page.locator("#tab-first").getAttribute("aria-selected"), "true");
  await shot("build");
  await way("build");
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");  // the keys move between tabs that were reached with the keyboard
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "way-home");
  assert.match(await body(), /starts on its home chord/);
});

test("a song that starts away from home backs up from the first chord on the key note", async () => {
  await page.setInputFiles("input[type=file]", { name: "away.musicxml", mimeType: "text/xml", buffer: Buffer.from(drawable(score(["F4 B3 D4 G3", "E4 Bb3 C4 G3", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2", "Eb4 A3 C4 F3", "D4 Bb3 F3 Bb2"], -2))) });
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "away");
  await page.click("#tab-first");
  assert.match(await body(), /first B♭ chord, on the key note, comes in measure 4, 3 chords after the start/);
  assert.deepEqual(await page.locator(".back tr.me td").allInnerTexts(), ["B♭", "A", "B♭", "B"]);
  assert.match(await body(), /Your way back: down a half step, then up a half step, then up a half step\./);
  assert.ok(await page.isChecked("#walks-T"), "the check marks stay from song to song");
  await page.check("#walks-L");
  assert.match(await body(), /Your way back: do, ti, do, di\./);
  assert.equal(await page.locator(".back tr.me small").count(), 4);
  await page.waitForSelector(".sheet g.note .degree");
  await page.click("text=Hear it back up");
  await page.waitForSelector(".back .sounding[data-light=back-3]");
  assert.equal(await page.locator("g.note.on").count(), 3, "the lead is still left out");
  await shot("home");
  await page.selectOption("#first-key", { label: "F major" });
  assert.equal(await page.locator(".pipe .key-note").getAttribute("data-midi"), "65");
  assert.deepEqual(problems, []);
});

test("a practice run is silent until the singer goes on, and can be stopped", async () => {
  await way("straight");
  await page.selectOption("#first-pause", { label: "until I go on" });
  await page.click("#first-practice");
  await page.waitForSelector(".cue.waiting");
  assert.match(await page.locator(".cue p").innerText(), /hear your note in your head/);
  assert.equal(await page.locator("g.note.on").count(), 0);
  await page.waitForSelector(".walk .sounding[data-light=mine-L-1]");
  await page.click("#first-go-on");
  await page.waitForFunction(() => /Did you have it/.test(document.querySelector(".cue p")!.textContent!));
  await page.waitForSelector("g.note.on");
  await page.click("text=Stop");
  await page.waitForSelector(".cue", { state: "hidden" });
  await way("build");
  await page.uncheck("#without-me");
  await page.selectOption("#first-pause", { label: "3 seconds" });
  await page.click("#first-practice");
  await page.waitForSelector(".cue.waiting");
  assert.equal(await page.locator("g.note.on").count(), 0, "only the first singer has silence");
  const singers = await page.locator(".build li").count();
  for (let n = 1; n <= singers; n++) await page.waitForFunction((x) => document.querySelectorAll("g.note.on").length === x, n, { timeout: 8000 });
  await page.waitForSelector(".cue", { state: "hidden" });
  await page.click("#first-practice");
  await page.waitForFunction(() => document.querySelectorAll("g.note.on").length === 2, undefined, { timeout: 16000 });
  await page.click("#tab-chord");
  await page.waitForFunction(() => !document.querySelector(".cue"));
  assert.deepEqual(problems, []);
});

test("the start of the song fills the view while first notes are practiced", async () => {
  await page.setInputFiles("input[type=file]", example);
  const loss = page.locator("dialog >> text=Open without saving");
  if (await loss.count()) await loss.click();
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Aura Lee");
  await page.waitForSelector("g.note .degree");
  const size = (): Promise<number> => page.evaluate(() => document.querySelector("g.note .notehead")!.getBoundingClientRect().height);
  const before = await size();
  await page.evaluate(() => { document.querySelector(".sheet")!.scrollTop = 40; });
  const place = await page.evaluate(() => document.querySelector(".sheet")!.scrollTop);
  await page.click("#tab-first");
  await page.waitForFunction((b) => document.querySelector("g.note .notehead")!.getBoundingClientRect().height > b * 1.4, before);
  await shot("near");
  await page.click("#tab-chord");
  await page.waitForFunction((b) => Math.abs(document.querySelector("g.note .notehead")!.getBoundingClientRect().height - b) < 0.5, before);
  await page.waitForFunction((p) => document.querySelector(".sheet")!.scrollTop === p, place);
});

test("the panel can be made wider, and stays so", async () => {
  const width = (): Promise<number> => page.evaluate(() => document.querySelector(".panel")!.getBoundingClientRect().width);
  assert.equal(await width(), 400);
  const box = (await page.locator(".border").boundingBox())!;
  await page.mouse.move(box.x + 4, 500);
  await page.mouse.down();
  await page.mouse.move(box.x - 296, 500, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs(await width() - 700) < 3, String(await width()));
  await page.focus(".border");
  await page.keyboard.press("ArrowRight");
  assert.ok(Math.abs(await width() - 676) < 3);
  await page.click("#tab-first");
  await page.waitForTimeout(600);
  await shot("wide");
  await page.reload();
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  assert.ok(Math.abs(await width() - 676) < 3);
  await page.keyboard.press("Tab");
  await page.focus(".border");
  await page.keyboard.press("Home");
  assert.equal(await page.locator(".border").getAttribute("aria-valuenow"), "320");
  await page.dblclick(".border");
  assert.equal(await width(), 400);
  assert.deepEqual(problems, []);
});
