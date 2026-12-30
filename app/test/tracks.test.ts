/** Plays the contract's sample tracks, which are plain tones, and listens to what comes out. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const root = new URL("../../contract/sample-project/", import.meta.url).pathname;
const folder = mkdtempSync(join(tmpdir(), "tracks-")), project = join(folder, "Sample.barbershop");
let server: PreviewServer, browser: Browser, address: string;
const problems: string[] = [];
before(async () => {
  const files = (readdirSync(root, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  writeFileSync(project, zipSync(Object.fromEntries(files.map((f) => [f.slice(root.length), new Uint8Array(readFileSync(f))]))));
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4196 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true }); });

/** Notes when each recording starts, from where, for how long, and how loud it comes out. */
async function opened(file: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/\/api\/(vocals|app)$/.test(m.location().url)) /* only the PC version has these */ problems.push(m.text()); });
  await page.addInitScript(() => {
    const w = window as any, start = AudioBufferSourceNode.prototype.start;
    w.starts = [];
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, length?: number) { w.starts.push([when, offset, length, this.buffer!.duration]); return length === undefined ? start.call(this, when, offset) : start.call(this, when, offset, length); };
    const connect = AudioNode.prototype.connect as any;
    AudioNode.prototype.connect = function (this: AudioNode, to: any, ...more: any[]) {
      if (to === this.context.destination) { w.meter ??= new AnalyserNode(this.context, { fftSize: 32768 }); connect.call(this, w.meter); }
      return connect.call(this, to, ...more);
    } as any;
    /** Decibels at one pitch. */
    w.levelAt = (midi: number) => {
      const m = w.meter as AnalyserNode, bins = new Float32Array(m.frequencyBinCount), at = Math.round((440 * 2 ** ((midi - 69) / 12) * m.fftSize) / m.context.sampleRate);
      m.smoothingTimeConstant = 0;
      m.getFloatFrequencyData(bins);
      return Math.max(...bins.slice(at - 1, at + 2));
    };
  });
  await page.goto(address);
  await page.setInputFiles("input[type=file]", file);
  await page.waitForSelector("g.note .degree");
  return page;
}
const starts = (page: Page): Promise<number[][]> => page.evaluate(() => { const w = window as any, s = w.starts; w.starts = []; return s; });

test("the tracks are a fourth sound that keeps its own clock", async () => {
  const page = await opened(project);
  assert.deepEqual(await page.locator("#instrument option").allTextContents(), ["Voices", "Piano", "Organ", "Sung tracks"]);
  assert.equal(await page.locator("#instrument").inputValue(), "voices");
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForFunction(() => (document.getElementById("tempo") as HTMLInputElement).title.includes("was sung at"));
  assert.match(await page.locator(".where").innerText(), /0:12/);
  await starts(page);
  await page.click(".play");
  await page.waitForTimeout(1200);
  const all = await starts(page);
  assert.equal(all.length, 4);
  assert.equal(new Set(all.map((s) => s[0])).size, 1, "all on one clock");
  assert.deepEqual(all.map((s) => s[1]).sort(), [0.5, 0.5, 0.5, 0.75]);
  const levelAt = (midi: number): Promise<number> => page.evaluate((m) => (window as any).levelAt(m), midi);
  // The lead holds A3 through the first two chords.
  const before = [await levelAt(53), await levelAt(57)];
  assert.ok(Math.min(...before) > -50, String(before));
  await page.click("#bar-hear-row >> text=Lead");
  await page.waitForTimeout(1000);
  const without = await levelAt(57);
  assert.ok(without < before[1] - 25, `the lead went from ${before[1]} to ${without} dB`);
  await page.click(".play");
  await page.close();
});

test("a click plays one syllable, and the other sounds are as before", async () => {
  const page = await opened(project);
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForFunction(() => (document.getElementById("tempo") as HTMLInputElement).title.includes("was sung at"));
  await starts(page);
  await page.locator('[id="n2T"] .notehead').click({ force: true });
  await page.waitForTimeout(300);
  const [one, ...others] = await starts(page);
  assert.equal(others.length, 0);
  assert.ok(Math.abs(one[1] - (0.5 + 1.44)) < 0.001 && Math.abs(one[2] - 1.55) < 0.001, String(one));
  await page.locator(".segments >> text=Chord").or(page.getByRole("button", { name: "Chord", exact: true })).first().click();
  await page.waitForTimeout(300);
  assert.equal((await starts(page)).length, 4);

  await page.selectOption("#instrument", "piano");
  assert.equal(await page.getAttribute("#tempo", "title"), "");
  await page.locator('[id="n2T"] .notehead').click({ force: true });
  await page.waitForTimeout(500);
  assert.equal((await starts(page)).length, 4);
  await page.close();
});

test("a balance set by hand is heard in the singing at once", async () => {
  const page = await opened(project);
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForFunction(() => (document.getElementById("tempo") as HTMLInputElement).title.includes("was sung at"));
  await page.evaluate(() => {
    const w = window as any, set = AudioParam.prototype.setValueAtTime;
    w.gains = [];
    AudioParam.prototype.setValueAtTime = function (value: number, when: number) { w.gains.push(value); return set.call(this, value, when); };
  });
  await page.locator('[id="n2B"] .notehead').click({ force: true });
  await page.click("#adjust-balance");
  assert.equal(await page.locator("#balance-sung").count(), 0, "the singing has this balance already");
  await page.evaluate(() => { (window as any).gains = []; });
  const was = Number((await page.locator("output[for=level-B]").innerText()).replace("Full", "0").replace("−", "-").replace(" dB", ""));
  await page.locator("#level-B").evaluate((el) => { (el as HTMLInputElement).value = "-12"; el.dispatchEvent(new Event("change")); });
  await page.waitForSelector("#balance-sung");
  await page.waitForFunction((want) => (window as any).gains.some((g: number) => Math.abs(g - want) < 0.001), 10 ** ((-12 - was) / 20));
  await page.close();
});

test("the tracks stay in the project, and other songs do not offer them", async () => {
  const page = await opened(project);
  await page.click("#menu-button");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const files = unzipSync(readFileSync(await file.path()));
  assert.deepEqual(files["vocals/tracks/T.wav"], new Uint8Array(readFileSync(join(root, "vocals/tracks/T.wav"))));
  assert.ok(strFromU8(files["vocals/tracks/tracks.json"]).includes("songStart"));
  await page.setInputFiles("input[type=file]", new URL("./aura-lee.barbershop", import.meta.url).pathname);
  await page.waitForFunction(() => /Aura/.test(document.title));
  assert.equal(await page.locator("#instrument option").count(), 3);
  assert.deepEqual(problems, []);
  await page.close();
});
