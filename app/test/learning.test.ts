/** The "Learning tracks" tab with the real service and tracks made of plain tones. Listens to what comes out on each side. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";

const root = new URL("../..", import.meta.url).pathname, home = mkdtempSync(join(tmpdir(), "learning-")), python = process.env.PYTHON ?? "python3", address = "http://localhost:8773";
const example = join(root, "app/public/examples/aura-lee.barbershop"), library = join(home, "Barbershop/Learning tracks"), made = join(home, "made");
const song = createHash("sha256").update(unzipSync(readFileSync(example))["score.musicxml"]).digest("hex");
/** What each singer sings all the time, in Hz. */
const TONES = { Tenor: 900, Lead: 600, Baritone: 400, Bass: 200 };
const MAKE = `
import sys, json, pathlib
sys.path.insert(0, sys.argv[1])
from learning_tracks import ffmpeg, make_tracks
out, tones, song = pathlib.Path(sys.argv[2]), json.loads(sys.argv[3]), sys.argv[4]
out.mkdir()
files = {p: out / f"{p}.wav" for p in tones}
for p, hz in tones.items(): ffmpeg("-f", "lavfi", "-i", f"sine={hz}:duration=20", files[p])
make_tracks("Aura Lee", files, out / "tracks", need_voices=False, song=song)`;
let server: ChildProcess, browser: Browser, page: Page;
const problems: string[] = [];

before(async () => {
  execFileSync(python, ["-c", MAKE, join(root, "vocals"), made, JSON.stringify(TONES), song]);
  server = spawn(python, [join(root, "app/serve.py"), "--pages", join(root, "app/dist"), "--port", "8773"], { env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, "local") }, stdio: "ignore" });
  for (let i = 0; i < 100 && !await fetch(`${address}/api/vocals`).then((a) => a.ok, () => false); i++) await new Promise((r) => setTimeout(r, 100));
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.KEEP ? 2 : 1 });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.addInitScript(() => {
    const w = window as any, connect = AudioNode.prototype.connect as any;
    w.meters = [];
    AudioNode.prototype.connect = function (this: AudioNode, to: any, ...more: any[]) {
      if (to === this.context.destination) {
        const split = new ChannelSplitterNode(this.context, { numberOfOutputs: 2 });
        connect.call(this, split);
        // The score and the tracks each have a sound output of their own.
        [0, 1].forEach((side) => { const m = new AnalyserNode(this.context, { fftSize: 8192, smoothingTimeConstant: 0 }); connect.call(split, m, side); (w.meters[side] ??= []).push(m); });
      }
      return connect.call(this, to, ...more);
    } as any;
  });
  await page.goto(address);
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
});
after(async () => { await browser?.close(); server?.kill(); rmSync(home, { recursive: true, force: true }); });

/** Which singers are heard on the left and on the right, once that has settled. */
async function heard(): Promise<string[][]> {
  await page.waitForTimeout(500);
  return page.evaluate((tones) => ((window as any).meters as AnalyserNode[][]).map((side) => {
    const level = (m: AnalyserNode, hz: number): number => {
      const bins = new Float32Array(m.frequencyBinCount), at = Math.round((hz * m.fftSize) / m.context.sampleRate);
      m.getFloatFrequencyData(bins);
      return Math.max(...bins.slice(at - 2, at + 3));
    };
    return Object.entries(tones).filter(([, hz]) => side.some((m) => level(m, hz) > -55)).map(([name]) => name);
  }), TONES);
}
const slide = (id: string, to: number): Promise<void> => page.locator(id).evaluate((el, v) => { (el as HTMLInputElement).value = String(v); el.dispatchEvent(new Event("input")); }, to);
const keep = async (name: string): Promise<void> => { if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, `${name}.png`) }); };

test("a song without tracks says so, and tracks can be added", async () => {
  await page.click("#tab-tracks");
  await page.waitForSelector("text=There are no learning tracks of this song yet");
  await page.setInputFiles("#track-files", join(made, "tracks/Aura Lee - Tenor-Solo.mp3"));
  await page.waitForSelector(".cell[aria-label='Tenor solo']");
  assert.deepEqual(readdirSync(join(library, "Aura Lee")), ["Aura Lee - Tenor-Solo.mp3"]);
  assert.ok(await page.locator("#own-mix").isDisabled(), "one voice is no mix");
});

test("tracks that come into the folder are found, whatever they are called", async () => {
  mkdirSync(join(library, "Somewhere else"));
  rmSync(join(library, "Aura Lee"), { recursive: true });
  for (const f of readdirSync(join(made, "tracks"))) copyFileSync(join(made, "tracks", f), join(library, "Somewhere else", f.replace("Aura Lee", "AL")));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForFunction(() => document.querySelectorAll(".grid .cell").length === 16);
  assert.equal(await page.locator(".whole").innerText(), "Full mix");
});

