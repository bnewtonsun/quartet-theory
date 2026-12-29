/** Drives the optional Claude check in the built page, with a stand-in for Claude. Nothing is sent and nothing is spent. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Browser, chromium } from "playwright";
import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { preview, type PreviewServer } from "vite";
import { type Asked, fakeClaude } from "../../checker/test/fake.ts";

const example = new URL("./aura-lee.barbershop", import.meta.url).pathname;
const KEY = "sk-ant-stand-in-1234";
let server: PreviewServer, browser: Browser, address: string;
before(async () => {
  server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4198 }, logLevel: "error" });
  address = server.resolvedUrls!.local[0];
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
});
after(async () => { await browser?.close(); await server?.close(); });

const shown = (asked: Asked, measure: string, singer: string): string | undefined => new RegExp(`^${measure}, [^]*?^${singer}: (.*)$`, "m").exec(asked.texts[0])?.[1];
/** Sees a wrong first note for the tenor in measure 2, which it is sure of, and one for the lead in measure 5, which it is not. */
const answers = (asked: Asked): object => {
  if (asked.kind === "answer") return { answer: "The page shows <b>other</b> words.", singAgain: false };
  if (asked.kind === "choose") return { choices: [1, 2].map((question) => {
    const part = new RegExp(`Question ${question}, (\\w+)[^]*?A: (.*)`).exec(asked.texts.join("\n"));
    return { question, answer: part?.[1] === "tenor" ? (part[2].includes("G#5") ? "A" : "B") : "neither" };
  }) };
  const differences = [["m2", "T", "G#5"], ["m5", "L", "C#5"]].flatMap(([measure, singer, to]) => {
    const line = shown(asked, measure, singer);
    return line ? [{ measure, singer, seen: `The first note is another one. <img src=x>`, printed: line.replace(/ [A-G][#b]*\d/, ` ${to}`) }] : [];
  });
  return { differences, other: shown(asked, "m2", "T") ? "The words are smudged here." : "", ...(asked.texts[0].includes("<hint>") ? { found: "The page shows other words." } : {}) };
};

test("a check corrects what it is sure of, asks about the rest, and keeps the key out of the project", async () => {
  const claude = await fakeClaude(answers), page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const problems: string[] = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/\/api\/(vocals|app)$/.test(m.location().url)) /* only the PC version has these */ problems.push(m.text()); });
  await page.route("https://api.anthropic.com/**", async (route) => {
    const r = route.request(), answer = await fetch(claude.url + new URL(r.url()).pathname, { method: r.method(), body: r.postData() });
    await route.fulfill({ status: answer.status, headers: { ...Object.fromEntries(answer.headers), "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: await answer.text() });
  });
  try {
    await page.goto(address);
    await page.setInputFiles("input[type=file]", example);
    await page.waitForSelector("g.note .degree");
    await page.click("#tab-check");
    await page.click("text=Set up a check");
    await page.waitForSelector("dialog.ask");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ask.png` });
    assert.match(await page.locator(".choice").first().innerText(), /Every measure\s+\d+ measures, about \$\d/);
    await page.fill("#claude-measures", "2, 4-5");
    await page.waitForSelector("#claude-measures-cost:has-text('3 measures, about $0.')");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/named.png` });
    await page.fill("#claude-key", KEY);
    await page.fill("#claude-measures", "999");
    await page.click("text=Start the check");
    assert.match(await page.locator("#claude-measures-cost").innerText(), /no such measure/);
    await page.fill("#claude-measures", "3");
    await page.fill("#claude-hint", "The bass should sing Hint here.");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hint.png`, fullPage: true });
    await page.click("text=Start the check");
    await page.waitForSelector(".notice:has-text('Claude checked 1 measure for')");
    assert.match(claude.asked[0].texts[0], /<hint>\nThe bass should sing Hint here\.\n<\/hint>/);
    assert.match(await page.locator("#panel-body").innerText(), /Claude about your hint\s+The page shows <b>other<\/b> words\./);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/answer.png` });
    await page.click("text=Check again");
    await page.click("text=Every measure");
    await page.click("text=Start the check");
    await page.waitForSelector(".notice:has-text('It made 1 correction')");
    assert.ok(!(await page.locator("#panel-body").innerText()).includes("about your hint"), "a check without a hint clears the old answer");
    assert.match(await page.locator(".notice").innerText(), /It made 1 correction, listed under "Changed by the last check"\. It has 1 question for you/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/after.png` });
    assert.match(await page.locator(".notice").innerText(), /at the top of "Check"/);
    assert.match(await page.locator("#panel-body").innerText(), /^\d+ questions? for you[^]*?Suggested by Claude \(1\)/);
    assert.equal(await page.locator("#panel-body").evaluate((e) => e.scrollTop), 0);
    assert.equal(await page.locator(".asked .item").count(), 1);
    assert.equal(await page.locator(".panel img").count(), 0, "words from an AI are text");
    assert.equal(await page.locator(".ai").count(), 1);
    assert.equal(await page.locator(".ai").isVisible(), false, "what needs no answer is folded away");
    await page.locator("summary", { hasText: "Good to know" }).click();
    assert.match(await page.locator(".remark").first().innerText(), /Measure 1, from Claude\s+The words are smudged here\./);
    assert.match(await page.locator(".remark").nth(1).innerText(), /Measure 12, from Claude\s+The scanner found notes and rests for only 3 of the 4 quarter notes that the baritone has here/);

    await page.locator(".item", { hasText: "Measure 5" }).filter({ hasText: "another one" }).click();
    if (process.env.SHOTS) { await page.waitForSelector(".snippet svg"); await page.screenshot({ path: `${process.env.SHOTS}/suggestion.png` }); }
    await page.click("text=Commit this recommendation");
    await page.locator(".steps-bar >> text=Back to the list").or(page.locator(".tally")).first().waitFor();
    if (await page.locator(".steps-bar").count()) await page.click("text=Back to the list");
    await page.locator("summary", { hasText: "Changed by the last check (1)" }).click();
    await page.locator(".ai >> text=Undo").click();
    await page.waitForFunction(() => !document.querySelector(".ai"));

    await page.click("#menu-button");
    await page.click("#save-menu summary");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click('#save-menu button:has-text("project")')]);
    const files = unzipSync(readFileSync(await file.path())), { edits } = JSON.parse(strFromU8(files["corrections.json"]));
    assert.ok(files["checker/report.json"]);
    assert.ok(Object.values(files).every((f) => !strFromU8(f, true).includes(KEY)));
    const last = edits.at(-1);
    assert.deepEqual([last.by.kind, last.field, last.answers !== undefined], ["person", "pitch", true]);
    assert.deepEqual(edits.filter((e: { op: string; status?: string }) => e.op !== "confirm" && e.status === "undone").length, 1);
    assert.deepEqual(problems, []);
  } finally { claude.close(); await page.close(); }
});

test("in a transposed song, Claude compares with the page in its key, and its corrections move along", async () => {
  const claude = await fakeClaude(answers), page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  await page.route("https://api.anthropic.com/**", async (route) => {
    const r = route.request(), answer = await fetch(claude.url + new URL(r.url()).pathname, { method: r.method(), body: r.postData() });
    await route.fulfill({ status: answer.status, headers: { ...Object.fromEntries(answer.headers), "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: await answer.text() });
  });
  try {
    await page.goto(address);
    await page.setInputFiles("input[type=file]", example);
    await page.waitForSelector("g.note .degree");
    await page.click("[aria-label='Down a half step']");
    await page.waitForFunction(() => document.querySelector(".credits")!.textContent!.includes("A major, transposed down 1 half step"));
    await page.click("#tab-check");
    await page.click("text=Set up a check");
    assert.match(await page.locator("#claude-hint-about").innerText(), /The original page is in B♭ major/);
    await page.fill("#claude-key", KEY);
    await page.click("text=Every measure");
    await page.click("text=Start the check");
    await page.waitForSelector(".notice:has-text('It made 1 correction')");
    assert.match(shown(claude.asked.find((a) => shown(a, "m2", "T"))!, "m2", "T")!, /^\S* ?E5|E5/, "Claude gets the notes as the page has them");
    await page.locator("summary", { hasText: "Changed by the last check (1)" }).click();
    assert.match(await page.locator(".ai").innerText(), /becomes F♯♯4/, "G sharp on the page is F double sharp here");
    await page.click("#menu-button");
    await page.click("#save-menu summary");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click('#save-menu button:has-text("project")')]);
    const { edits, transpose } = JSON.parse(strFromU8(unzipSync(readFileSync(await file.path()))["corrections.json"]));
    assert.equal(transpose, -1);
    assert.deepEqual(edits.filter((e: { by?: { kind: string }; field: string }) => e.by?.kind === "ai" && e.field === "pitch").map((e: { after: string }) => e.after).sort(), ["C#4", "G#4"]);
  } finally { claude.close(); await page.close(); }
});

test("a key that is refused is explained, and nothing changes", async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  await page.route("https://api.anthropic.com/**", (route) => route.fulfill({ status: route.request().method() === "OPTIONS" ? 200 : 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, contentType: "application/json", body: JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }) }));
  await page.goto(address);
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-check");
  await page.click("text=Set up a check");
  await page.fill("#claude-key", KEY);
  await page.click("text=Start the check");
  await page.waitForSelector(".notice.bad");
  const said = await page.locator(".notice").innerText();
  assert.match(said, /key/i);
  assert.ok(!said.includes(KEY));
  assert.equal(await page.locator(".ai").count(), 0);
  await page.close();
});

test("a measure that does not add up offers a check of that measure alone", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  await page.goto(address);
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("g.note .degree");
  await page.click("#tab-check");
  await page.locator(".item", { hasText: "Measure 12, baritone" }).click();
  await page.click("text=Ask Claude about this measure");
  await page.waitForSelector("dialog.ask");
  assert.deepEqual([await page.inputValue("#claude-measures"), await page.locator("dialog input:checked").getAttribute("value")], ["12", "some"]);
  assert.match(await page.locator("#claude-measures-cost").innerText(), /^1 measure, about \$0\.\d\d$/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/one.png` });
  await page.close();
});
