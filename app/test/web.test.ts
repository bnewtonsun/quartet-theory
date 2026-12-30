/** Tracks from a chorus's website and from the Downloads folder, with the real service and a pretend website. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";

const root = new URL("../..", import.meta.url).pathname, home = mkdtempSync(join(tmpdir(), "web-")), python = process.env.PYTHON ?? "python3", address = "http://localhost:8779";
const library = join(home, "Barbershop/Learning tracks/Aura Lee");
const SERVE = `
import sys, runpy, pathlib
root, home = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
sys.path.insert(0, str(root / "vocals"))
import harmonysite
from learning_tracks import ffmpeg
from test_harmonysite import Pretend, Safe, row
ffmpeg("-f", "lavfi", "-i", "sine=440:duration=2", home / "tone.mp3")
tone = (home / "tone.mp3").read_bytes()
names = [("Full Mix", "full mix"), ("Tenor", "single part only"), ("Tenor Left", "stereo"), ("Lead Left", "stereo")]
rows = [row(i, "Aura Lee", *n, sound=tone) for i, n in enumerate(names)] + [row(9, "Aura Lee", "Dance", Filename={}, Video="abcdefghijk"), row(10, "Home Song", "Bass", sound=tone), row(11, "Aura Lee Medley", "Bass", sound=tone), row(12, "You're Home", "Lead", sound=tone)]
sites = dict(on=Pretend(rows=rows), off=Pretend(api=None))
class Which:
    def open(self, request, timeout): return sites["off" if "closed" in request.full_url else "on"].open(request, timeout)
harmonysite.open_with = lambda context: Which()
safe = Safe()
harmonysite.Keeper = lambda: safe
sys.argv = ["serve.py", "--pages", str(root / "app/dist"), "--port", "8779"]
del sys.modules["service"]  # the reader's has the same name
runpy.run_path(str(root / "app/serve.py"), run_name="__main__")`;
let server: ChildProcess, browser: Browser, page: Page;
const problems: string[] = [];

before(async () => {
  for (const folder of ["Downloads", "OneDrive/Choir"]) mkdirSync(join(home, folder), { recursive: true });
  server = spawn(python, ["-c", SERVE, root, home], { env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, "local") }, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 100 && !await fetch(`${address}/api/vocals`).then((a) => a.ok, () => false); i++) await new Promise((r) => setTimeout(r, 100));
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: process.env.KEEP ? 2 : 1 });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.context().route((url) => url.hostname !== "localhost", (r) => r.fulfill({ body: "elsewhere" }));
  await page.goto(address);
  await page.setInputFiles("input[type=file]", join(root, "app/test/aura-lee.barbershop"));
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-tracks");
});
after(async () => { await browser?.close(); server?.kill(); rmSync(home, { recursive: true, force: true }); });
const keep = async (name: string): Promise<void> => { if (process.env.KEEP) { await page.locator("#web-tracks").scrollIntoViewIfNeeded(); await page.screenshot({ path: join(process.env.KEEP, `${name}.png`) }); } };
const back = (): Promise<void> => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });

test("a member signs in and sees the tracks of the open song", async () => {
  await page.click("#web-tracks > summary");
  await page.fill("#web-address", "nonsense");
  await page.click("#web-tracks >> text=Continue");
  await page.waitForSelector("#web-said >> text=such as www.ourchorus.org");
  assert.equal(await page.inputValue("#web-address"), "nonsense", "what was typed stays");
  await page.fill("#web-address", "www.example.org");
  await page.click("#web-tracks >> text=Continue");
  await page.waitForSelector("text=Sign in to The Examples");
  await keep("sign-in");
  await page.fill("#web-user", "sam");
  await page.fill("#web-password", "wrong");
  await page.press("#web-password", "Enter");
  await page.waitForSelector("#web-said >> text=did not accept this user name and password");
  await page.fill("#web-password", "s3cret pässword");
  await page.click("#web-tracks >> role=button[name='Sign in']");
  await page.waitForSelector("text=Add all 4 tracks");
  assert.equal(await page.locator("#web-password").count(), 0);
  await keep("list");
});

test("tracks come with a click", async () => {
  await page.click("[aria-label='Add Lead Left']");
  await page.waitForSelector(".cell[aria-label='Lead left']");
  await page.click("text=Add all 3 tracks");
  await page.waitForFunction(() => document.querySelectorAll(".web-song small").length === 4);
  assert.deepEqual(readdirSync(library).sort(), ["Aura Lee - Full Mix.mp3", "Aura Lee - Lead Left.mp3", "Aura Lee - Tenor Left.mp3", "Aura Lee - Tenor Solo.mp3"]);
  assert.equal(await page.locator(".whole").innerText(), "Full mix");
  assert.equal(await page.locator(".web-song a").getAttribute("href"), "https://www.youtube.com/watch?v=abcdefghijk");
  await page.selectOption("select#web-song", "Home Song");
  await page.waitForSelector("[aria-label='Add Bass']");
  await keep("added");
});

/** What the list of songs shows, with its headings. */
const shown = (): Promise<string[]> => page.locator("select#web-song").evaluate((el) => [...el.children].flatMap((c) => c.tagName === "HR" ? ["---"] : c.tagName === "OPTGROUP" ? [`# ${(c as HTMLOptGroupElement).label}`, ...[...c.children].map((o) => o.textContent!)] : [c.textContent!]));

