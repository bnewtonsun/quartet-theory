/** Drives the built page in Chromium. Run `npm run build` first. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const sample = new URL("../../contract/sample/", import.meta.url).pathname;
const example = new URL("./aura-lee.barbershop", import.meta.url).pathname;
let server: PreviewServer, browser: Browser, address: string, reader: ChildProcess;
const READER = "http://127.0.0.1:8769";
const problems: string[] = [];

before(async () => {
  // The contract's stand-in reader answers every file with the sample score.
  reader = spawn(process.env.PYTHON ?? "python3", [new URL("../../contract/stub_reader.py", import.meta.url).pathname, "8769", new URL("../dist", import.meta.url).pathname], { stdio: "ignore" });
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4199 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { reader?.kill(); await browser?.close(); await server?.close(); });

async function opened(...files: string[]): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/\/api\/(vocals|app)$/.test(m.location().url)) /* only the PC version has these */ problems.push(m.text()); });
  await page.goto(address);
  await page.setInputFiles("input[type=file]", files);
  await page.waitForSelector("g.note .degree");
  return page;
}
const words = async (page: Page, selector: string): Promise<string[]> => (await page.locator(selector).allTextContents()).map((t) => t.trim());

async function saved(page: Page, name: string): Promise<Buffer> {
  await page.click("#menu-button");
  if (name !== "Save") await page.click("#export-menu summary");
  const chosen = async (): Promise<void> => {
    await page.click(name === "Save" ? "#save" : `#export-menu button:has-text("${name}")`);
    if (name === "Clean new copy") await page.click("dialog >> text=Export PDF");
  };
  const [file] = await Promise.all([page.waitForEvent("download"), chosen()]);
  return readFileSync(await file.path());
}

test("the sample shows its chord names, note numbers and doubtful note", async () => {
  const page = await opened(`${sample}score.musicxml`, `${sample}reading.json`);
  assert.deepEqual(await words(page, ".chord-name"), ["F", "D7", "G7?", "C7", "G♭7", "F"]);
  assert.equal(await page.locator("g.note.doubtful").getAttribute("id"), "n3R");
  await page.locator('[id="n5T"] .notehead').click();
  assert.deepEqual(await words(page, ".members .number"), ["♭7", "3", "5", "1"]);
  assert.match((await words(page, ".members .pitch"))[0], /F♭ printed E/);
  assert.deepEqual(await words(page, ".body .circle .center"), ["G♭7"]);
  await page.close();
});

test("choosing another reading corrects the note, renames the chord, survives saving and can be undone", async () => {
  const page = await opened(`${sample}score.musicxml`, `${sample}reading.json`);
  await page.click("#tab-check");
  await page.click(".item");
  await page.locator(".card", { hasText: "The reader's other guess" }).getByText("Commit this alternative").click();
  await page.waitForSelector("g.note.corrected#n3R");
  assert.notEqual((await words(page, ".chord-name"))[2], "G7?");
  const project = await saved(page, "Save");
  await page.setInputFiles("input[type=file]", { name: "again.barbershop", mimeType: "application/zip", buffer: project });
  await page.waitForFunction(() => document.querySelector("#tab-chord")?.getAttribute("aria-selected") === "true");
  await page.waitForSelector("g.note.corrected#n3R");
  await page.click("#tab-check");
  await page.locator("summary", { hasText: "Settled" }).click();
  await page.locator(".item", { hasText: "Measure 2, baritone" }).click();
  await page.click("text=Undo my answer");
  await page.waitForSelector("g.note.doubtful#n3R");
  await page.close();
});

test("the balance of a chord can be seen and switched off, and the choice is remembered", async () => {
  const page = await opened(example);
  assert.ok(await page.locator(".sheet .loudness").count() > 20);
  await page.locator("g.note .notehead").first().click();
  assert.equal(await page.locator(".members .meter").count(), 4);
  await page.click("#bar-hear");
  await page.click("#bar-hear-row >> text=Balance");
  await page.click("#bar-view");
  await page.click("#bar-view-row >> text=Balance");
  await page.waitForFunction(() => !document.querySelector(".sheet .loudness") && document.querySelector("g.note .degree"));
  assert.equal(await page.locator(".members .meter").count(), 0);
  await page.reload();
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  assert.equal(await page.locator(".sheet .loudness").count(), 0);
  assert.deepEqual(await page.locator(".mixer button", { hasText: /^(Balance|Follow)$/ }).evaluateAll((all) => all.map((b) => b.getAttribute("aria-pressed"))), ["false", "false", "true"]);
  await page.close();
});

