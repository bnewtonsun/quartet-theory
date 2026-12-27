/** The page inside the desktop version's window, with a stand-in for that window. desktop/test/ drives the real one on Windows. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const example = readFileSync(new URL("./aura-lee.barbershop", import.meta.url)).toString("base64");
const sample = new URL("../../contract/sample/", import.meta.url).pathname;
let server: PreviewServer, browser: Browser, page: Page;

before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "silent" });
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    const listeners: ((e: object) => void)[] = [], said: string[] = [];
    const webview = { postMessage: (m: { type: string }) => said.push(m.type), addEventListener: (_: string, f: (e: object) => void) => listeners.push(f) };
    Object.assign(window, { chrome: { webview }, said, send: (data: object, additionalObjects?: object[]) => { for (const f of listeners) f({ data, additionalObjects }); } });
  });
  await page.goto(server.resolvedUrls!.local[0]);
});
after(async () => { await browser?.close(); await server?.close(); });

const send = (message: object): Promise<void> => page.evaluate((m) => (window as unknown as { send(m: object): void }).send(m), message);
/** Whether leaving the page would ask about changes that are not saved. */
const asks = (): Promise<boolean> => page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; });
const save = async (what: string): Promise<void> => {
  await page.click("#menu-button");
  await page.click("#save-menu summary");
  const started = page.waitForEvent("download");
  await page.locator("#save-menu button", { hasText: what }).first().click();
  await started;
};

test("a song opened from a folder arrives in the page", async () => {
  assert.deepEqual(await page.evaluate(() => (window as unknown as { said: string[] }).said), ["ready"]);
  await page.evaluate((data) => {
    const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], "Aura Lee.barbershop");
    (window as unknown as { send(m: object, more: object[]): void }).send({ type: "open" }, [{ getFile: async () => file }]);
  }, example);
  await page.locator(".loaded").waitFor();
});

test("closing the window for saving keeps the song unsaved, and saving settles it", async () => {
  await page.setInputFiles("input[type=file]", [`${sample}score.musicxml`, `${sample}reading.json`]);
  await page.waitForSelector("g.note.doubtful#n3R");
  assert.equal(await asks(), false);
  await page.click("#tab-check");
  await page.click(".item");
  await page.locator(".card", { hasText: "The reader's other guess" }).getByText("Commit this alternative").click();
  await page.waitForSelector("g.note.corrected#n3R");
  assert.equal(await asks(), true);
  await save("Project");
  await send({ type: "saved", state: "cancelled" });
  assert.equal(await asks(), true);
  await save("Project");
  await send({ type: "saved", state: "failed" });
  await page.getByText("could not be saved there").waitFor();
  assert.equal(await asks(), true);
  await save("Project");
  await send({ type: "saved", state: "done" });
  await page.waitForFunction(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return !e.defaultPrevented; });
});
