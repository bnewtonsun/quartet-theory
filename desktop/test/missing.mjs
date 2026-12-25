/** Starts the installed app without its Python program, as after a virus scanner took it: it has to say so, and put it back when asked.
 * It reaches the page through port 9333, as window.mjs does. Usage, from app/: node ../desktop/test/missing.mjs <Barbershop.exe> */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const { chromium } = createRequire(resolve("package.json"))("playwright");
spawn(process.argv[2], [], { detached: true, stdio: "ignore" }).unref();
let browser;
for (let i = 0; !browser; i++) {
  try { browser = await chromium.connectOverCDP("http://127.0.0.1:9333", { noDefaults: true }); } catch (e) { if (i === 60) throw e; await pause(1000); }
}
const page = () => browser.contexts()[0].pages()[0];
for (let i = 0; !page() && i < 60; i++) await pause(500);
await page().locator("#again").waitFor({ timeout: 60000 });
const words = await page().locator("#words").textContent();
console.log(`It says: ${words}`);
assert.match(words, /A part of the app is missing/);
assert.match(await page().locator("#details").textContent(), /python\.exe$/);
await page().click("#again");
for (let i = 0; !page().url().startsWith("http://127.0.0.1:"); i++) {
  if (i === 180) throw new Error(`It did not start: ${await page().locator("main").innerText()}`);
  await pause(1000);
}
console.log("It started after Try again.");
await browser.close();
process.exit(0);