test("a chord's balance is set by hand and saved with the song, and a kind of chord keeps its rule in every song", async () => {
  const page = await opened(example), levels = (): Promise<string[]> => words(page, "#adjust output"), slide = (id: string, to: number): Promise<void> => page.locator(`[id="${id}"]`).evaluate((el, v) => { (el as HTMLInputElement).value = String(v); el.dispatchEvent(new Event("input")); el.dispatchEvent(new Event("change")); }, to);
  await page.click("#bar-hear");
  await page.click("#bar-hear-row >> text=Balance");
  await page.locator("g.note .notehead").first().click();
  await page.click("#adjust-balance");
  const usual = await levels(), why = await words(page, "#balance-why");
  assert.equal(usual.length, 4);
  assert.ok(await page.locator("#balance-back").isDisabled());
  await slide("level-T", -9);
  assert.deepEqual(await levels(), ["−9 dB", ...usual.slice(1)]);
  assert.equal(await page.locator("#bar-hear-row >> text=Balance").getAttribute("aria-pressed"), "true", "the change can be heard");
  assert.deepEqual(await words(page, "#balance-why"), ["Balance: You set the balance of this chord by hand."]);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "level-T");
  // In the settings, every chord of the kind changes, except the one that was set by hand.
  await page.click("#to-kinds");
  const kind = await page.locator(".kinds-list [aria-pressed=true]").getAttribute("id");
  await slide("tone-1", -6);
  await page.uncheck("#balance-singers");
  assert.match(await page.locator(`#${kind}`).innerText(), /Changed/);
  await page.click(".settings >> text=Done");
  assert.equal((await levels())[0], "−9 dB");
  await page.click("#balance-back");
  assert.match((await words(page, "#balance-why"))[0], /This follows your setting for every /);
  await slide("level-T", -9);
  const project = await saved(page, "Save"), files = unzipSync(project), kept = JSON.parse(strFromU8(files["viewer/balance.json"])), analysis = JSON.parse(strFromU8(files["corrected/analysis.json"]));
  assert.equal(kept.chords[0].levels.T, -9);
  assert.equal(analysis.contractVersion, "0.34");
  assert.deepEqual([analysis.chords[0].balanceFrom, analysis.chords[0].members[0].level], ["chord", -9]);
  assert.ok(analysis.chords.some((c: { balanceFrom?: string }) => c.balanceFrom === "kind"));
  await page.reload();
  await page.setInputFiles("input[type=file]", { name: "again.barbershop", mimeType: "application/zip", buffer: project });
  await page.waitForSelector("g.note .degree");
  await page.locator("g.note .notehead").first().click();
  await page.click("#adjust-balance");
  assert.equal((await levels())[0], "−9 dB");
  await page.click("#balance-back");
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  await page.click(".settings >> text=Done");
  // The button beside Balance leads to the same place.
  await page.click("#bar-hear");
  await page.click("#adjust-kinds");
  assert.match(await page.locator(`#${kind}`).innerText(), /Changed/);
  // A whole group changes together, and all can go back at once.
  await page.locator(".whole-group").first().click();
  await slide("tone-Root", -3);
  assert.ok(await page.locator(".kinds-list b").count() >= 4);
  await page.click("#kinds-back");
  assert.equal(await page.locator(".kinds-list b").count(), 0);
  await page.click("#kinds-undo");
  assert.ok(await page.locator(".kinds-list b").count() >= 4);
  await page.click("#kinds-back");
  await page.click(".settings >> text=Done");
  assert.deepEqual(await levels(), usual);
  assert.deepEqual(await words(page, "#balance-why"), why);
  await page.close();
});

test("hidden parts leave the music, an empty staff goes with them, and the sound stays", async () => {
  const page = await opened(example), part = (name: string) => page.locator("#bar-view-row").getByRole("button", { name, exact: true });
  const staves = (n: number) => page.waitForFunction((want) => [...document.querySelectorAll(".sheet g.measure")].every((m) => m.querySelectorAll(":scope > g.staff").length === want) && document.querySelector(".sheet .degree"), n);
  const notes = (): Promise<number> => page.locator(".sheet g.note").count(), all = await notes(), verse = await words(page, ".sheet g.syl"), names = await words(page, ".sheet .chord-name");
  await staves(2);
  await part("Tenor").click();
  await page.waitForFunction((n) => document.querySelectorAll(".sheet g.note").length < n && document.querySelector(".sheet .degree"), all);
  await staves(2);
  await part("Lead").click();
  await staves(1);
  // The words are printed for the lead, so they move to the baritone. The chords still count all four.
  assert.deepEqual(await words(page, ".sheet g.syl"), verse);
  assert.deepEqual(await words(page, ".sheet .chord-name"), names);
  assert.equal(await page.locator(".sheet .melody").count(), 0);
  await part("Bass").dblclick();
  await staves(1);
  await page.waitForFunction(() => [...document.querySelectorAll("#bar-view-row [aria-label='Parts you see'] button")].map((b) => b.getAttribute("aria-pressed")).join() === "false,false,false,true");
  assert.ok(await part("Bass").isDisabled(), "one part always stays");
  assert.deepEqual(await page.locator("#bar-hear-row .parts").first().locator("button").evaluateAll((b) => b.map((x) => x.getAttribute("aria-pressed"))), ["true", "true", "true", "true"]);
  await page.locator(".sheet g.note .notehead").first().click();
  assert.equal(await page.locator(".members tr[data-voice]").count(), 4);
  // A word that moved is still the lead's.
  await page.locator(".sheet g.syl").first().click();
  assert.equal(await page.locator(".whose [aria-pressed=true]").innerText(), "Lead");
  const { "score.musicxml": score } = unzipSync(await saved(page, "Save"));
  assert.deepEqual(score, unzipSync(readFileSync(example))["score.musicxml"]);
  await page.close();
});

