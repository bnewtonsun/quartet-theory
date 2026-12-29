/** Plays sung tracks at another tempo in the built page, and repeats measures. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { zipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const at = (path: string): string => new URL(path, import.meta.url).pathname;
const sample = at("../../contract/sample-project/"), folder = mkdtempSync(join(tmpdir(), "slow-")), sung = join(folder, "Sample.barbershop");
let server: PreviewServer, browser: Browser, page: Page;
const problems: string[] = [];
before(async () => {
  const files = readdirSync(sample, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  writeFileSync(sung, zipSync(Object.fromEntries(files.map((f) => [f.slice(sample.length), new Uint8Array(readFileSync(f))]))));
  server = await preview({ root: at(".."), preview: { port: 4189 }, logLevel: "error" });
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => problems.push(e.message));
  // Notes the speed and length of every sound that starts, because a test cannot listen.
  await page.addInitScript(() => {
    const w = window as unknown as { started: number[] }, start = AudioBufferSourceNode.prototype.start;
    w.started = [];
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...how: number[]) { w.started.push(this.buffer!.duration); start.apply(this, how as [number]); };
  });
  await page.goto(server.resolvedUrls!.local[0]);
  await page.setInputFiles("input[type=file]", sung);
  await page.waitForSelector("g.note .degree");
});
after(async () => { await browser?.close(); await server?.close(); rmSync(folder, { recursive: true, force: true }); });

const place = (): Promise<number> => page.$eval("#position", (e) => Number((e as HTMLInputElement).value));
const length = (): Promise<number> => page.$eval("#position", (e) => Number((e as HTMLInputElement).max));
const tempo = (): Promise<string> => page.inputValue("#tempo");
const setTempo = (to: number): Promise<void> => page.$eval("#tempo", (e, v) => { (e as HTMLInputElement).value = String(v); e.dispatchEvent(new Event("input")); e.dispatchEvent(new Event("change")); }, to);
const started = (): Promise<number[]> => page.evaluate(() => (window as unknown as { started: number[] }).started.splice(0));

test("sung tracks play at half their tempo", async () => {
  await page.selectOption("#instrument", "tracks");
  await page.waitForFunction(() => (document.getElementById("tempo") as HTMLInputElement).min === "40" && (document.getElementById("tempo") as HTMLInputElement).max === "100");
  assert.equal(await tempo(), "80");
  const whole = await length();
  await setTempo(40);
  assert.ok(Math.abs((await length()) - 2 * whole) < 0.02);
  await started();
  await page.click(".play");
  await page.waitForFunction(() => Number((document.getElementById("position") as HTMLInputElement).value) > 1);
  const slowed = await started();
  assert.ok(slowed.length >= 4 && slowed.every((s) => s > whole), `four longer voices, not ${slowed}`);
  await page.click(".play");
  assert.equal(await page.locator("rect.looped").count(), 0);
});

test("a change of tempo while it plays goes on from the same place in the song", async () => {
  await page.click(".play");
  await page.waitForFunction(() => Number((document.getElementById("position") as HTMLInputElement).value) > 2);
  const part = (await place()) / (await length());
  await setTempo(60);
  await page.waitForSelector(".play[aria-label=Pause]");
  const now = (await place()) / (await length());
  assert.ok(now >= part - 0.01 && now < part + 0.1);
  await page.click(".play");
});

for (const sound of ["tracks", "piano"]) test(`measures repeat and get faster up to the song's own tempo, with ${sound}`, { timeout: 90000 }, async () => {
  await page.selectOption("#instrument", sound);
  await page.click("#loop");
  await page.selectOption("#loop-from", { index: 1 });
  await page.selectOption("#loop-to", { index: 1 });
  await page.selectOption("#loop-speed", { label: "10% faster each time" });
  assert.equal(await page.locator("rect.looped").count(), 1);
  const own = sound === "tracks" ? 80 : Number(await tempo());
  await setTempo(Math.round(own * 0.85));
  // Every place that the slider shows, as a share of the song.
  await page.evaluate(() => { const w = window as unknown as { seen: number[]; watch: number }, s = document.getElementById("position") as HTMLInputElement; w.seen = []; w.watch = window.setInterval(() => w.seen.push(Number(s.value) / Number(s.max)), 20); });
  await page.click(".play");
  await page.waitForFunction((full) => (document.getElementById("tempo") as HTMLInputElement).value === String(full), own, { timeout: 40000 });
  await page.waitForTimeout(1500);
  const seen = await page.evaluate(() => { const w = window as unknown as { seen: number[]; watch: number }; clearInterval(w.watch); return w.seen; });
  assert.equal(await page.getAttribute(".play", "aria-label"), "Pause", "it goes on");
  await page.click(".play");
  const back = seen.filter((x, i) => i && x < seen[i - 1] - 0.05).length;
  assert.ok(back >= 2, `it went back ${back} times`);
  assert.ok(Math.min(...seen) > 0.2 && Math.max(...seen) < 0.52, `it stayed in measure 2: ${Math.min(...seen)} to ${Math.max(...seen)}`);
  await page.click("#loop");
  assert.equal(await page.locator("rect.looped").count(), 0);
});

test("nothing went wrong on the way", () => assert.deepEqual(problems, []));
