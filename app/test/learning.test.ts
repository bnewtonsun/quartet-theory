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
const example = join(root, "app/test/aura-lee.barbershop"), library = join(home, "Barbershop/Learning tracks"), made = join(home, "made");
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
/** Has the song sung by plain tones, behind a pitch pipe. Says at which second each word of the lead is in the middle. */
const SING = `
import sys, json, pathlib
from fractions import Fraction as F
sys.path.insert(0, sys.argv[1])
import test_follow, build_song
from align import semitone
from song import clock
out = pathlib.Path(sys.argv[3])
assert not build_song.build(sys.argv[2], out / "song.json")[0]
song = json.loads((out / "song.json").read_text())
seconds = clock(song["tempo"])
notes = [dict(voice=p["voice"], midi=semitone(n["pitch"]) + 12, start=float(seconds(F(n["at"]))), length=float(seconds(F(n["at"]) + F(n["duration"])) - seconds(F(n["at"]))), id=n["noteIds"][0]) for p in song["parts"] for n in p["notes"]]
test_follow.record(out / "Aura Lee - Full-Mix.wav", notes, before=4.5, pipe=True)
print(json.dumps([[n["start"] + n["length"] / 2 + 4.5, n["id"]] for n in notes if n["voice"] == "L"]))`;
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
  assert.ok(await page.locator("#mix-T").isDisabled());
  assert.match(await page.locator("#own-mix-hint").innerText(), /sliders are gray because/);
  await page.click("#track-chords button");
  await page.waitForSelector("#adjust input");
  await page.click("#tab-tracks");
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
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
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

test("the chord and the words light up while a track plays, in the music and on the original page", async () => {
  const sung = JSON.parse(execFileSync(python, ["-c", SING, join(root, "vocals"), example, made]).toString()) as [number, string][];
  await page.click(".cell[aria-label='Bari left']");
  await page.waitForSelector("#track-lost"); // plain tones are not the song
  mkdirSync(join(library, "Aura Lee"), { recursive: true });
  copyFileSync(join(made, "Aura Lee - Full-Mix.wav"), join(library, "Aura Lee/Aura Lee - Full-Mix.wav"));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForFunction(() => document.querySelectorAll("#track-set option").length === 3);
  await page.selectOption("#track-set", { index: await page.locator("#track-set option").evaluateAll((all) => all.findIndex((o) => /^Aura Lee \(1\)/.test(o.textContent!))) });
  const heardIn = page.waitForResponse((r) => r.url().endsWith("/timing"));
  await page.click(".whole");
  await page.waitForSelector("[aria-label='Pause the track']");
  await heardIn;
  await page.click("#track-play");
  await page.waitForSelector("[aria-label='Play the track']");
  assert.ok(await page.locator("#track-lost").isHidden());
  await page.click("text=Original page");
  await page.waitForSelector(".leaf canvas");
  const places = new Set<string>();
  for (const [at, id] of sung) {
    await slide("#track-position", at);
    const lit = await page.evaluate((note) => ({ on: document.getElementById(note)!.classList.contains("on"), words: [...document.querySelectorAll(".sheet .sung")].map((el) => el.closest("g.note")!.id), has: Boolean(document.getElementById(note)!.querySelector("g.verse")), band: document.querySelector(".moment")?.getAttribute("style") }), id);
    assert.ok(lit.on, `${id} is lit`);
    if (lit.has) assert.ok(lit.words.includes(id), `the word of ${id} is lit`);
    places.add(lit.band!);
  }
  assert.ok(!places.has(undefined!) && places.size > sung.length * 0.9, "the mark on the page moves along");
  await slide("#track-position", 1);
  assert.equal(await page.locator(".sheet .band").count(), 1, "it waits at the first chord while the pitch pipe sounds");
  await slide("#track-position", sung[9][0]);
  await keep("follows");
  await page.click("text=Original page");
});

test("tracks in another key than the music are named, and those of the same key come first", async () => {
  await page.click("#bar-control");
  await page.click("[aria-label='Up a half step']");
  await page.waitForSelector("#track-key >> text=these tracks are in the original key, B♭ major. The music is in B major now.");
  const moved = join(library, "Aura Lee (B major)");
  mkdirSync(moved);
  for (const f of readdirSync(join(made, "tracks"))) copyFileSync(join(made, "tracks", f), join(moved, f.replace("Aura Lee", "Aura Lee (B major)")));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForFunction(() => document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent?.startsWith("Aura Lee (B major)"));
  assert.equal(await page.locator("#track-key").count(), 0);
  assert.equal(await page.locator(".grid .cell").count(), 16);
  await page.click("#original-key");
  await page.waitForFunction(() => !document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent?.includes("major"));
  assert.equal(await page.locator("#track-key").count(), 0);
});