test("the logo stands before the first measure, halfway down the staves, and leaves when the music needs the room", async () => {
  const page = await opened(example), size = page.viewportSize()!, there = (n: number) => page.waitForFunction((want) => document.querySelectorAll(".sheet .logo").length === want && document.querySelector(".sheet .degree"), n);
  await page.setViewportSize({ width: 1280, height: 760 });
  await there(1);
  const [off, room] = await page.evaluate(() => {
    const logo = document.querySelector(".sheet .logo")!.getBoundingClientRect(), lines = [...document.querySelectorAll(".sheet g.system g.measure")][0].querySelectorAll(":scope > g.staff > path");
    const [first, last] = [lines[0], lines[lines.length - 1]].map((l) => l.getBoundingClientRect()), clear = [...document.querySelectorAll(".sheet g.label tspan tspan")].map((t) => { const words = document.createRange(), node = t.firstChild as Text; words.setStart(node, node.data.search(/\S/)); words.setEnd(node, node.length); return words.getBoundingClientRect().left - logo.right; });
    return [(logo.top + logo.bottom) / 2 - (first.top + last.bottom) / 2, Math.min(...clear)];
  });
  assert.ok(Math.abs(off) < 2 && room > 5 && room < 40, `${off} off the middle, ${room} to the names`);
  await page.click("[aria-label='Larger music']");
  await there(0);
  await page.click("[aria-label='Smaller music']");
  await there(1);
  await page.locator("#bar-view-row >> text=Bass").dblclick();
  await there(0);
  await page.setViewportSize(size);
  await page.close();
});

test("a line that is too full gives a measure to the next one, so that no words run into each other", async () => {
  const files = unzipSync(readFileSync(example)), long = strFromU8(files["score.musicxml"]).replace(/<syllabic>\w+<\/syllabic><text>[^<]*/g, "<syllabic>single</syllabic><text>strengthen");
  const page = await opened(example);
  // At this width the words of the first line touch when the music is drawn for the first time.
  await page.setViewportSize({ width: 1400, height: 760 });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const w = window as unknown as { lines: string[] }, sheet = document.querySelector(".sheet")!;
    w.lines = [];
    new MutationObserver(() => w.lines.push([...sheet.querySelectorAll("g.system")].map((s) => s.querySelectorAll("g.measure").length).join())).observe(sheet, { childList: true });
  });
  await page.setInputFiles("input[type=file]", { name: "long.musicxml", mimeType: "application/xml", buffer: Buffer.from(long) });
  await page.waitForFunction(() => document.querySelector(".sheet g.syl")?.textContent?.includes("strengthen") && document.querySelector(".sheet .degree"));
  const gaps = await page.evaluate(() => [...document.querySelectorAll(".sheet g.system")].filter((s) => s.querySelectorAll("g.measure").length > 1).map((s) => {
    const boxes = [...s.querySelectorAll("g.syl > text")].map((t) => t.getBoundingClientRect()).sort((x, y) => x.left - y.left);
    return Math.min(...boxes.slice(1).map((b, i) => b.left - boxes[i].right));
  }));
  assert.ok(gaps.every((g) => g > 3), gaps.join());
  const tries = await page.evaluate(() => (window as unknown as { lines: string[] }).lines);
  assert.ok(new Set(tries).size > 1, `the first try was too full: ${tries.join(" then ")}`);
  assert.equal(await page.locator(".sheet g.measure").count(), 16);
  await page.close();
});

test("a question about a hidden part brings that part back", async () => {
  const page = await opened(`${sample}score.musicxml`, `${sample}reading.json`);
  await page.locator("#bar-view-row >> text=Tenor").dblclick();
  await page.waitForFunction(() => !document.querySelector('[id="n3R"]') && document.querySelector(".sheet .degree"));
  await page.click("#tab-check");
  await page.locator(".item", { hasText: "Measure 2, baritone" }).click();
  await page.waitForSelector('[id="n3R"] .notehead');
  await page.waitForSelector(".sheet .asking");
  await page.close();
});

