/** What the menu offers for help, and the list of versions it shows. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";
import versions from "../changes.json" with { type: "json" };

let server: PreviewServer, browser: Browser, page: Page;
const problems: string[] = [];
before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4198 }, logLevel: "error" });
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.route("**/api/app", (r) => r.fulfill({ json: { build: "9.9 (2026-12-24, 1a2b3c4d)", singing: false } }));
  await page.goto(server.resolvedUrls!.local[0]);
});
after(async () => { await browser?.close(); await server?.close(); });
const shot = async (name: string): Promise<void> => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

test("versions go down one by one, and only the newest may lack a date", () => {
  const order = versions.map((v) => v.version.split(".").map(Number)).map(([major, minor]) => major * 1000 + minor);
  assert.deepEqual(order, [...new Set(order)].sort((a, b) => b - a));
  const dates = versions.map((v) => v.date);
  for (const date of dates.slice(1)) assert.match(date ?? "", /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(dates.slice(1), dates.slice(1).sort().reverse());
  for (const v of versions) assert.ok(v.title && v.changes.length && v.changes.every((c) => c.endsWith(".")), v.version);
});

test("the start screen names the version and leads to what is new", async () => {
  assert.match(await page.locator(".intro").innerText(), new RegExp(`Version ${versions[0].version.replace(".", "\\.")}, `));
  await shot("start");
  await page.click(".intro >> text=What's new");
  assert.equal(await page.locator("dialog .version").count(), versions.length);
  assert.match(await page.locator("dialog .version").first().innerText(), /the version you are using/);
  await shot("whats-new");
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "detached", timeout: 5000 });
});

test("Help is there before and after a song is opened, and About says which copy this is", async () => {
  assert.equal(await page.locator(".welcome >> text=Find free barbershop music").getAttribute("href"), "https://www.barbershop.org/music/free-music-and-tags/free-sheet-music");
  await page.setInputFiles("input[type=file]", new URL("./aura-lee.barbershop", import.meta.url).pathname);
  await page.waitForSelector("g.note .degree");
  await page.click("#menu-button");
  await shot("menu");
  await page.click("#menu >> text=About");
  assert.match(await page.locator("dialog").innerText(), /Build: 9\.9 \(2026-12-24, 1a2b3c4d\)[^]*Synthesizer V[^]*everything else works without it[^]*On this PC: The app has not found/);
  const source = "https://github.com/bnewtonsun/quartet-theory", form = await page.locator("dialog >> text=Report a problem").getAttribute("href");
  assert.match(form!, /^https:\/\/(forms\.gle|docs\.google\.com\/forms)\/./);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.click("dialog >> text=Copy the address");
  await page.waitForSelector("dialog >> text=Copied.");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "QuartetTheoryApp@gmail.com");
  assert.deepEqual(await page.locator("dialog a[target=_blank]").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), [form, `${source}/issues`, "https://store.dreamtonics.com/product/synthesizer-v-studio-2-pro/", source]);
  const words = await page.locator("dialog").innerText();
  for (const part of ["Ben Newton", "On your PC", "In a data center of Anthropic", "Christian Liebhardt", "Python Software Foundation", "JUCE", "Respect copyright", "Leave the art to people"]) assert.ok(words.includes(part), part);
  assert.doesNotMatch(words, /\[|\*\*/, "nothing is left to fill in");
  await shot("about");
  await page.click("dialog >> text=All licenses and credits");
  const text = await page.locator("dialog .licenses").innerText();
  for (const part of ["GNU AFFERO GENERAL PUBLIC LICENSE", "GNU LESSER GENERAL PUBLIC LICENSE", "verovio 6", "pdfjs-dist 6", "@anthropic-ai/sdk 1", "FluidR3", "Kevin Atkinson", "Carnegie Mellon", "SIL OPEN FONT LICENSE", "homr model weights", "https://github.com/bnewtonsun/quartet-theory"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /see below|: undefined/);
  await shot("licenses");
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog .licenses", { state: "detached" });
  await page.click("dialog >> text=Close");
  assert.deepEqual(problems, []);
});