test("the chosen folder is remembered for each key of a song", async () => {
  const shown = (): Promise<string | null | undefined> => page.evaluate(() => document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent);
  const usual = await shown(), kept = page.waitForResponse((r) => r.url().includes("/choose?") && r.ok());
  await page.selectOption("#track-set", { label: (await page.locator("#track-set option").allTextContents()).find((o) => o.startsWith("Aura Lee (B major)"))! });
  await kept;
  const chosen = await shown();
  assert.notEqual(chosen, usual);
  await page.waitForSelector("#track-key");
  await page.reload();
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-tracks");
  await page.waitForSelector("#track-set");
  assert.equal(await shown(), chosen, "after the app was closed");
  renameSync(join(library, "Aura Lee (B major)"), join(home, "away"));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForFunction((was) => document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent !== was, chosen);
  renameSync(join(home, "away"), join(library, "Aura Lee (B major)"));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  await page.waitForFunction((was) => document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent === was, chosen);
});

test("the simple view lists only the tracks of the chosen part", async () => {
  const names = (): Promise<string[]> => page.locator(".own-tracks strong").allTextContents();
  await page.click("#menu-button");
  await page.click("#view-entry");
  await page.selectOption("#i-sing", "R");
  await page.click("#tab-tracks");
  await page.waitForSelector(".own-tracks");
  assert.deepEqual(await names(), ["Only me", "Me louder", "Me on the left", "All but me"]);
  assert.ok(await page.locator(".own-tracks button").evaluateAll((all) => all.every((b) => /Bari/.test((b as HTMLElement).title))));
  for (const gone of [".grid", ".own-mix", ".lean", "#track-chords"]) assert.equal(await page.locator(`${gone}:visible`).count(), 0, gone);
  for (const there of ["#track-add", "#track-elsewhere"]) assert.ok(await page.isVisible(there), `${there} stays when there are tracks`);
  await page.click(".own-tracks >> text=All but me");
  await page.waitForSelector("[aria-label='Pause the track']");
  assert.deepEqual((await heard()).flat().includes("Baritone"), false);
  await keep("simple");
  await page.click("#track-play");
  await page.click("#view-mode");
  await page.click("#tab-tracks");
  await page.waitForSelector(".grid");
  assert.ok(await page.isVisible(".own-mix"));
});

test("sound files that are dropped on the window become tracks of the open song", async () => {
  await page.click("#tab-chord");
  await page.evaluate(() => {
    const data = new DataTransfer(), bytes = new Uint8Array(4000);
    bytes.set([0x49, 0x44, 0x33, 4]);
    data.items.add(new File([bytes], "Rehearsal take.mp3", { type: "audio/mpeg" }));
    document.querySelector(".viewer")!.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await page.waitForSelector("text=Rehearsal take");
  assert.equal(await page.locator("#tab-tracks").getAttribute("aria-selected"), "true");
  assert.equal(await page.locator("h1").innerText(), "Aura Lee", "the song stays open");
});

test("all six tabs fit in the narrowest panel", async () => {
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  await page.check(".ask .choice input");
  await page.click(".ask >> text=Done");
  const spill = (): Promise<boolean> => page.evaluate(() => { const bar = document.querySelector(".tabs")!; return bar.scrollWidth > bar.clientWidth || [...bar.querySelectorAll("button")].some((b) => b.scrollWidth > b.clientWidth); });
  assert.equal(await page.locator(".tabs button").count(), 6);
  assert.equal(await spill(), false, "in the usual width");
  await keep("usual");
  await page.focus(".border");
  await page.keyboard.press("Home");
  assert.equal(await spill(), false, "in the narrowest");
  assert.deepEqual(await page.locator(".tabs button > span:not(.tab-icon):visible").allInnerTexts(), [await page.locator(".tabs [aria-selected=true] > span:not(.tab-icon)").innerText()], "only the open tab has its word");
  assert.equal(await page.locator(".body").evaluate((el) => el.scrollWidth > el.clientWidth), false);
  await keep("narrow");
  await page.keyboard.press("End");
  await keep("wide");
  assert.deepEqual(problems, []);
});