test("the buttons beside Play and the arrow keys go from note to note", async () => {
  const page = await opened(example), at = (): Promise<number> => page.$eval("#position", (e) => Number((e as HTMLInputElement).value));
  const lit = async (): Promise<string[]> => page.locator(".sheet g.note.on").evaluateAll((all) => all.map((n) => n.id).sort());
  await page.click("#note-after");
  assert.equal(await at(), 0, "the first press takes the first note");
  const first = await lit();
  assert.equal(first.length, 4);
  await page.click("#note-after");
  const second = await at();
  assert.ok(second > 0.3 && second < 1);
  assert.notDeepEqual(await lit(), first);
  // The keys work wherever a click went last, also on a tab or on the slider of the song.
  await page.click("#bar-hear");
  await page.keyboard.press("ArrowRight");
  assert.ok(await at() > second + 0.3);
  assert.equal(await page.getAttribute("#bar-hear", "aria-selected"), "true");
  await page.focus("#position");
  await page.keyboard.press("ArrowLeft");
  assert.ok(Math.abs(await at() - second) < 0.02);
  await page.click("#note-before");
  await page.click("#note-before");
  assert.deepEqual([await at(), await lit()], [0, first]);
  // A list keeps its keys.
  await page.focus("#instrument");
  await page.keyboard.press("ArrowRight");
  assert.equal(await at(), 0);
  // Playing goes on from the new place.
  await page.click(".play");
  await page.waitForFunction(() => Number((document.getElementById("position") as HTMLInputElement).value) > 0.2);
  await page.click("#note-after");
  await page.waitForFunction((x) => Number((document.getElementById("position") as HTMLInputElement).value) > x + 0.2, second);
  assert.equal(await page.getAttribute(".play", "aria-label"), "Pause");
  await page.close();
});

test("with one part on, the steps are the notes of that part, through repeats and within a loop", async () => {
  const page = await opened(`${sample}score.musicxml`, `${sample}reading.json`);
  await page.click("#bar-hear");
  await page.locator("#bar-hear-row >> text=Lead").dblclick();
  const at = (): Promise<number> => page.$eval("#position", (e) => Number((e as HTMLInputElement).value)), places: number[] = [];
  for (let i = 0; i < 12; i++) { await page.click("#note-after"); places.push(await at()); }
  const lead = (strFromU8(readFileSync(`${sample}score.musicxml`)).match(/id="n\d+L"/g) ?? []).length;
  assert.equal(new Set(places).size, lead);
  await page.click("#bar-control");
  await page.click("#loop");
  await page.selectOption("#loop-from", { index: 1 });
  await page.selectOption("#loop-to", { index: 1 });
  for (let i = 0; i < 4; i++) await page.click("#note-after");
  const last = await at();
  for (let i = 0; i < 4; i++) await page.click("#note-before");
  assert.ok(last < places.at(-1)! && await at() > places[0], "it stays in the loop");
  await page.close();
});

test("the buttons at the bottom stay in one row, and the bar keeps its height", async () => {
  const page = await opened(example);
  for (const width of [1920, 1440, 1261, 1100, 900]) {
    await page.setViewportSize({ width, height: 640 });
    const heights = new Set<number>();
    for (const row of ["view", "hear", "control"]) {
      await page.click(`#bar-${row}`);
      if (row === "control" && width === 1920) { await page.click("[aria-label='Down a half step']"); await page.waitForSelector("#original-key"); }
      const [tall, over, tops] = await page.evaluate(() => { const m = document.querySelector(".mixer:not([hidden])")!; return [document.querySelector<HTMLElement>(".transport")!.offsetHeight, m.scrollWidth - m.clientWidth, new Set([...m.children].filter((c) => c.getClientRects().length).map((c) => { const r = c.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); })).size] as const; });
      heights.add(tall);
      assert.ok(over <= 0 && tops === 1, `${row} at ${width}: ${over} too wide, ${tops} rows`);
    }
    assert.equal(heights.size, 1, `at ${width}`);
    // The pill ends up under the tab that is open.
    for (const row of ["hear", "view"]) {
      await page.click(`#bar-${row}`);
      await page.waitForFunction((id) => { const [pill, tab] = [".bar-tabs i", id].map((q) => document.querySelector(q)!.getBoundingClientRect()); return Math.abs(pill.x - tab.x) < 1 && Math.abs(pill.width - tab.width) < 1; }, `#bar-${row}`);
    }
  }
  await page.click("#bar-control");
  await page.focus("#bar-control");
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");  // the keys move between tabs that were reached with the keyboard
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.evaluate(() => document.activeElement!.id), "bar-view");
  assert.ok(await page.locator("#bar-view-row").isVisible());
  await page.close();
});

