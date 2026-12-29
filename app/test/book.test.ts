/** Opening one song from a songbook, in the built page and with the contract's stand-in reader, whose list of songs fits the made-up book. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";

const root = new URL("../..", import.meta.url).pathname, home = mkdtempSync(join(tmpdir(), "book-")), python = process.env.PYTHON ?? "python3", address = "http://localhost:8781", book = join(home, "A book.pdf");
let server: ChildProcess, browser: Browser;
const problems: string[] = [];

before(async () => {
  execFileSync(python, [join(root, "reader/kit/book.py"), book]);
  server = spawn(python, [join(root, "contract/stub_reader.py"), "8781", join(root, "app/dist")], { stdio: "ignore" });
  for (let i = 0; i < 100 && !await fetch(`${address}/api/reader`).then((a) => a.ok, () => false); i++) await new Promise((r) => setTimeout(r, 100));
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
});
after(async () => { await browser?.close(); server?.kill(); rmSync(home, { recursive: true, force: true }); });

/** The page with a file being opened, the names of the files sent to be read, and how many books were looked through. */
async function opening(file: string): Promise<{ page: Page; sent: string[]; searches: () => number }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } }), sent: string[] = [];
  let searches = 0;
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => { const u = new URL(r.url()); if (r.method() === "POST") if (u.searchParams.get("find")) searches++; else sent.push(u.searchParams.get("fileName")!); });
  await page.goto(address);
  await page.setInputFiles("input[type=file]", file);
  return { page, sent, searches: () => searches };
}
const outside = (page: Page): Promise<string[]> => page.locator(".book-pages .outside figcaption span").allTextContents();

test("a song is chosen from the list, its pages are corrected, and only those are read", { timeout: 60000 }, async () => {
  const { page, sent, searches } = await opening(book);
  await page.waitForSelector("dialog.book");
  assert.deepEqual(await page.locator(".book-songs button span").allTextContents(), ["Sample Song", "Sample Tag", "Another Sample Song"]);
  assert.deepEqual(await outside(page), ["Page 1", "Page 5"]);
  assert.equal(await page.locator(".book button.strong").textContent(), "Open these 3 pages");
  await page.locator("figure", { hasText: "Page 2" }).getByText("Leave out").click();
  await page.locator("figure", { hasText: "Page 5" }).getByText("Add this page").click();
  assert.deepEqual([await page.inputValue("#book-from"), await page.inputValue("#book-to")], ["3", "5"]);
  await page.click(".book button.strong");
  await page.waitForSelector("g.note .degree");
  assert.deepEqual(sent, ["Sample Song.pdf"]);
  await page.click("#menu-button");
  await page.click("#save-menu summary");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click('#save-menu button:has-text("Project")')]);
  assert.equal(file.suggestedFilename(), "Sample Song.barbershop");
  const original = unzipSync(readFileSync(await file.path()))["original.pdf"];
  assert.equal(execFileSync(python, ["-c", "import sys, pypdfium2 as p; d = p.PdfDocument(sys.stdin.buffer.read()); print(len(d), d[0].get_textpage().get_text_range().split()[0], d[2].get_textpage().get_text_range().split()[0])"], { input: original, encoding: "utf8" }).trim(), "3 RIVER LANTERN");

  // Another song from the same book needs no second search.
  await page.setInputFiles("input[type=file]", book);
  await page.click(".book-songs button:has-text('Sample Tag')");
  assert.equal(await page.locator(".book button.strong").textContent(), "Open this page");
  await page.click(".book >> text=Cancel");
  await page.waitForSelector("dialog.book", { state: "detached" });
  assert.deepEqual([searches(), sent.length], [1, 1]);
  await page.close();
});

test("the wait is explained, also that a scanned book needs its text recognized", { timeout: 60000 }, async () => {
  const { page } = await opening(book);
  const said = page.locator("dialog", { hasText: "Looking for the songs in A book.pdf" });
  await said.getByText("This PDF has 12 pages, so it may be a songbook.").waitFor();
  assert.equal(await said.getByText("scanned pictures").isVisible(), false);
  await said.getByText("Looking for music on every page: page 4 of 12.").waitFor();
  await said.getByText("Looking for a table of contents in the first pages: page 2 of 2.").waitFor();
  assert.ok(await said.getByText("scanned pictures").isVisible());
  await said.getByText("Found a table of contents with 3 entries.").waitFor();
  await page.waitForSelector("dialog.book");
  await page.close();
});

test("page numbers can be typed, also when no songs were found", { timeout: 60000 }, async () => {
  const { page, sent } = await opening(book);
  await page.waitForSelector("dialog.book");
  await page.fill("#book-from", "8");
  await page.press("#book-from", "Tab");
  assert.equal(await page.inputValue("#book-to"), "8");
  await page.fill("#book-to", "99");
  await page.press("#book-to", "Tab");
  assert.equal(await page.inputValue("#book-to"), "12");
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog.book", { state: "detached" });
  assert.deepEqual(sent, []);
  await page.close();
});

test("a book that holds no songs that the app can find is asked about only when it is too long for one song", { timeout: 60000 }, async () => {
  const none = (page: Page) => page.route("**/songs.json", (r) => r.fulfill({ json: { contractVersion: "0.25", pageCount: 12, songs: [] } }));
  const page = await browser.newPage();
  await none(page);
  await page.goto(address);
  await page.setInputFiles("input[type=file]", book);
  await page.waitForSelector("g.note .degree");
  const long = join(home, "Long.pdf");
  execFileSync(python, ["-c", `import sys; sys.path.insert(0, sys.argv[1]); from kit import book; open(sys.argv[2], "wb").write(book.pdf([book.page([], 4)] * 30))`, join(root, "reader"), long]);
  const second = await browser.newPage();
  await none(second);
  await second.goto(address);
  await second.setInputFiles("input[type=file]", long);
  assert.match(await second.locator("dialog.book").innerText(), /Which pages[^]*found no song titles in Long\.pdf/);
  assert.equal(await second.locator(".book-songs").count(), 0);
  await second.fill("#book-to", "2");
  await second.press("#book-to", "Tab");
  const [request] = await Promise.all([second.waitForRequest((r) => r.method() === "POST"), second.click(".book button.strong")]);
  assert.equal(new URL(request.url()).searchParams.get("fileName"), "Long, pages 1-2.pdf");
  await page.close();
  await second.close();
});

test("a short PDF opens without a search", { timeout: 60000 }, async () => {
  const short = join(home, "Short.pdf");
  execFileSync(python, ["-c", `import sys; sys.path.insert(0, sys.argv[1]); from kit import book; open(sys.argv[2], "wb").write(book.pdf([book.page([], 4)] * 8))`, join(root, "reader"), short]);
  const { page, sent, searches } = await opening(short);
  await page.waitForSelector("g.note .degree");
  assert.deepEqual([sent, searches()], [["Short.pdf"], 0]);
  await page.close();
});

test("nothing went wrong unseen", () => assert.deepEqual(problems, []));
