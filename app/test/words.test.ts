/** Tries the spell check in the built page, with a song in which one singer's word was misread. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { type Browser, chromium } from "playwright";
import { preview, type PreviewServer } from "vite";

let server: PreviewServer, browser: Browser, address: string;
before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4211 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
});
after(async () => { await browser?.close(); await server?.close(); });

test("a misread word is listed on the Check tab and put right with one click", async () => {
  const xml = strFromU8(unzipSync(readFileSync(new URL("./aura-lee.barbershop", import.meta.url)))["score.musicxml"]);
  const wrong = xml.replace(/<text>spring,?<\/text>/, "<text>sprinx</text>");
  assert.notEqual(wrong, xml);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  await page.goto(address);
  await page.setInputFiles("input[type=file]", { name: "song.musicxml", mimeType: "application/xml", buffer: Buffer.from(strToU8(wrong)) });
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-check");
  const row = page.locator('[data-word="sprinx"]');
  await row.waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/words.png` });
  const orange = await page.locator("g.verse.misread").count();
  assert.ok(orange);
  await row.getByText("Compare with the page").click();
  // Only this word is asked about, and the way on leads back to the list, not through every singer and measure.
  assert.match(await page.locator(".reason").innerText(), /only about “sprinx”/);
  assert.equal(await page.getByText("Commit and go on").count(), 0);
  await page.locator(".whose").getByText("Bass").click();
  assert.match(await page.locator(".shared").innerText(), /There is nothing to do/);
  await page.getByText("Back to the list").click();
  await row.getByText("Change to “spring”").click();
  await row.waitFor({ state: "detached" });
  assert.ok(await page.locator("g.verse.misread").count() < orange);
  assert.ok(await page.locator("g.verse.reworded").count());
  await page.close();
});
