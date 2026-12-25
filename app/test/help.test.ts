/** The Help menu, and the list of versions it shows. */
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
  await page.click("text=Try Aura Lee");
  await page.waitForSelector("g.note .degree");
  await page.click(".top >> text=Help");
  await shot("menu");
  await page.click("#help-menu >> text=About");
  assert.match(await page.locator("dialog").innerText(), /Build: 9\.9 \(2026-12-24, 1a2b3c4d\)[^]*Synthesizer V[^]*Everything else works/);
  assert.equal(await page.locator("dialog a[target=_blank]").getAttribute("href"), "https://github.com/bnewtonsun/quartet-theory");
  await shot("about");
  await page.click("dialog >> text=Licenses and credits");
  const text = await page.locator("dialog .licenses").innerText();
  for (const part of ["GNU AFFERO GENERAL PUBLIC LICENSE", "GNU LESSER GENERAL PUBLIC LICENSE", "verovio 6", "pdfjs-dist 6", "@anthropic-ai/sdk 1", "FluidR3", "Kevin Atkinson", "Carnegie Mellon", "SIL OPEN FONT LICENSE", "homr model weights", "https://github.com/bnewtonsun/quartet-theory"]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /see below|: undefined/);
  await shot("licenses");
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog .licenses", { state: "detached" });
  await page.click("dialog >> text=Close");
  assert.deepEqual(problems, []);
});
