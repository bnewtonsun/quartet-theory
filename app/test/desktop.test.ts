/** The page inside the desktop version's window, with a stand-in for that window. desktop/test/ drives the real one on Windows. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { strFromU8, unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const example = readFileSync(new URL("./aura-lee.barbershop", import.meta.url)).toString("base64");
const sample = new URL("../../contract/sample/", import.meta.url).pathname;
interface Stand { said: string[]; asked: string[]; answer: (string | null)[]; send(m: object, more?: object[]): void }
let server: PreviewServer, browser: Browser, page: Page;

before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "silent" });
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    const listeners: ((e: object) => void)[] = [], said: string[] = [];
    const webview = { postMessage: (m: { type: string }) => said.push(m.type), addEventListener: (_: string, f: (e: object) => void) => listeners.push(f) };
    Object.assign(window, { chrome: { webview }, said, asked: [], answer: [], send: (data: object, additionalObjects?: object[]) => { for (const f of listeners) f({ data, additionalObjects }); } });
    // The computer's windows for choosing files. `answer` says what the person does in the next one: a name, or null for closing it.
    const w = window as unknown as Stand, folder = async (): Promise<FileSystemDirectoryHandle> => navigator.storage.getDirectory();
    const next = (what: string): string => { w.asked.push(what); const name = w.answer.shift(); if (!name) throw new DOMException("Closed.", "AbortError"); return name; };
    Object.assign(window, {
      showOpenFilePicker: async () => [await (await folder()).getFileHandle(next("open"))],
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => (await folder()).getFileHandle(next(`save ${suggestedName}`), { create: true }),
    });
  });
  await page.goto(server.resolvedUrls!.local[0]);
});
after(async () => { await browser?.close(); await server?.close(); });

const send = (message: object): Promise<void> => page.evaluate((m) => (window as unknown as { send(m: object): void }).send(m), message);
/** Whether leaving the page would ask about changes that are not saved. */
const asks = (): Promise<boolean> => page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; });
const menu = async (entry: string): Promise<void> => { await page.click("#menu-button"); await page.click(entry); };
const exportAs = async (what: string): Promise<void> => {
  await page.click("#menu-button");
  await page.click("#export-menu summary");
  const started = page.waitForEvent("download");
  await page.locator("#export-menu button", { hasText: what }).click();
  await started;
};
const answer = (...names: (string | null)[]): Promise<void> => page.evaluate((n) => { (window as unknown as Stand).answer.push(...n); }, names);
/** Which windows for choosing files were shown since this was last asked. */
const asked = (): Promise<string[]> => page.evaluate(() => (window as unknown as Stand).asked.splice(0));
/** Puts a file into the folder that the stand-ins use, or reads one. */
const put = (name: string, data: string): Promise<void> => page.evaluate(async ([n, d]) => {
  const to = await (await (await navigator.storage.getDirectory()).getFileHandle(n, { create: true })).createWritable();
  await to.write(Uint8Array.from(atob(d), (c) => c.charCodeAt(0)));
  await to.close();
}, [name, data]);
const read = async (name: string): Promise<Record<string, Uint8Array>> => unzipSync(Uint8Array.from(await page.evaluate(async (n) => [...new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).arrayBuffer())], name)));
const moved = async (name: string): Promise<number | undefined> => JSON.parse(strFromU8((await read(name))["corrections.json"])).transpose;
const said = (words: string): Promise<unknown> => page.waitForFunction((w) => document.querySelector(".notice:not([hidden])")?.textContent?.includes(w), words);
/** Marks the music on the screen, so that `arrived` waits for the next song and not for this one. */
const expected = async (): Promise<void> => { await page.waitForSelector("g.note .degree"); await page.evaluate(() => document.querySelector(".sheet svg")!.setAttribute("data-before", "")); };
const arrived = async (): Promise<void> => { await page.waitForSelector(".sheet svg:not([data-before]) g.note .degree"); await pause(200); };
/** Changes the song, so that there is something to save. */
const up = async (): Promise<void> => { await page.click("#bar-control"); await page.click("[aria-label='Up a half step']"); await page.waitForFunction(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; }); };