test("close titles come first in the list, and again in their place from A to Z", async () => {
  assert.deepEqual(await shown(), ["Choose a song", "# Close matches", "Aura Lee Medley (1)", "---", "# All songs from A to Z", "Aura Lee Medley (1)", "Home Song (1)", "You're Home (1)"]);
  await page.selectOption("select#web-song", { index: 1 });
  await page.waitForSelector("[aria-label='Add Bass']");
  await page.selectOption("select#web-song", { index: 2 });
  await page.waitForSelector("[aria-label='Add Bass']");
  await page.route("**/library/site/tracks?**", async (r) => { const url = new URL(r.request().url()); url.searchParams.set("title", "Sweet Aura Lee"); await r.continue({ url: url.href }); });
  await page.click("#web-tracks >> text=Look again");
  await page.waitForSelector("text=Close matches are at the top of the list.");
  assert.deepEqual((await shown()).slice(0, 5), ["Choose a song", "# Close matches", "Aura Lee (5)", "Aura Lee Medley (1)", "---"]);
  await keep("suggested");
  await page.unroute("**/library/site/tracks?**");
  await page.click("#web-tracks >> text=Look again");
  await page.waitForSelector("text=Close matches are at the top of the list.", { state: "detached" });
});

test("a part of a title makes the list shorter", async () => {
  await page.fill("#web-find", "home");
  assert.deepEqual(await shown(), ["Choose a song", "Home Song (1)", "You're Home (1)"], "without headings when nothing in it is close");
  await page.fill("#web-find", "home youre");
  await page.waitForSelector("[aria-label='Add Lead']"); // the only one is chosen
  await page.fill("#web-find", "medl");
  assert.deepEqual((await shown()).length, 6);
  await page.waitForSelector("[aria-label='Add Bass']");
  await page.fill("#web-find", "zzz");
  await page.waitForSelector("text=No title has “zzz” in it.");
  assert.equal(await page.locator("[aria-label='Add Bass']").count(), 0);
  await page.fill("#web-find", "");
  assert.equal((await shown()).length, 8);
});

test("a site without the interface is opened in the browser, and what is downloaded there is offered", async () => {
  await page.click("#web-other");
  await page.fill("#web-address", "www.closed.example.org");
  await page.click("#web-tracks >> text=Continue");
  await page.waitForSelector("text=doesn't let the app read its tracks");
  const [other] = await Promise.all([page.context().waitForEvent("page"), page.click("#web-tracks >> a >> text=Open the website")]);
  assert.equal(new URL(other.url()).hostname, "www.closed.example.org");
  await other.close();
  await page.waitForSelector("text=The app watches your Downloads folder");
  await keep("closed");
  writeFileSync(join(home, "Downloads/Bass-Left.mp3"), "bass");
  await back();
  await page.click("#web-take");
  await page.waitForSelector(".cell[aria-label='Bass left']");
  assert.deepEqual(readdirSync(join(home, "Downloads")), ["Bass-Left.mp3"], "it is copied, not moved");
  await page.waitForSelector("text=The app watches your Downloads folder");
});

test("a cloud folder is two clicks away", async () => {
  await page.click("#track-elsewhere");
  await page.click("#clouds >> text=OneDrive");
  await page.click(".folders >> text=Choir");
  await page.waitForFunction((want) => (document.getElementById("folder-path") as HTMLInputElement).value === want, join(home, "OneDrive/Choir"));
  await keep("cloud");
  await page.click("text=Use this folder");
  await page.click("text=Not the right tracks?");
  await page.locator(".track-foot", { hasText: join(home, "OneDrive/Choir") }).waitFor();
});

test("signing out forgets the login, and the panel stays within the narrowest width", async () => {
  await page.click("#web-other");
  await page.fill("#web-address", "www.example.org");
  await page.click("#web-tracks >> text=Continue");
  await page.waitForSelector("text=Sign in to The Examples");
  await page.fill("#web-user", "sam");
  await page.fill("#web-password", "s3cret pässword");
  await page.press("#web-password", "Enter");
  await page.waitForSelector("#web-out");
  await page.focus(".border");
  await page.keyboard.press("Home");
  assert.equal(await page.locator(".body").evaluate((el) => el.scrollWidth > el.clientWidth), false);
  await keep("narrow");
  await page.click("#web-out");
  await page.waitForSelector("#web-password");
  const kept = readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && readFileSync(join(f.parentPath, f.name)).includes("s3cret")).map((f) => f.name);
  assert.deepEqual(kept, []);
  assert.deepEqual(problems, []);
});
