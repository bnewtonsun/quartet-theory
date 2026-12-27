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
  const source = "https://github.com/bnewtonsun/quartet-theory";
  assert.deepEqual(await page.locator("dialog a[target=_blank]").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), [`${source}/issues`, "https://store.dreamtonics.com/product/synthesizer-v-studio-2-pro/", source]);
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

test("the user guide opens from the start screen and the menu, finds words, and opens where it was left", async () => {
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  const guide = page.locator("dialog.guide"), entries = guide.locator(".entry:visible");
  assert.doesNotMatch(await guide.innerText(), /\*\*|undefined/);
  const all = await entries.count();
  assert.ok(all > 40);
  await shot("guide");
  await guide.locator("nav >> text=First pitch").click();
  const at = await guide.locator(".help-body").evaluate((el) => el.scrollTop);
  assert.ok(at > 500);
  assert.equal(await guide.locator("nav [aria-current]").innerText(), "First pitch");

  await guide.locator("#guide-search").fill("pitch pipe");
  const found = await entries.count();
  assert.ok(found > 1 && found < all);
  for (const text of await entries.allInnerTexts()) assert.match(text, /pipe/i);
  await shot("guide-search");
  await guide.locator("#guide-search").fill("xylophone");
  assert.equal(await entries.count(), 0);
  assert.match(await guide.innerText(), /Nothing was found/);
  await guide.locator("#guide-search").fill("");
  assert.equal(await entries.count(), all);

  await guide.locator("text=Close").last().click();
  await guide.waitFor({ state: "detached" });
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  assert.ok(Math.abs(await guide.locator(".help-body").evaluate((el) => el.scrollTop) - at) < 5);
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
  const plain = new Set(["The name above the staff", "The blue number beside a note", "An orange name with a question mark", "An orange ring", "A dashed blue ring", "Green behind a note", "About the music", "A folder", "Claude", "PDF files", "Pictures of a page", "Songs you saved", "MusicXML files", "−", "+", "Tenor, Lead, Baritone, Bass", "Space", "Left and right arrow", "Enter", "Escape", "Tab"]);
  const bold = GUIDE.flatMap((t) => t.entries).flatMap((e) => e.body).flatMap((b) => (typeof b === "string" ? [b] : Array.isArray(b) ? b : b.steps)).flatMap((s) => s.split("**").filter((_, i) => i % 2));
  assert.ok(bold.length > 80);
  // Bold sentences that begin a list describe something and are no labels.
  const missing = [...new Set(bold)].filter((b) => !plain.has(b) && !code.includes(b));
  assert.deepEqual(missing, []);
});

test("one menu holds everything, with saving only when a song is open", async () => {
  const shown = async (): Promise<string[]> => (await page.locator("#menu").innerText()).split("\n").map((t) => t.trim()).filter(Boolean);
  await page.goto(server.resolvedUrls!.local[0]);
  await page.waitForSelector("#menu-button");
  await page.click("#menu-button");
  assert.deepEqual(await shown(), ["Open", "User guide", "What's new", "About"]);
  await page.keyboard.press("Escape");
  await page.setInputFiles("input[type=file]", new URL("./aura-lee.barbershop", import.meta.url).pathname);
  await page.waitForSelector("g.note .degree");
  assert.deepEqual(await page.locator(".top button:visible").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent)), ["Original page", "Menu"]);
  await page.click("#menu-button");
  assert.deepEqual(await shown(), ["Open", "Save", "User guide", "What's new", "About"]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#save-menu button:visible").count(), 5);
  await page.keyboard.press("Escape");
});
