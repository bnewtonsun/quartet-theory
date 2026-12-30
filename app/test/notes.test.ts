/** The "Notes" tab: the range and landmarks of each part, and the notes that people write. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";
import { score } from "../../analyzer/test/score.ts";

const example = new URL("./aura-lee.barbershop", import.meta.url).pathname;
const folder = mkdtempSync(join(tmpdir(), "notes-")), tune = join(folder, "Tune.musicxml");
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
  await page.click("#tab-notes");
}
async function saved(): Promise<string> {
  await page.click("#menu-button");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const path = join(folder, "Saved.barbershop");
  await file.saveAs(path);
  return path;
}
const inFile = (path: string) => { const f = unzipSync(new Uint8Array(readFileSync(path)))["viewer/notes.json"]; return f && JSON.parse(strFromU8(f)); };
async function write(text: string, measure = ""): Promise<void> {
  await page.fill("#note-text", text);
  await page.fill("#note-measure", measure);
  await page.click(".add-note .strong");
}
const mine = async (): Promise<string[]> => (await page.locator(".own .go").allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
const width = (): Promise<number> => page.locator(".sheet svg").first().evaluate((el) => el.querySelector("g.note .notehead")!.getBoundingClientRect().height);
const larger = (than: number): Promise<unknown> => page.waitForFunction((h) => (document.querySelector(".sheet svg g.note .notehead")?.getBoundingClientRect().height ?? 0) > h * 1.2, than);

/** Adds what a score needs to be drawn: names for the parts, clefs and the kind of each note. */
function printed(xml: string): string {
  const clef = ["<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>", "<clef><sign>F</sign><line>4</line></clef>"];
  let part = 0;
  return xml.replace("<part-list/>", '<part-list><score-part id="P1"><part-name>Tenor / Lead</part-name></score-part><score-part id="P2"><part-name>Baritone / Bass</part-name></score-part></part-list>')
    .replaceAll("</time></attributes>", () => `</time>${clef[part++]}</attributes>`)
    .replace(/<voice>(\d)<\/voice>/g, (v, n) => `${v}<type>whole</type><stem>${n === "1" ? "up" : "down"}</stem>`);
}

before(async () => {
  // The lead leaps from E4 to F3 in measure 4 and again in measure 24, and the baritone stays on G3 for the measures between.
  const calm = ["E4 C4 G3 C3", "F4 D4 G3 B2"];
  writeFileSync(tune, printed(score(["E4 C4 A3 C3", "C4 B3 G3 E3", "G4 E4 C4 C3", "D4 F3 B3 G2", ...Array.from({ length: 18 }, (_, i) => calm[i % 2]), "G4 E4 C4 C3", "D4 F3 B3 G2", "E4 E3 C4 C3"])));
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4171 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true }); });

test("a landmark is shown larger and marked, and leaving puts everything back", async () => {
  await opened(tune);
  await page.click("#notes-L");
  assert.match(await page.locator(".range").innerText(), /From E3 to E4, and mostly between/);
  assert.deepEqual(await page.locator(".range-ends b").allInnerTexts(), ["E3", "E4"]);
  assert.deepEqual(await page.locator(".range-ticks .octave").allInnerTexts(), ["C3", "C4"]);
  const middles = (css: string): Promise<number[]> => page.locator(css).evaluateAll((all) => all.map((el) => { const b = el.getBoundingClientRect(); return b.left + b.width / 2; }));
  const ticks = await middles(".range-ticks i"), ends = await middles(".range-ends b"), bar = (await page.locator(".whole-range").boundingBox())!;
  // The scale goes from a half step below the bass's G2 to one above the tenor's G4.
  assert.equal(ticks.length, 27);
  for (const [i, x] of [[10, ends[0]], [22, ends[1]], [10, bar.x], [22, bar.x + bar.width]]) assert.ok(Math.abs(ticks[i] - x) < 1, `tick ${i} is at the end of the bar`);
  const clash = page.locator(".spots li", { hasText: "half step" });
  assert.match(await clash.innerText(), /Measure 2[^]*Your B3 is a half step below the tenor's C4\.\s*Why: Two notes this close[^]*Tip: Sing it with a light touch/);
  const first = page.locator(".spots .go", { hasText: "Down from E4" }), small = await width();
  assert.match(await first.innerText(), /Measure[^]*3 to 4[^]*also 23 to 24[^]*Down from E4 to F3, the flat seventh of G7\.\s*Why: This step is a major seventh, and the chord changes/);
  await first.click();
  await page.waitForSelector(".asking");
  await larger(small);
  assert.equal(await first.getAttribute("aria-pressed"), "true");
  const [frame, view] = [await page.locator(".asking").first().boundingBox(), page.viewportSize()!];
  assert.ok(frame!.y > 0 && frame!.y + frame!.height < view.height, "the place is on the screen");
  await keep("notes-landmark");
  await first.click();
  assert.equal(await page.locator(".asking").count(), 0);
  await first.click();
  await page.click("#tab-chord");
  await page.waitForFunction((h) => Math.abs(document.querySelector(".sheet svg g.note .notehead")!.getBoundingClientRect().height - h) < 0.5, small);
  assert.equal(await page.locator(".asking").count(), 0);
});

test("a place over several lines of music gets a frame on each, and Hear it plays it", async () => {
  await page.click("#tab-notes");
  await page.click("#notes-R");
  const hold = page.locator(".spots li", { hasText: "stays for 18 notes" });
  await hold.locator(".go").click();
  await page.waitForSelector(".asking");
  assert.ok(await page.locator(".asking").count() > 1);
  await hold.locator("text=Hear it").click();
  await page.waitForSelector("[aria-label='Pause']");
  await page.keyboard.press("Escape");
});

test("arrow keys move between the parts", async () => {
  await page.focus("#notes-R");
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");  // the keys move between tabs that were reached with the keyboard
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getAttribute("#notes-B", "aria-selected"), "true");
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "notes-T");
});