test("the user guide shows one topic at a time, searches all of them, and opens where it was left", async () => {
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  const { GUIDE, GROUPS } = await import("../../viewer/src/guide.ts");
  assert.deepEqual(GROUPS.flatMap((g) => g.topics).sort(), GUIDE.map((t) => t.id).sort(), "every topic is in one group");
  const guide = page.locator("dialog.guide"), entries = guide.locator(".entry:visible"), body = guide.locator(".help-body"), titles = guide.locator(".topic:visible > h3"), search = guide.locator("#guide-search");
  const count = (id: string): number => GUIDE.find((t) => t.id === id)!.entries.length;
  assert.equal(await guide.locator(".guide-overview li").count(), GUIDE.length);
  assert.equal(await entries.count(), 0, "the overview comes first");
  await shot("guide");

  await guide.locator(".guide-overview >> text=Playing a song").click();
  assert.deepEqual(await titles.allInnerTexts(), ["Playing a song"]);
  assert.equal(await entries.count(), count("play"));
  assert.equal(await guide.locator("nav [aria-current]").innerText(), "Playing a song");
  assert.doesNotMatch(await guide.innerText(), /\*\*|undefined/);
  await shot("guide-topic");
  // The title of another entry in the text leads to it.
  await entries.first().getByRole("button", { name: "Practice a few measures over and over" }).click();
  const there = await guide.locator(".entry:visible", { has: page.locator("h4", { hasText: "Practice a few measures" }) }).boundingBox(), frame = await body.boundingBox();
  assert.ok(there!.y < frame!.y + frame!.height / 2 && there!.y > frame!.y - 5, "it is in view");
  await guide.locator(".guide-next:visible >> text=First pitch").click();
  assert.deepEqual(await titles.allInnerTexts(), ["First pitch"]);
  assert.equal(await body.evaluate((el) => el.scrollTop), 0, "a new topic begins at its top");

  await search.fill("pitch pipe");
  const found = await entries.count();
  assert.ok(found > 1 && await titles.count() > 1, "all topics are searched");
  for (const text of await entries.allInnerTexts()) assert.match(text, /pipe/i);
  await shot("guide-search");
  await search.fill("xylophone");
  assert.equal(await entries.count(), 0);
  assert.match(await guide.innerText(), /Nothing was found/);
  await search.fill("");
  assert.deepEqual(await titles.allInnerTexts(), ["First pitch"], "after a search, the topic is there again");
  await search.fill("transpose");
  await guide.locator("nav >> text=Playing a song").click();
  assert.equal(await search.inputValue(), "", "choosing a topic ends the search");
  await guide.locator("nav >> text=The song map").click();
  await body.evaluate((el) => { el.scrollTop = 200; });
  await page.waitForTimeout(100);
  const at = await body.evaluate((el) => el.scrollTop);
  assert.ok(at > 100);

  await guide.locator("text=Close").last().click();
  await guide.waitFor({ state: "detached" });
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  assert.deepEqual(await titles.allInnerTexts(), ["The song map"]);
  assert.ok(Math.abs(await body.evaluate((el) => el.scrollTop) - at) < 5);
  await guide.locator("text=All topics").last().click();
  assert.equal(await entries.count(), 0);
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "detached" });

  await page.reload();
  await page.click(".intro >> text=User guide");
  await guide.waitFor();
  assert.deepEqual(problems, []);
});

test("only the Store version offers to rate the app there", async () => {
  let asked = 0;
  await page.route("**/api/vocals/open/review", (r) => { asked++; return r.fulfill({ status: asked > 1 ? 500 : 204 }); });
  await page.reload();
  const rate = page.locator("dialog >> text=Rate and review in the Store"), about = async (): Promise<void> => { await page.click("#menu-button"); await page.click("#menu >> text=About"); await page.waitForSelector("dialog >> text=Report a problem"); };
  await about();
  assert.equal(await rate.count(), 0);
  await page.keyboard.press("Escape");
  await page.route("**/api/app", (r) => r.fulfill({ json: { build: "9.9", singing: false, store: true } }));
  await about();
  await rate.click();
  assert.doesNotMatch(await page.locator("dialog").innerText(), /could not be opened/);
  await rate.click();
  await page.waitForSelector("dialog >> text=The Store could not be opened");
  assert.equal(asked, 2);
  await page.keyboard.press("Escape");
});

test("every library that comes with the reader is in the credits", async () => {
  const { readFile } = await import("node:fs/promises"), read = (path: string): Promise<string> => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
  const credits = (await read("app/licenses/credits.txt")).toLowerCase().replace(/opencv/, "opencv-python-headless").replace("protocol buffers", "protobuf").replace("onnx runtime", "onnxruntime").replace("microsoft visual c++ runtime", "msvc-runtime");
  const names = [...(await read("reader/windows/requirements.lock")).matchAll(/^([\w.-]+)==/gm)].map((m) => m[1].toLowerCase());
  assert.ok(names.length > 30);
  assert.deepEqual(names.filter((n) => !credits.includes(n)), []);
});