test("the melody is a line through the music, and a person can give a passage to another part and take it back", async () => {
  const page = await opened(example), line = (): Promise<string> => page.locator(".sheet .melody").first().getAttribute("d").then(String);
  const lead = await line();
  assert.equal(await page.locator(".sheet .melody").count(), await page.locator(".sheet g.system").count());
  await page.locator("g.note .notehead").first().click();
  await page.click("text=Give the melody to another part");
  await page.click(".giving >> text=Bass");
  await page.waitForFunction((was) => document.querySelector(".sheet .melody")!.getAttribute("d") !== was, lead);
  await page.waitForSelector("text=You said so.");
  const { contractVersion, edits } = JSON.parse(strFromU8(unzipSync(await saved(page, "Save"))["corrections.json"])) as { contractVersion: string; edits: { field: string; after: string }[] };
  assert.deepEqual([contractVersion, edits.length, edits[0].field, edits[0].after], ["0.29", 1, "melody", "B"]);
  await page.click(".giving summary");
  await page.click("text=Go back to what the app found");
  await page.waitForFunction((was) => document.querySelector(".sheet .melody")!.getAttribute("d") === was, lead);
  await page.getByRole("button", { name: "Melody", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector(".sheet .melody") && document.querySelector("g.note .degree"));
  await page.close();
});

test("where the melody changes singers over the end of a line of music, half of the way is drawn on each side", async () => {
  const page = await opened(example), ends = (): Promise<{ x: number; y: number }[]> => page.locator(".sheet .melody").evaluateAll((all) => (all as SVGPathElement[]).slice(0, 2).flatMap((p) => [p.getPointAtLength(0), p.getPointAtLength(p.getTotalLength())]).map(({ x, y }) => ({ x, y })));
  const [, out, into] = await ends(), id = await page.locator(".sheet g.system").nth(1).locator("g.note").first().getAttribute("id");
  await page.locator(`[id="${id}"] .notehead`).first().click();
  await page.click("text=Give the melody to another part");
  await page.selectOption("#melody-reach", "song");
  await page.click(".giving >> text=Bass");
  await page.waitForSelector("text=You said so.");
  const [, later, begins] = await ends();
  assert.ok(later.x > out.x && later.y > out.y + 200, "it leaves toward the bass");
  assert.ok(begins.x < into.x && begins.y > into.y + 200, "it comes from the lead");
  await page.close();
});

test("a click on a word opens the words of that singer's measure, and the order and marks can be corrected", async () => {
  const page = await opened(example);
  await page.locator("g.syl").first().click();
  const field = page.locator(".words input:focus");
  assert.equal(await field.inputValue(), "As");
  await field.fill("When");
  await page.click("text=/^Commit measure .* and stay here$/");
  await page.waitForFunction(() => document.querySelector("g.syl")!.textContent!.trim() === "When");
  await page.click(".place >> text=Close");

  const duration = (): Promise<string | null> => page.locator(".where .clock").last().textContent();
  const before = await duration();
  await page.click("text=Repeats, tempo and loudness");
  await page.selectOption("#sign-times", "2");
  assert.match((await page.locator(".signs .sum").textContent())!, /measures 1/);
  await page.click("text=Commit this order");
  await page.waitForFunction((was) => [...document.querySelectorAll(".where .clock")].at(-1)!.textContent !== was, before);
  const longer = await duration();
  await page.fill("#mark-text", "slower");
  await page.click("text=Add this mark");
  await page.waitForFunction((was) => [...document.querySelectorAll(".where .clock")].at(-1)!.textContent !== was, longer);
  const edits = JSON.parse(strFromU8(unzipSync(await saved(page, "Save"))["corrections.json"])).edits as { field: string }[];
  assert.deepEqual(edits.map((e) => e.field), ["lyric", "signs", "mark"]);
  await page.close();
});

test("playback moves through the chords, and the example saves in every format", async () => {
  const page = await opened(example);
  await page.click("[aria-label=Play]");
  await page.waitForFunction(() => document.querySelector(".body .circle .center")?.textContent === "C7");
  await page.click("[aria-label=Pause]");
  assert.equal((await saved(page, "Original pages")).subarray(0, 4).toString(), "%PDF");
  assert.equal((await saved(page, "Clean new copy")).subarray(0, 4).toString(), "%PDF");
  assert.equal((await saved(page, "MIDI")).subarray(0, 4).toString(), "MThd");
  assert.match((await saved(page, "MusicXML")).toString(), /<score-partwise/);
  await page.close();
});

test("a PDF is read, shown and saved with the project", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(READER);
  await page.setInputFiles("input[type=file]", { name: "song.pdf", mimeType: "application/pdf", buffer: Buffer.from(unzipSync(readFileSync(example))["original.pdf"]) });
  await page.waitForSelector("dialog >> text=Page 1 of 3");
  await page.waitForSelector("g.note .degree");
  assert.equal(await page.locator("dialog").count(), 0);
  const files = unzipSync(new Uint8Array(await saved(page, "Save")));
  assert.deepEqual(Object.keys(files).sort(), ["corrected/analysis.json", "corrected/score.musicxml", "corrections.json", "original.pdf", "reading.json", "score.musicxml"]);
  await page.close();
});