test("notes are added, changed, deleted and brought back, and come back with the saved song", async () => {
  await opened(example);
  await page.click("#notes-L");
  assert.equal(await page.locator(".spots:not(.own)").count(), 0);
  assert.match(await page.locator(".body").innerText(), /This part moves smoothly/);
  await write("");
  assert.equal(await page.locator(".add-note [role=alert]").innerText(), "Write something first.");
  await write("Breathe here", "999");
  assert.equal(await page.locator(".add-note [role=alert]").innerText(), "This song has no measure 999.");
  assert.equal(await page.inputValue("#note-text"), "Breathe here", "nothing typed is lost");
  await write("Breathe here", "3");
  await write("Tell the <b>story</b>");
  assert.deepEqual(await mine(), ["Whole song Tell the <b>story</b>", "Measure 3 Breathe here"]);
  await page.focus("#note-text");
  await page.keyboard.type("a b");
  assert.equal(await page.inputValue("#note-text"), "a b", "the space bar types and does not play");
  await page.fill("#note-text", "");
  await page.click("[aria-label='Edit the note “Breathe here”']");
  assert.equal(await page.inputValue("#note-measure"), "3");
  await write("Breathe after this", "4");
  await page.click("[aria-label^='Delete the note “Tell']");
  assert.deepEqual(await mine(), ["Measure 4 Breathe after this"]);
  await page.click(".body >> text=Undo");
  assert.equal((await mine()).length, 2);
  const small = await width();
  await page.locator(".own .go", { hasText: "Breathe" }).click();
  await larger(small);
  await page.waitForSelector(".asking");
  await keep("notes-own");
  await page.click("#notes-B");
  assert.deepEqual(await mine(), [], "the bass has none");
  await write("Lean on this one");
  const path = await saved(), file = inFile(path);
  assert.equal(file.contractVersion, "0.27");
  assert.deepEqual(file.notes.map((n: { voice: string; text: string; measureId?: string }) => [n.voice, n.text, !!n.measureId]), [["L", "Breathe after this", true], ["L", "Tell the <b>story</b>", false], ["B", "Lean on this one", false]]);
  await opened(path);
  await page.click("#notes-L");
  assert.deepEqual(await mine(), ["Whole song Tell the <b>story</b>", "Measure 4 Breathe after this"]);
});

test("the range moves with the song when it is transposed, and the notes stay", async () => {
  const was = await page.locator(".range p").innerText(), ends = await page.locator(".range-ends").innerText();
  await page.click("#bar-control");
  await page.click("[aria-label='Up a half step']");
  await page.waitForFunction((w) => document.querySelector<HTMLElement>(".range p")!.innerText !== w, was);
  assert.notEqual(await page.locator(".range-ends").innerText(), ends);
  assert.equal((await mine()).length, 2);
});

test("nothing in the tab calls a place hard", async () => {
  for (const file of [tune, example]) {
    await opened(file);
    for (const v of "TLRB") { await page.click(`#notes-${v}`); assert.doesNotMatch(await page.locator(".body").innerText(), /hard|difficult|trouble|tricky|problem/i); }
  }
  assert.deepEqual(problems, []);
});