test("every button and tab that the guide names in bold is in the app", async () => {
  const { GUIDE } = await import("../../viewer/src/guide.ts"), { readFile, readdir } = await import("node:fs/promises");
  const folder = new URL("../../viewer/src/", import.meta.url);
  const code = (await Promise.all((await readdir(folder)).filter((f) => f.endsWith(".ts") && !["guide.ts", "about.ts"].includes(f)).map((f) => readFile(new URL(f, folder), "utf8")))).join("\n");
  const plain = new Set(["Ctrl and S", "Ctrl, Shift and S", "The name above the staff", "The blue number beside a note", "An orange name with a question mark", "An orange ring", "Orange words", "A dashed blue ring", "Green behind a note", "About the music", "A folder", "A songbook", "Claude", "PDF files", "Pictures of a page", "Songs you saved", "MusicXML files", "−", "+", "Tenor, Lead, Baritone, Bass", "Space", "Left and right arrow", "Enter", "Escape", "Tab"]);
  const bold = GUIDE.flatMap((t) => t.entries).flatMap((e) => e.body).flatMap((b) => (typeof b === "string" ? [b] : Array.isArray(b) ? b : b.steps)).flatMap((s) => s.split("**").filter((_, i) => i % 2));
  assert.ok(bold.length > 80);
  // Bold sentences that begin a list describe something and are no labels.
  const missing = [...new Set(bold)].filter((b) => !plain.has(b) && !code.includes(b));
  assert.deepEqual(missing, []);
});

test("one menu holds everything, with saving only when a song is open", async () => {
  const simple = ["Simple view", "Learn one part, with fewer buttons"];
  const shown = async (): Promise<string[]> => (await page.locator("#menu").innerText()).split("\n").map((t) => t.trim()).filter(Boolean);
  await page.goto(server.resolvedUrls!.local[0]);
  await page.waitForSelector("#menu-button");
  await page.click("#menu-button");
  assert.deepEqual(await shown(), ["Open", ...simple, "Settings", "User guide", "What's new", "About"]);
  await page.keyboard.press("Escape");
  await page.setInputFiles("input[type=file]", new URL("./aura-lee.barbershop", import.meta.url).pathname);
  await page.waitForSelector("g.note .degree");
  assert.deepEqual(await page.locator(".top button:visible").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent)), ["Song details", "Song map", "Original page", "Menu"]);
  await page.click("#menu-button");
  assert.deepEqual(await shown(), ["Open", "Save", "Everything, with your corrections", "Export", "Song details", "Correct the title, arranger, key, tempo or style", ...simple, "Settings", "User guide", "What's new", "About"]);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#export-menu button:visible").count(), 4);
  await page.keyboard.press("Escape");
});

test("on a Mac, the help speaks of a Mac and its keys", async () => {
  const mac = await browser.newPage();
  await mac.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  await mac.goto(server.resolvedUrls!.local[0]);
  const read = async (what: string): Promise<string> => {
    await mac.click("#menu-button");
    await mac.click(`#menu >> text=${what}`);
    const words = await mac.locator("dialog").evaluate((d) => d.textContent!);
    await mac.locator("dialog form button").click();
    return words;
  };
  const guide = await read("User guide"), about = await read("About");
  assert.match(guide, /⌘/);
  assert.match(about, /On your Mac/);
  assert.match(about, /Electron/);
  for (const words of [guide, about]) assert.doesNotMatch(words, /\bPCs?\b|Ctrl|Windows|WebView2|right-click/);
  await mac.close();
});

test("a part of the app that arrives cut off is loaded again, and a white window never stays", async () => {
  const other = await browser.newPage();
  let cut = 2;
  await other.route("**/assets/index-*.js", (r) => cut-- > 0 ? r.abort("connectionreset") : r.continue());
  await other.goto(server.resolvedUrls!.local[0]);
  await other.waitForSelector(".intro", { timeout: 15000 });
  assert.equal(await other.evaluate(() => sessionStorage.length), 0, "the next fault gets all its tries");
  cut = Infinity;
  await other.goto(server.resolvedUrls!.local[0]);
  await other.waitForSelector("text=A part of the app did not load", { timeout: 25000 });
  await other.close();
});