test("reading can be cancelled, and a damaged file or a missing reader is explained", async () => {
  const page = await browser.newPage();
  const pdf = (content: string) => ({ name: "song.pdf", mimeType: "application/pdf", buffer: Buffer.from(content) });
  await page.goto(READER);
  const removed = page.waitForRequest((r) => r.method() === "DELETE");
  await page.setInputFiles("input[type=file]", pdf("%PDF-1.4"));
  await page.click("dialog >> text=Cancel");
  await removed;
  assert.equal(await page.locator(".loaded, dialog, .notice:visible").count(), 0);
  await page.goto(address);
  await page.setInputFiles("input[type=file]", pdf("%PDF-1.4"));
  await page.waitForSelector(".notice >> text=PDF reader is not running");
  await page.close();
});

test("music read on Windows keeps its doubtful notes, and any chord's notes can be fixed", async () => {
  const windows = readFileSync(`${sample}score.musicxml`, "utf8").replaceAll("\n", "\r\n");
  const page = await opened(`${sample}score.musicxml`);
  await page.setInputFiles("input[type=file]", [{ name: "score.musicxml", mimeType: "text/xml", buffer: Buffer.from(windows) }, { name: "reading.json", mimeType: "application/json", buffer: readFileSync(`${sample}reading.json`) }]);
  await page.waitForSelector("g.note.doubtful#n3R");
  await page.locator('[id="n1L"] .notehead').click();
  await page.click("[aria-label='Check the Lead note']");
  await page.click("text=Lower");
  await page.locator(".tried").getByText("Commit this alternative").click();
  await page.waitForSelector("g.note.corrected#n1L");
  await page.close();
});

test("a missed note can be added, heard, saved and taken back", async () => {
  const incomplete = sample.replace("sample/", "sample-project/");
  const page = await opened(`${incomplete}score.musicxml`, `${incomplete}reading.json`);
  const count = await page.locator("g.note").count();
  // The baritone has no note in measure 3.
  await page.locator('[id="n5T"] .notehead').click();
  await page.click("[aria-label='Add a Baritone note']");
  assert.equal(await page.locator("#new-voice").inputValue(), "R");
  assert.equal(await page.locator("#new-length").inputValue(), "4");
  for (let i = 0; i < 3; i++) await page.click("text=Lower"); // from G3, the baritone's last note
  await page.click("[aria-label='Lower by a half step']");
  assert.equal(await page.locator(".card h3").textContent(), "D♭3, whole note");
  await page.selectOption("#new-start", { label: "Beat 2" });
  await page.waitForSelector("text=beat");
  assert.equal(await page.locator("text=Add this note").isDisabled(), true); // four beats from beat 2 do not fit
  await page.selectOption("#new-length", { label: "half note" });
  await page.click("text=Add this note");
  await page.waitForSelector("g.note.corrected#a1");
  assert.equal(await page.locator("g.note").count(), count + 1);
  const files = unzipSync(new Uint8Array(await saved(page, "Save")));
  assert.deepEqual(JSON.parse(strFromU8(files["corrections.json"])).edits, [{ id: "p1", op: "insert", noteId: "a1", at: { measureId: "m3", offset: "1" }, duration: "2", voice: "R", after: "Db3", by: { kind: "person" } }]);
  await page.click("#tab-check");
  await page.locator("summary", { hasText: "Settled" }).click();
  await page.locator(".item", { hasText: "Measure 3, baritone" }).click();
  await page.click("text=Undo my answer");
  await page.waitForSelector("g.note#a1", { state: "detached" });
  await page.close();
});

test("nothing went wrong in the console", () => assert.deepEqual(problems, []));

test("no dot or ring covers a note of another singer", async () => {
  const page = await opened(example);
  const [marks, covering] = await page.evaluate(() => {
    const all = [...document.querySelectorAll(".sheet .loudness, .sheet .ring")];
    return [all.length, all.filter((mark) => [...mark.closest("g.system")!.querySelectorAll("g.notehead, g.stem")].some((x) => x.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING)).length];
  });
  assert.ok(marks > 100);
  assert.equal(covering, 0);
  await page.close();
});