test("a song opened from a folder arrives in the page", async () => {
  assert.deepEqual(await page.evaluate(() => (window as unknown as { said: string[] }).said), ["ready"]);
  await page.evaluate((data) => {
    const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], "Aura Lee.barbershop");
    (window as unknown as { send(m: object, more: object[]): void }).send({ type: "open" }, [{ getFile: async () => file }]);
  }, example);
  await page.locator(".loaded").waitFor();
});

test("Save writes to the file that was opened, and Save as goes on in the new one", async () => {
  await put("Aura Lee.barbershop", example);
  await answer("Aura Lee.barbershop");
  await expected();
  await menu("#menu >> text=Open");
  await page.waitForFunction(() => (window as unknown as Stand).asked.length === 1);
  assert.deepEqual(await asked(), ["open"]);
  await arrived();
  await up();
  await menu("#save");
  await said("Saved in Aura Lee.barbershop.");
  assert.deepEqual([await asked(), await asks(), await moved("Aura Lee.barbershop")], [[], false, 1]);

  await up();
  await answer(null);
  await menu("#save-as");
  await page.waitForFunction(() => (window as unknown as Stand).asked.length === 1);
  assert.deepEqual([await asked(), await asks()], [["save Aura Lee.barbershop"], true]);
  await answer("Higher.barbershop");
  await page.keyboard.press("Control+Shift+S");
  await said("Saved in Higher.barbershop.");
  assert.deepEqual([await asks(), await moved("Higher.barbershop"), await moved("Aura Lee.barbershop")], [false, 2, 1]);
  await asked();
  await up();
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return !e.defaultPrevented; });
  assert.deepEqual([await asked(), await moved("Higher.barbershop"), await moved("Aura Lee.barbershop")], [[], 3, 1]);
  await page.click("#menu-button");
  assert.match(await page.innerText("#save"), /in Higher\.barbershop/);
  await page.keyboard.press("Escape");

  // The file is gone, for example because the person renamed it.
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry("Higher.barbershop"));
  await up();
  await answer("Again.barbershop");
  await menu("#save");
  await said("Saved in Again.barbershop.");
  assert.deepEqual([await asked(), await moved("Again.barbershop")], [["save Higher.barbershop"], 4]);
});

test("a song opened from a folder is saved there, once the person allows it", async () => {
  await expected();
  await page.evaluate((data) => {
    const w = window as unknown as Stand & { allow: boolean; kept: Blob | null }, bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    Object.assign(w, { allow: false, kept: null });
    w.send({ type: "open" }, [{ name: "From a folder.barbershop", getFile: async () => new File([bytes], "From a folder.barbershop"), queryPermission: async () => "prompt", requestPermission: async () => (w.allow ? "granted" : "denied"),
      createWritable: async () => { let all: Blob; return { write: async (b: Blob) => { all = b; }, close: async () => { w.kept = all; }, abort: async () => {} }; } }]);
  }, example);
  await arrived();
  await up();
  await menu("#save");
  await said("may not change From a folder.barbershop");
  assert.equal(await asks(), true);
  await page.evaluate(() => { (window as unknown as { allow: boolean }).allow = true; });
  await menu("#save");
  await said("Saved in From a folder.barbershop.");
  assert.deepEqual([await asked(), await asks()], [[], false]);
  assert.ok(await page.evaluate(() => (window as unknown as { kept: Blob }).kept.size > 1000));
});

test("music without a song file asks for a name first, and exporting does not count as saving", async () => {
  await page.setInputFiles("input[type=file]", [`${sample}score.musicxml`, `${sample}reading.json`]);
  await page.waitForSelector("g.note.doubtful#n3R");
  assert.equal(await asks(), false);
  await page.click("#tab-check");
  await page.click(".item");
  await page.locator(".card", { hasText: "The reader's other guess" }).getByText("Commit this alternative").click();
  await page.waitForSelector("g.note.corrected#n3R");
  await exportAs("MusicXML");
  await send({ type: "saved", state: "cancelled" });
  await exportAs("MusicXML");
  await send({ type: "saved", state: "failed" });
  await said("could not be saved there");
  await exportAs("MusicXML");
  await send({ type: "saved", state: "done" });
  assert.equal(await asks(), true);
  await answer("New.barbershop");
  await menu("#save");
  await said("Saved in New.barbershop.");
  assert.equal((await asked()).length, 1);
  assert.equal(await asks(), false);
});
