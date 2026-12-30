/** Transposes songs in the built page, and compares every key with the song as it was. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { analyze } from "@barbershop-chords/analyzer";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { type Browser, chromium, type Download, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";
import "../../viewer/test/setup.ts";
import type { Chord, Reading } from "../../viewer/src/contract.ts";
import { cut, type VoiceIndex } from "../../viewer/src/cut.ts";
import { applyEdits } from "../../viewer/src/edits.ts";
import { openFiles, type Project } from "../../viewer/src/project.ts";
import { explanationOf, speakable } from "../../viewer/src/speech.ts";
import { chordThere, transposeProject } from "../../viewer/src/transpose.ts";

const at = (path: string): string => new URL(path, import.meta.url).pathname;
const example = at("./aura-lee.barbershop"), sample = at("../../contract/sample-project/");
const folder = mkdtempSync(join(tmpdir(), "transpose-")), sung = join(folder, "Sample.barbershop");
let server: PreviewServer, browser: Browser, address: string;
const problems: string[] = [];
before(async () => {
  const files = readdirSync(sample, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  writeFileSync(sung, zipSync(Object.fromEntries(files.map((f) => [f.slice(sample.length), new Uint8Array(readFileSync(f))]))));
  server = await preview({ root: at(".."), preview: { port: 4188 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true }); });

async function opened(file: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/\/api\/(vocals|app)$/.test(m.location().url)) problems.push(m.text()); });
  await page.goto(address);
  await page.setInputFiles("input[type=file]", file);
  await page.waitForSelector("g.note .degree");
  return page;
}
/** `ticks` are the boxes to press in the question before a clean copy. */
async function saved(page: Page, name: string, ticks: string[] = [], own = ""): Promise<{ name: string; bytes: Buffer; path: string }> {
  await page.click("#menu-button");
  if (name !== "Save") await page.click("#export-menu summary");
  const chosen = async (): Promise<void> => {
    await page.click(name === "Save" ? "#save" : `#export-menu button:has-text("${name}")`);
    if (name === "Clean new copy") for (const box of ticks) await page.click(`#clean-${box}`);
    if (own) await page.fill("#clean-own", own);
    if (name === "Clean new copy") await page.click("dialog >> text=Export PDF");
  };
  const [file] = await Promise.all([page.waitForEvent("download"), chosen()]) as [Download, void];
  const path = await file.path();
  return { name: file.suggestedFilename(), bytes: readFileSync(path), path };
}
const key = (page: Page, words: string): Promise<unknown> => page.waitForFunction((w) => document.querySelector(".credits")?.textContent?.includes(w), words);
const names = async (page: Page): Promise<string[]> => (await page.locator(".sheet .chord-name").allTextContents()).map((t) => t.trim());
const text = (pdf: string): string => execFileSync("pdftotext", ["-layout", pdf, "-"]).toString();
const canRead = ((): boolean => { try { execFileSync("pdftotext", ["-v"], { stdio: "ignore" }); return true; } catch { return false; } })();