test("every measure has a number that touches nothing, and a pickup has none", async () => {
  // The second song begins with a pickup and has a breath mark at the end of its measures.
  const plain = strFromU8(unzipSync(new Uint8Array(readFileSync(example)))["score.musicxml"]), split = plain.indexOf('<part id="P2"');
  const pickup = plain.replace(/<measure number="(\d+)" id="(\w+)">/g, (_, n, id) => `<measure number="${Number(n) - 1}" id="${id}"${n === "1" ? ' implicit="yes"' : ""}>`);
  const cut = pickup.indexOf('<part id="P2"');
  assert.ok(split > 0 && cut > 0);
  const breaths = pickup.slice(0, cut).replace(/<\/note>(?=\s*<backup>)/g, (end) => `<notations><articulations><breath-mark placement="above"/></articulations></notations>${end}`) + pickup.slice(cut);
  for (const [xml, first, last] of [[plain, 1, 16], [breaths, 1, 15]] as const) {
    const page = await opened(example);
    await page.setInputFiles("input[type=file]", { name: "numbers.musicxml", mimeType: "text/xml", buffer: Buffer.from(xml) });
    await page.waitForFunction((n) => { const all = document.querySelectorAll(".sheet g.mNum"); return all.length === n && all[0].querySelector("text")?.getAttribute("font-size") === "518px"; }, last - first + 1);
    const [numbers, touching] = await page.evaluate(() => {
      const box = (e: Element) => { const b = e.getBoundingClientRect(), trim = e.matches("text, g.syl, g.mNum") ? b.height * 0.2 : 0; return { left: b.left, right: b.right, top: b.top + trim, bottom: b.bottom - trim }; };
      const all = [...document.querySelectorAll(".sheet g.mNum")], others = [...document.querySelectorAll(".sheet :is(text.chord-name, text.degree, g.notehead, g.stem, g.accid, g.clef, g.breath, g.syl, g.beam, g.flag, g.tie)")];
      return [all.map((m) => m.textContent!.trim()), all.flatMap((m) => others.filter((o) => { const a = box(m), b = box(o); return b.right > b.left && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }).map((o) => `${m.textContent!.trim()} ${o.getAttribute("class")}`))];
    });
    assert.deepEqual(numbers, Array.from({ length: last }, (_, i) => String(i + 1)));
    assert.deepEqual(touching, []);
    await page.close();
  }
});

test("a triplet has its bracket and its 3 in the score and in the pictures in Check", async () => {
  const page = await opened(example);
  assert.equal(await page.locator(".sheet g.tuplet").count(), 0);
  // The lead's first two quarter notes become a triplet of three.
  const xml = strFromU8(unzipSync(new Uint8Array(readFileSync(example)))["score.musicxml"]);
  const note = /<note id="n1L">.*?<\/note>/s.exec(xml)![0], second = /<note id="n2L">.*?<\/note>/s.exec(xml)![0], length = Number(/<duration>(\d+)/.exec(note)![1]);
  const three = [note, second, second.replace('id="n2L"', 'id="n999L"')].map((n) => n.replace(/<duration>\d+/, `<duration>${length * 2}`).replace(/(<type>quarter<\/type>)/, "$1<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"));
  // Three times as many divisions, so that the lengths are whole numbers.
  const finer = xml.replace(note, "NOTE1").replace(second, "NOTE2").replace(/<(divisions|duration)>(\d+)/g, (_, tag, n) => `<${tag}>${Number(n) * 3}`).replace("NOTE1", three[0]).replace("NOTE2", three[1] + three[2]);
  await page.setInputFiles("input[type=file]", { name: "triplet.musicxml", mimeType: "text/xml", buffer: Buffer.from(finer) });
  await page.waitForSelector(".sheet g.tuplet g.tupletNum");
  assert.deepEqual(await page.locator(".sheet g.tuplet g.note").evaluateAll((all) => all.map((n) => n.id)), ["n1L", "n2L", "n999L"]);
  assert.equal(await page.locator(".sheet g.tuplet g.tupletBracket").count(), 1);
  await page.locator('[id="n2L"] .notehead').click();
  await page.click(".members [aria-label$='the Lead note']");
  await page.waitForSelector(".snippet g.tuplet g.tupletNum");
  await page.close();
});