test("a track plays, keeps its place when another is chosen, and the balance picks a side", async () => {
  await page.click(".cell[aria-label='Bari left']");
  await page.waitForSelector("[aria-label='Pause the track']");
  assert.deepEqual(await heard(), [["Baritone"], ["Tenor", "Lead", "Bass"]]);
  assert.equal(await page.locator(".ends").innerText().then((t) => t.replace(/\s+/g, " ")), "Left: Bari Center Right: others");
  await keep("tab");
  await slide("#track-balance", -100);
  assert.deepEqual(await heard(), [["Baritone"], []]);
  await slide("#track-balance", 100);
  assert.deepEqual(await heard(), [[], ["Tenor", "Lead", "Bass"]]);
  await page.click("text=Center");
  await slide("#track-position", 5);
  await page.click(".cell[aria-label='Lead missing']");
  await page.waitForSelector("[aria-label='Pause the track']");
  assert.ok(Number(await page.inputValue("#track-position")) >= 5, "it goes on from the same place");
  assert.ok(!(await heard()).flat().includes("Lead"));
  await page.click(".transport .play");
  await page.waitForSelector("[aria-label='Play the track']");
  await page.click(".cell[aria-label='Lead missing']");
  await page.waitForSelector(".transport [aria-label='Play']");
  await slide("#track-position", 17);
  await page.waitForSelector("[aria-label='Play the track']", { timeout: 15000 });
  assert.equal(await page.inputValue("#track-position"), "0", "it stops at the end");
});

test("the four sliders mix the voices", async () => {
  await page.click("#own-mix");
  await page.waitForSelector("text=Pause my mix");
  assert.deepEqual((await heard()).flat().sort(), ["Baritone", "Baritone", "Bass", "Lead", "Lead", "Tenor"]);
  assert.deepEqual(await page.locator(".strip label").allInnerTexts(), ["Bass", "Bari", "Lead", "Tenor"], "from the left ear to the right");
  await slide("#mix-L", 0);
  await slide("#mix-B", 0);
  await slide("#mix-R", 0);
  assert.deepEqual(await heard(), [[], ["Tenor"]]);
  await keep("mix");
  await page.click("text=Back to the full mix");
  assert.equal(await page.inputValue("#mix-L"), "100");
  assert.ok((await heard()).flat().includes("Lead"));
  await page.focus("#mix-L");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.inputValue("#mix-L"), "99", "down is softer");
  await page.locator("#mix-L").evaluate((el) => { const r = el.getBoundingClientRect(); if (r.height < 100 || r.width > 60) throw new Error("The slider is not vertical."); });
  await page.click("text=Pause my mix");
});

test("the app asks about tracks with a title that is only alike", async () => {
  copyFileSync(join(made, "tracks/Aura Lee - Full-Mix.mp3"), join(library, "x.mp3"));
  execFileSync(python, ["-c", `import sys; sys.path.insert(0, sys.argv[1]); from learning_tracks import ffmpeg; ffmpeg("-i", sys.argv[2], "-map_metadata", -1, sys.argv[3])`, join(root, "vocals"), join(library, "x.mp3"), join(library, "Aura Lea - Full mix.mp3")]);
  rmSync(join(library, "x.mp3"));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForSelector("text=Are these for this song?");
  await keep("question");
  await page.click("text=Yes, they are");
  await page.waitForSelector("#track-set");
  assert.equal(await page.locator("#track-set option").count(), 2);
  assert.equal(await page.locator("text=Are these for this song?").count(), 0);
});

test("the folder can be changed, and nothing is moved", async () => {
  mkdirSync(join(home, "Music/Chorus"), { recursive: true });
  await page.click("text=Settings");
  await page.click("#track-folders >> text=Change");
  await page.click(".browse .row >> text=Music");
  await page.click(".folders >> text=Chorus");
  await page.waitForFunction((want) => (document.getElementById("folder-path") as HTMLInputElement).value === want, join(home, "Music/Chorus"));
  await keep("browse");
  await page.click("text=Use this folder");
  await page.waitForFunction((want) => document.getElementById("track-folder")?.textContent === want, join(home, "Music/Chorus"));
  assert.ok((await page.locator("#track-folders").innerText()).includes(library), "the old folder is still looked in");
  await keep("settings");
  await page.click(".ask >> text=Done");
  assert.equal(await page.locator("#track-set option").count(), 2);
  assert.ok(existsSync(join(library, "Somewhere else")) && !readdirSync(join(home, "Music/Chorus")).length);
  renameSync(join(library, "Somewhere else"), join(home, "Music/Chorus/Moved"));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForFunction(() => [...document.querySelectorAll("#track-set option")].some((o) => /Moved/.test(o.textContent!)));
});

test("all five tabs fit in the narrowest panel", async () => {
  await page.click("text=Settings");
  await page.check(".ask .choice input");
  await page.click(".ask >> text=Done");
  await page.focus(".border");
  await page.keyboard.press("Home");
  assert.equal(await page.locator(".tabs button").count(), 5);
  const spilled = await page.evaluate(() => { const bar = document.querySelector(".tabs")!; return bar.scrollWidth > bar.clientWidth || [...bar.querySelectorAll("button")].some((b) => b.scrollWidth > b.clientWidth); });
  assert.equal(spilled, false);
  assert.equal(await page.locator(".body").evaluate((el) => el.scrollWidth > el.clientWidth), false);
  await keep("narrow");
  await page.keyboard.press("End");
  await keep("wide");
  assert.deepEqual(problems, []);
});
