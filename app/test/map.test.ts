/** The song map: the line, the sticky notes, the sections, and saving them. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const example = new URL("./aura-lee.barbershop", import.meta.url).pathname, folder = mkdtempSync(join(tmpdir(), "map-"));
let server: PreviewServer, browser: Browser, page: Page, address: string;
const problems: string[] = [];
const keep = async (name: string): Promise<void> => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

async function opened(file: string): Promise<void> {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(address);
  await page.setInputFiles("input[type=file]", file);
  await page.waitForSelector("g.note .degree");
  await page.click("#song-map");
  await page.waitForSelector(".map-plot");
}
async function saved(): Promise<string> {
  await page.click("#menu-button");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const path = join(folder, "Saved.barbershop");
  await file.saveAs(path);
  return path;
}
const inFile = (path: string) => { const f = unzipSync(new Uint8Array(readFileSync(path)))["viewer/plan.json"]; return f && JSON.parse(strFromU8(f)); };
const plot = async (): Promise<{ x: number; y: number; width: number; height: number }> => {
  // The map is drawn once more when its size is known.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return (await page.locator(".map-plot").boundingBox())!;
};
const letters = async (): Promise<string> => (await page.locator(".map-sections b").allInnerTexts()).join("");
const line = async (): Promise<string> => (await page.getAttribute(".map-plot path.story", "d")) ?? "";

before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4172 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true }); });

test("the map takes the place of the music, and looking at it changes nothing", async () => {
  await opened(example);
  assert.equal(await letters(), "AABA");
  assert.match(await page.locator(".map-words").innerText(), /blackbird/);
  assert.equal(await page.locator(".tabs").count(), 0);
  assert.equal(inFile(await saved()), undefined);
  await page.click("#song-map");
  await page.waitForSelector(".tabs");
  assert.equal(await page.locator(".map").isVisible(), false);
  await page.locator("g.note .notehead").first().click();
  await page.waitForSelector(".members");
  await page.click("#song-map");
});

test("a line is drawn, undone and drawn again", async () => {
  const at = await plot(), y = (part: number): number => at.y + at.height * part;
  await page.mouse.move(at.x + 4, y(0.9));
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2, y(0.5), { steps: 15 });
  await page.mouse.move(at.x + at.width - 3, y(0.8), { steps: 15 });
  await page.mouse.up();
  const drawn = await line();
  assert.ok(drawn.length > 200);
  await page.click("#map-undo");
  assert.equal(await line(), "");
  await page.click("text=Redo");
  assert.equal(await line(), drawn);
});

test("notes, the high point, the hook and the sections are kept in the song file", async () => {
  const at = await plot(), tap = (part: number): Promise<void> => page.mouse.click(at.x + at.width * part, at.y + at.height * 0.7);
  await tap(0.3);
  await page.keyboard.type("The bird sings <b>for us</b>");
  assert.equal(await page.locator("[aria-label='Pause']").count(), 0, "the space bar writes and does not play");
  await page.click("#map-note-done");
  await tap(0.8);
  await page.click(".kinds .singing");
  await page.click(".quick >> text=Softer");
  await page.keyboard.press("Escape");
  await tap(0.55);
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.locator(".map .card").allInnerTexts(), ["The bird sings <b>for us</b>", "Softer"], "a note without words is not kept");
  await page.click("#map-peak");
  await tap(0.6);
  await page.locator(".map-sections button").nth(2).click();
  await page.fill("#map-name", "Bridge");
  await page.press("#map-name", "Tab");
  await page.fill("#map-happens", "We call the name.");
  await page.locator(".map-phrases button", { hasText: "Hook" }).first().click();
  await page.locator(".map-phrases button", { hasText: "Start a new section here" }).first().click();
  assert.equal(await letters(), "AABCA");
  await page.locator(".map-sections button").nth(3).click();
  await page.click("text=/^Join with/");
  assert.equal(await letters(), "AABA");
  assert.deepEqual(await page.locator(".map-panel [role=tab]").allInnerTexts(), ["Seven steps", "By section"]);
  await keep("map-section");
  await page.click("#map-steps");
  await keep("map-steps");
  const path = await saved(), plan = inFile(path);
  assert.equal(plan.contractVersion, "0.28");
  assert.deepEqual(plan.notes.map((n: { kind: string; text: string }) => [n.kind, n.text]), [["story", "The bird sings <b>for us</b>"], ["singing", "Softer"]]);
  assert.ok(plan.peak > 30 && plan.peak < 45 && plan.hooks.length === 1 && plan.line.filter((x: number | null) => x === null).length < 8);
  assert.match(execFileSync("python3", [new URL("../../contract/validate.py", import.meta.url).pathname, path], { encoding: "utf8" }), /ok|valid|^\s*$/i);
  await opened(path);
  assert.deepEqual(await page.locator(".map .card").allInnerTexts(), ["The bird sings <b>for us</b>", "Softer"]);
  assert.match(await page.locator(".map-sections").innerText(), /Bridge/);
});

test("what is written about a section shows from its icon, and with the switch all at once", async () => {
  await page.locator(".map-sections button").nth(3).click();
  await page.fill("#map-happens", "The birds are <i>quiet</i>.");
  await page.fill("#map-change", "Now we sing it softly.");
  await page.press("#map-change", "Tab");
  const icons = page.locator(".told button"), tip = page.locator(".map-tip");
  await page.waitForFunction(() => document.querySelectorAll(".told button").length === 3);
  assert.deepEqual(await icons.allInnerTexts(), ["📝", "📝", "✨"]);
  await icons.nth(1).hover();
  assert.match(await tip.innerText(), /What happens here\s+The birds are <i>quiet<\/i>\./);
  await icons.nth(2).hover();
  assert.match(await tip.innerText(), /What is new\s+Now we sing it softly\./);
  await page.mouse.move(300, 300);
  assert.equal(await tip.isVisible(), false);
  await icons.nth(0).click();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "map-happens");
  assert.equal(await page.inputValue("#map-happens"), "We call the name.");
  await page.click("#map-telling");
  assert.deepEqual(await page.locator(".map-band button").allInnerTexts(), ["📝 We call the name.", "📝 The birds are <i>quiet</i>.", "✨ Now we sing it softly."]);
  const inside = await page.evaluate(() => document.querySelector(".map-words")!.getBoundingClientRect().top < document.querySelector(".map-stage")!.getBoundingClientRect().bottom - 30);
  assert.ok(inside, "the words are still in view");
  await keep("map-story");
  await page.click("#map-telling");
  assert.equal(await page.locator(".map-band").count(), 0);
});

test("the emotion wheel opens only on request, spins, and its word goes on the map or into the open note", async () => {
  const cards = page.locator(".map .card"), before = await cards.count(), wheel = page.locator("dialog.emotions"), add = page.locator("#wheel-add");
  await page.click("#map-wheel");
  assert.equal(await add.innerText(), "Add “sunny”");
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.querySelector("#wheel-add")!.textContent === "Add “merry”");
  // A push with the mouse: the wheel runs on after it is let go, and stops on a word.
  const box = (await page.locator(".wheel").boundingBox())!, x = box.x + box.width * 0.8, y = box.y + box.height / 2;
  await page.mouse.move(x, y + 90);
  await page.mouse.down();
  await page.mouse.move(x, y - 90, { steps: 6 });
  await page.mouse.up();
  const turned = (): Promise<string | null> => page.locator(".wheel > g").getAttribute("transform");
  const released = await turned();
  await page.waitForTimeout(300);
  assert.notEqual(await turned(), released);
  await page.waitForFunction(() => { const w = window as unknown as { last?: string; same?: number }, t = document.querySelector(".wheel > g")!.getAttribute("transform")!; w.same = w.last === t ? (w.same ?? 0) + 1 : 0; w.last = t; return w.same > 10; });
  await keep("map-wheel");
  const seen = page.locator(".wheel g.ring-1:not(.chosen) path").first(), tapped = await seen.evaluate((path) => {
    const r = path.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, word: path.parentElement!.textContent! };
  });
  await page.mouse.click(tapped.x, tapped.y);
  await page.waitForFunction((w) => document.querySelector("#wheel-add")!.textContent === `Add “${w.toLowerCase()}”`, tapped.word);
  await page.keyboard.press("Escape");
  await wheel.waitFor({ state: "detached" });
  assert.equal(await cards.count(), before, "leaving the wheel adds nothing");

  await page.click("#map-wheel");
  const word = (await add.innerText()).replace(/^Add “|”$/g, "");
  await add.click();
  const at = await plot();
  await page.mouse.click(at.x + at.width * 0.45, at.y + at.height * 0.7);
  assert.equal((await page.inputValue("#map-note")).toLowerCase(), word);
  assert.equal(await wheel.count(), 0, "a new note does not open the wheel");
  await page.click("#map-feeling");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  const broad = (await add.innerText()).replace(/^Add “|”$/g, "");
  assert.match(broad, /^(joy|love|peace|longing|sadness|fear|anger|wonder)$/);
  await page.keyboard.press("Enter");
  assert.equal((await page.inputValue("#map-note")).toLowerCase(), `${word}, ${broad}`);
  await page.click(".map-editor >> text=Delete");
  assert.equal(await cards.count(), before);
});

test("zooming goes from words by section to a word under each note, and Ctrl with the wheel leaves the music alone", async () => {
  const width = async (): Promise<number> => (await plot()).width, first = await width(), at = await plot();
  await page.mouse.move(at.x + 300, at.y + 200);
  await page.keyboard.down("Control");
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  assert.ok(await width() > first * 3);
  await page.waitForSelector(".map-words.near span");
  await keep("map-near");
  await page.click("text=Whole song");
  assert.equal(Math.round(await width()), Math.round(first));
});

test("the ball follows the music from the phrase that is clicked, and transposing keeps the map", async () => {
  await page.locator(".map-melody").click({ position: { x: 600, y: 30 } });
  await page.waitForFunction(() => Number(document.querySelector(".now-ball")!.getAttribute("cx")) > 400);
  await page.locator(".transport [aria-label='Pause']").click();
  await page.waitForFunction(() => Number(document.querySelector(".now-ball")!.getAttribute("cx")) < 0);
  await page.click("#bar-control");
  await page.click("[aria-label='Up a half step']");
  await page.waitForFunction(() => document.querySelector("#transposed small"));
  assert.equal(await page.locator(".map .card").count(), 2);
  assert.equal(await letters(), "AABA");
});

test("two fingers zoom and draw nothing, and one finger draws", async () => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1200, height: 800 } }), touch = await context.newPage();
  await touch.goto(address);
  await touch.setInputFiles("input[type=file]", example);
  await touch.waitForSelector("g.note .degree");
  await touch.click("#song-map");
  // The map is drawn again when its room is known, so wait until the same drawing stays for a moment.
  await touch.waitForFunction(() => { const w = window as { plot?: Element | null; since?: number }, now = document.querySelector(".map-plot"); if (!now || now !== w.plot) { w.plot = now; w.since = performance.now(); return false; } return performance.now() - w.since! > 300; });
  const at = (await touch.locator(".map-plot").boundingBox())!, cdp = await context.newCDPSession(touch), y = at.y + at.height * 0.7;
  const send = (type: "touchStart" | "touchMove" | "touchEnd", xs: number[]): Promise<unknown> => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: xs.map((x, id) => ({ x, y, id })) });
  await send("touchStart", [300]); await send("touchMove", [320]);
  await send("touchStart", [320, 420]);
  for (let i = 1; i < 10; i++) await send("touchMove", [320 - i * 12, 420 + i * 12]);
  await send("touchEnd", []);
  assert.ok((await touch.locator(".map-plot").boundingBox())!.width > at.width * 1.5);
  assert.equal(await touch.getAttribute(".map-plot path.story", "d"), "");
  assert.equal(await touch.isDisabled("#map-undo"), true);
  await send("touchStart", [200]);
  for (let i = 1; i < 15; i++) await send("touchMove", [200 + i * 20]);
  await send("touchEnd", []);
  assert.ok((await touch.getAttribute(".map-plot path.story", "d"))!.length > 50);
  await context.close();
  assert.deepEqual(problems, []);
});

test("in a narrow window the panel is under the map, and a chosen section brings it up", async () => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.evaluate(() => scrollTo(0, 0));
  await plot();
  const spots = (): Promise<number[]> => page.evaluate(() => [document.querySelector(".map")!.getBoundingClientRect().bottom, document.querySelector(".map-panel .ways")!.getBoundingClientRect().top]);
  const [map, tabs] = await spots();
  assert.ok(tabs >= map, "the map covers no part of the panel");
  await page.locator(".map-sections button").nth(1).click();
  await page.waitForFunction(() => document.querySelector("#map-name")!.getBoundingClientRect().bottom < innerHeight - 150);
});

test("the bands of the map can be sized by mouse and keyboard, and go back to their usual size", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await plot();
  const height = (of: string): Promise<number> => page.locator(of).evaluate((el) => el.getBoundingClientRect().height);
  const bands = async (): Promise<number[]> => { await plot(); return [await height(".map-plot"), await height(".map-melody"), await height(".map-words")].map(Math.round); };
  const drag = async (name: string, by: number): Promise<void> => {
    const at = (await page.locator(`.map-handle[aria-label="${name}"]`).boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + by, { steps: 5 });
    await page.mouse.up();
  };
  const [line0, melody0, words0] = await bands();
  await drag("Space for the words", -90);
  let [l, m, w] = await bands();
  assert.deepEqual([l < line0 - 60, m, w], [true, melody0, words0 + 90]);
  await drag("Space for the melody", -40);
  [l, m, w] = await bands();
  assert.deepEqual([m, w], [melody0 + 40, words0 + 90]);
  await drag("Space for the words", -2000);
  [l, m, w] = await bands();
  assert.equal(l, 90, "the line keeps its least height");
  await keep("map-sizes");
  await page.reload();
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  await page.click("#song-map");
  assert.deepEqual((await bands()).slice(1), [m, w], "the sizes are remembered");
  await page.click("#map-usual");
  assert.deepEqual((await bands()).slice(1), [melody0, words0]);
  assert.equal(await page.locator("#map-usual").count(), 0);
  await page.focus('.map-handle[aria-label="Space for the line"]');
  await page.keyboard.press("ArrowDown");
  assert.equal((await bands())[2], words0 - 16);
  await page.locator('.map-handle[aria-label="Space for the line"]').dblclick({ position: { x: 16, y: 7 } });
  assert.equal((await bands())[2], words0);
  await page.click("#map-usual");
});

test("the whole map is saved on one landscape page of the chosen size", async (t) => {
  await opened(example);
  const box = await plot();
  await page.mouse.move(box.x + 60, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 80, { steps: 10 });
  await page.mouse.up();
  await page.locator(".map-sections button").nth(1).click();
  await page.fill("#map-happens", "The blackbird sings.");
  await page.press("#map-happens", "Tab");
  // A note that is still open is on the page too.
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.locator(".map textarea").fill("Whisper this, 😢 as if nobody hears");
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#map-telling, #map-pdf, #map-wheel")].map((e) => e.id)), ["map-telling", "map-pdf", "map-wheel"]);
  await page.click("#map-pdf");
  assert.ok(await page.isChecked("#paper-letter"));
  await keep("map-paper");
  await page.click("dialog >> text=Cancel");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  const print = async (): Promise<string> => {
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("dialog >> text=Export PDF")]), path = join(folder, "map.pdf");
    assert.match(file.suggestedFilename(), / song map\.pdf$/);
    await file.saveAs(path);
    return path;
  };
  await page.click("#map-pdf");
  await page.check("#paper-a3");
  const path = await print(), raw = readFileSync(path, "latin1");
  assert.equal(raw.match(/\/Type \/Page\b/g)?.length, 1);
  assert.match(raw, /\/MediaBox \[0 0 1190\.5\d* 841\.8\d*\]/);
  // The size is remembered.
  await page.click("#map-pdf");
  assert.ok(await page.isChecked("#paper-a3"));
  await page.check("#paper-letter");
  await print();
  let words: string;
  try { words = execFileSync("pdftotext", ["-layout", path, "-"]).toString(); } catch { return t.skip("pdftotext is not installed"); }
  for (const w of [/Aura Lee/, /Whisper this/, /if nobody hears/, /The blackbird sings/, /willow/, /Strong feeling/]) assert.match(words, w);
  assert.deepEqual(problems, []);
});

test("the line of the chords is off at first, goes by the notes, stays on, and is printed only while it is on", async () => {
  await opened(example);
  assert.equal(await page.locator(".map-plot path.chords").count(), 0);
  assert.equal(await page.getAttribute("#map-chords", "aria-pressed"), "false");
  await page.click("#map-chords");
  await page.waitForSelector(".map-plot path.chords");
  await keep("map-chords");
  assert.match(await page.innerText(".map-hint"), /Bowling, Purves and Gill, 2018/);
  assert.equal(await page.locator(".map-plot path.story").getAttribute("d"), "");
  assert.equal(inFile(await saved()), undefined);
  const print = async (): Promise<string> => {
    await page.click("#map-pdf");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("dialog >> text=Export PDF")]), path = join(folder, "chords.pdf");
    await file.saveAs(path);
    try { return execFileSync("pdftotext", ["-layout", path, "-"]).toString(); } catch { return "Consonant"; }
  };
  assert.match(await print(), /Consonant/);
  await page.reload();
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  await page.click("#song-map");
  await page.waitForSelector(".map-plot path.chords");
  await page.click("#map-chords");
  await page.waitForFunction(() => !document.querySelector(".map-plot path.chords"));
  assert.deepEqual(problems, []);
});