test("chords keep their certainty, their numbers and their spelling in every key, and all can be read aloud", async () => {
  const p = await openFiles([{ name: "aura-lee.barbershop", bytes: new Uint8Array(readFileSync(example)) }]), index = JSON.parse(readFileSync(at("../../viewer/assets/voice/index.json"), "utf8")) as VoiceIndex;
  const run = (q: Project, roots?: (string | null)[]) => analyze(applyEdits(q.xml, q.edits, q.voices).xml, q.voices, [], (q.reading as Reading).notes, roots);
  const was = await run(p);
  for (let transpose = -12; transpose <= 12; transpose++) {
    if (!transpose) continue;
    const { view, shift } = transposeProject({ ...p, transpose })!, wanted = was.chords.map((c) => chordThere(shift, c.measureId, c.name));
    const now = await run(view, wanted.map((n) => /^[A-G][#b]*/.exec(n)?.[0] ?? null));
    assert.deepEqual(now.chords.map((c) => c.name), wanted, `${transpose}`);
    const facts = (a: typeof was): unknown => a.chords.map((c) => [c.confidence, c.function, c.members.map((m) => [m.noteId, m.degree, m.level])]);
    assert.deepEqual(facts(now), facts(was), `${transpose}`);
    assert.equal(now.suspectNotes.length, was.suspectNotes.length);
    const lines = [...now.chords.flatMap((c) => explanationOf(c as Chord, (v) => p.voices.find((x) => x.id === v)?.name ?? v)), ...(now.progressions ?? []).map((x) => speakable(x.explanation))];
    assert.deepEqual([...new Set(lines.filter((l) => !cut(l, index)))], [], `${transpose}`);
  }
});

test("the buttons move the song, what is saved follows, and the original page keeps its key and says so", { timeout: 60000 }, async () => {
  const page = await opened(example), before = await names(page);
  assert.equal(await page.textContent("#transposed"), "B♭ major");
  assert.ok(await page.locator("#original-key").isHidden());
  await page.locator('[id="' + await page.locator("g.note").nth(12).getAttribute("id") + '"] .notehead').click();
  const place = await page.textContent(".place");
  // Two quick presses count as two.
  await page.evaluate(() => { const up = document.querySelector<HTMLElement>("[aria-label='Up a half step']")!; up.click(); up.click(); });
  await key(page, "C major, transposed up 2 half steps from B♭ major");
  assert.equal(await page.textContent("#transposed"), "C majorup 2");
  assert.equal(await page.textContent(".place"), place, "the chosen chord stays chosen");
  const after = await names(page);
  assert.equal(after.length, before.length);
  assert.equal(before.includes("B♭"), true);
  assert.equal(after[before.indexOf("B♭")], "C");
  await page.click("text=Original page");
  await page.waitForSelector(".page-key:visible");
  assert.equal(await page.textContent(".page-key"), "This page is in the song's original key, B♭ major. The transposed music is in C major.");

  const xml = await saved(page, "MusicXML");
  assert.equal(xml.name, "aura-lee in C major.musicxml");
  assert.match(xml.bytes.toString(), /<fifths>0<\/fifths>/);
  assert.doesNotMatch(xml.bytes.toString(), /<fifths>-2<\/fifths>/);
  assert.equal((await saved(page, "MIDI")).name, "aura-lee in C major.mid");
  await page.click("#menu-button");
  await page.click("#export-menu summary");
  assert.match(await page.textContent("#export-menu button:has-text('Original pages')") ?? "", /These stay in the song's original key, B♭ major/);
  await page.keyboard.press("Escape");
  const pages = await saved(page, "Original pages"), clean = await saved(page, "Clean new copy");
  assert.deepEqual([pages.name, clean.name], ["aura-lee with chords (original key).pdf", "aura-lee in C major clean copy.pdf"]);
  if (canRead) {
    assert.match(text(clean.path), /Transposed from B♭ major to C major/);
    assert.match(text(clean.path), /Aura Lee[^]*Quartet Theory additions[^]*Transposed from B♭ major[^]*Notes/);
    assert.match(text(pages.path), /B♭/);
    assert.doesNotMatch(text(clean.path), /B♭7?\s+(E♭|F7)/);
    // What the person chose before the export is drawn, whatever the screen shows.
    assert.match(text(clean.path), /Chord names above[^]*Numbers beside the notes/);
    assert.doesNotMatch(text(clean.path), /Colors behind the notes/);
    assert.match(text(clean.path), /yellow line/);
    const other = text((await saved(page, "Clean new copy", ["names", "numbers", "balance", "melody"], "The bass sings an octave lower in measure 2.\n\nNew last word: “home”")).path);
    assert.match(other, /Changed on purpose[^]*• The bass sings an octave lower in measure 2\.\s*• New last word: “home”/);
    assert.match(other, /Colors behind the notes/);
    assert.doesNotMatch(other, /Chord names above|Numbers beside|yellow line|C7/);
  }
  await page.click("#menu-button");
  await page.click("#export-menu summary");
  await page.click("#export-menu button:has-text('Clean new copy')");
  assert.deepEqual(await page.locator("dialog input").evaluateAll((all) => all.map((x) => (x as HTMLInputElement).checked)), [true, true, false, true], "it begins with the usual answers again");
  if (canRead) assert.match(await page.inputValue("#clean-own"), /^The bass sings[^]*“home”$/, "the song keeps what the person wrote");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/clean.png` });
  await page.click("dialog >> text=Cancel");
  assert.equal(await page.locator("dialog").count(), 0);

  const project = await saved(page, "Save"), inside = unzipSync(new Uint8Array(project.bytes)), own = unzipSync(new Uint8Array(readFileSync(example)));
  assert.equal(project.name, "aura-lee.barbershop");
  if (canRead) assert.match(strFromU8(inside["viewer/changes.txt"]), /^The bass sings/);
  assert.deepEqual(inside["score.musicxml"], own["score.musicxml"], "the reading itself is untouched");
  assert.equal(JSON.parse(strFromU8(inside["corrections.json"])).transpose, 2);
  execFileSync(process.env.PYTHON ?? "python3", [at("../../contract/validate.py"), project.path], { stdio: "pipe" });
  // What the singers get is in the new key.
  execFileSync(process.env.PYTHON ?? "python3", [at("../../vocals/build_song.py"), project.path, join(folder, "song.json")], { stdio: "pipe" });
  const lead = JSON.parse(readFileSync(join(folder, "song.json"), "utf8")).parts.find((x: { voice: string }) => x.voice === "L").notes[0];
  assert.match(xml.bytes.toString(), new RegExp(`id="${lead.noteIds[0]}"[\\s\\S]{0,200}?<step>${lead.pitch[0]}</step>\\s*<octave>${lead.pitch.at(-1)}<`));
  await page.setInputFiles("input[type=file]", { name: "again.barbershop", mimeType: "application/zip", buffer: project.bytes });
  await page.waitForFunction(() => document.querySelector(".place") === null);
  await key(page, "C major, transposed up 2");
  assert.deepEqual(await names(page), after);
  await page.click("#bar-control");
  await page.click("#original-key");
  await page.waitForFunction(() => !document.querySelector(".credits")!.textContent!.includes("transposed"));
  assert.deepEqual(await names(page), before);
  assert.ok(await page.locator(".page-key").isHidden());
  await page.close();
});

test("a note corrected in another key is right in the original one too", async () => {
  const page = await opened(example);
  await page.click("#bar-control");
  for (let i = 1; i <= 4; i++) { await page.click("[aria-label='Up a half step']"); await key(page, `transposed up ${i} half`); }
  await key(page, "D major");
  const id = (await page.locator("g.note:has(.notehead)").nth(20).getAttribute("id"))!;
  await page.locator(`[id="${id}"] .notehead`).click();
  await page.locator("tr.picked button").click();
  assert.match(await page.textContent("#other-key") ?? "", /The original page is in B♭ major, and the notes here are in D major/);
  await page.click("text=Higher");
  await page.locator("text=Commit this alternative").last().click();
  await page.waitForSelector(`[id="${id}"].corrected`);
  const project = await saved(page, "Save"), inside = unzipSync(new Uint8Array(project.bytes)), [edit] = JSON.parse(strFromU8(inside["corrections.json"])).edits.filter((e: { noteId: string }) => e.noteId === id);
  execFileSync(process.env.PYTHON ?? "python3", [at("../../contract/validate.py"), project.path], { stdio: "pipe" });
  const pitch = (xml: string): string => new RegExp(`id="${id}"[\\s\\S]*?<step>(\\w)</step>(?:\\s*<alter>(-?\\d)</alter>)?\\s*<octave>(\\d)`).exec(xml)!.slice(1).map((x) => ({ "-1": "b", 1: "#" })[x ?? ""] ?? x ?? "").join("");
  assert.equal(edit.before, pitch(strFromU8(inside["score.musicxml"])), "the correction is kept as the page has it");
  await page.close();
});

test("singing in the old key gives way to another sound and says so", async () => {
  const page = await opened(sung);
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#tempo")!.title.includes("was sung at"));
  await page.click("#bar-control");
  await page.click("[aria-label='Down a half step']");
  await page.waitForSelector(".notice >> text=The sung tracks were sung in F major");
  assert.notEqual(await page.inputValue("#instrument"), "tracks");
  assert.equal(await page.locator("#instrument option[value=tracks]").textContent(), "Sung tracks (F major)");
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForSelector(".notice >> text=These tracks were sung in F major, and the music is in E major");
  await page.click("#bar-control");
  await page.click("#original-key");
  await page.waitForFunction(() => document.querySelector("#instrument option[value=tracks]")?.textContent === "Sung tracks");
  await page.close();
});

test("an octave is the furthest, and nothing went wrong in the console", { timeout: 60000 }, async () => {
  const page = await opened(example);
  await page.evaluate(() => { for (let i = 0; i < 15; i++) document.querySelector<HTMLElement>("[aria-label='Down a half step']")!.click(); });
  await key(page, "B♭ major, transposed down 12 half steps from B♭ major");
  assert.ok(await page.locator("[aria-label='Down a half step']").isDisabled());
  await page.close();
  assert.deepEqual(problems, []);
});