test("the music keeps the chosen chord in view beside the original page, which can be enlarged", async () => {
  const page = await opened(example);
  await page.setViewportSize({ width: 1200, height: 560 });
  const seen = (what: string, view: string): Promise<boolean> => page.evaluate(([what, view]) => { const a = document.querySelector(what)?.getBoundingClientRect(), b = document.querySelector(view)!.getBoundingClientRect(); return a !== undefined && a.top >= b.top - 1 && a.bottom <= b.bottom + 1 && a.right > b.left && a.left < b.right; }, [what, view]);
  const calm = (): Promise<void> => page.waitForTimeout(700);
  await page.locator("g.notehead").last().click();
  await page.locator(".sheet").evaluate((el) => el.scrollTo(0, 0));
  assert.equal(await seen(".band", ".sheet"), false);
  await page.click("text=Original page");
  await page.waitForSelector(".leaf .spot");
  await calm();
  assert.ok(await seen(".band", ".sheet"), "the chord is in view when the page opens");
  const width = (): Promise<number> => page.locator(".leaf canvas").evaluate((el) => el.getBoundingClientRect().width), before = await width();
  for (let i = 0; i < 4; i++) await page.click("[aria-label='Larger original page']");
  assert.ok(Math.abs((await width()) / before - 1.25 ** 4) < 0.02);
  assert.ok(await seen(".leaf .spot", ".page-view"), "the marked note stays in view");
  await page.click("[aria-label^='Fit the original page']");
  assert.ok(Math.abs((await width()) / before - 1) < 0.05);
  await page.hover(".page-view");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelector("[aria-label^='Fit the original page']")!.textContent !== "100%");
  await page.click("[aria-label^='Fit the original page']");
  await page.click("text=Original page");
  await calm();
  assert.ok(await seen(".band", ".sheet"), "and when it closes");
  await page.click("[aria-label='Larger music']");
  await calm();
  assert.ok(await seen(".band", ".sheet"), "and in another size");
  await page.close();
});

test("a singer can get words of their own, or those of another singer", async () => {
  const page = await opened(example);
  await page.locator("g.syl").first().click();
  const field = page.locator(".words input").first(), lead = await page.locator(".words input").evaluateAll((all) => all.map((el) => (el as HTMLInputElement).value));
  await page.click(".whose >> text=Bass");
  // One line of words is printed for all four, so nothing is asked of the bass.
  assert.match(await page.locator(".shared").innerText(), /bass sings the words of the lead here: “.+”.*nothing to do/);
  assert.equal(await page.locator(".words input").count(), 0);
  await page.click("text=Give the bass words of their own");
  assert.equal(await field.inputValue(), "");
  assert.equal(await page.locator(".theirs").first().textContent(), `Lead: ${lead[0]}`);
  await page.locator(".body form").getByRole("button", { name: "Lead" }).click();
  assert.equal(await field.inputValue(), lead[0]);
  await field.fill("Doo");
  await page.locator(".words input").nth(1).fill("_");
  await page.click("text=/^Commit measure .* and stay here$/");
  await page.waitForFunction(() => [...document.querySelectorAll("g.syl")].some((g) => g.textContent!.trim() === "Doo"));
  const edits = JSON.parse(strFromU8(unzipSync(await saved(page, "Save"))["corrections.json"])).edits as { noteId: string; field: string; after: string; by: { kind: string } }[];
  const doo = edits.find((e) => e.after === "Doo")!;
  assert.ok(doo.noteId.endsWith("B") && doo.field === "lyric" && doo.by.kind === "person");
  assert.ok(edits.some((e) => e.after === "_"), "a held syllable is kept");
  assert.ok(edits.every((e) => e.noteId.endsWith("B")), "the lead keeps its words");
  await page.close();
});

test("Ctrl and the wheel change the size of what is under the mouse, and never of the whole window", async () => {
  const page = await opened(example);
  await page.click("text=Original page");
  await page.waitForSelector(".leaf canvas");
  // The browser enlarges the window for every such turn that the page does not keep for itself.
  await page.evaluate(() => { const w = window as unknown as { free: number }; w.free = 0; addEventListener("wheel", (e) => { if (e.ctrlKey && !e.defaultPrevented) w.free++; }); });
  const sizes = (): Promise<{ music: number; page: number }> => page.evaluate(() => ({ music: document.querySelector(".sheet g.notehead")!.getBoundingClientRect().height, page: document.querySelector(".leaf")!.getBoundingClientRect().width }));
  const turn = async (over: string, by: number, times = 1): Promise<{ music: number; page: number }> => {
    const box = (await page.locator(over).first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height, 300) / 2);
    await page.keyboard.down("Control");
    for (let i = 0; i < times; i++) await page.mouse.wheel(0, by);
    await page.keyboard.up("Control");
    await page.waitForTimeout(900);
    return sizes();
  };
  const first = await sizes(), music = await turn(".sheet", -100, 3);
  assert.ok(Math.abs(music.music / first.music - 1.15 ** 3) < 0.05, `the music grew by ${music.music / first.music}`);
  assert.equal(music.page, first.page);
  const leaf = await turn(".page-view", -4, 5);
  assert.ok(Math.abs(leaf.page / music.page - Math.exp(0.2)) < 0.02, `pinching enlarged the page by ${leaf.page / music.page}`);
  assert.equal(leaf.music, music.music);
  for (const over of [".panel", ".transport", ".top", ".border"]) assert.deepEqual(await turn(over, -100), leaf, over);
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  assert.deepEqual(await turn("dialog.guide", -100), leaf);
  assert.equal(await page.evaluate(() => (window as unknown as { free: number }).free), 0);
  await page.close();
});
