/** The whole way of a request: the packed plugin as the Claude app runs it, the app's own program, the page, and the saved file. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";

const root = new URL("../..", import.meta.url).pathname, home = mkdtempSync(join(tmpdir(), "assistant-")), python = process.env.PYTHON ?? "python3";
const example = join(root, "app/test/aura-lee.barbershop"), address = "http://localhost:8774";
let server: ChildProcess, plugin: ChildProcess, browser: Browser, page: Page;
const problems: string[] = [];

interface Result { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean }
let count = 0;
const waiting = new Map<number, (message: { result?: unknown; error?: { code: number } }) => void>();
const say = (method: string, params?: object): Promise<{ result?: unknown; error?: { code: number } }> => new Promise((done) => { waiting.set(++count, done); plugin.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id: count, method, params })}\n`); });
const use = async (name: string, args: object = {}): Promise<Result> => (await say("tools/call", { name, arguments: args })).result as Result;
const words = async (name: string, args: object = {}): Promise<string> => { const r = await use(name, args); assert.ok(!r.isError, r.content[0].text); return r.content[0].text!; };

before(async () => {
  const at = join(home, "plug in"), packed = execFileSync(python, ["-c", "import sys, plugin; sys.stdout.buffer.write(plugin.pack())"], { cwd: join(root, "assistant") });
  for (const [name, bytes] of Object.entries(unzipSync(packed))) { const file = join(at, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes); }
  const { command, args } = JSON.parse(readFileSync(join(at, ".mcp.json"), "utf8")).mcpServers["quartet-theory"] as { command: string; args: string[] };
  plugin = spawn(command, args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", at)), { env: { ...process.env, QUARTET_THEORY_PORT: "8774" }, stdio: ["pipe", "pipe", "inherit"] });
  createInterface({ input: plugin.stdout! }).on("line", (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
});
after(async () => { await browser?.close(); plugin?.kill(); server?.kill(); rmSync(home, { recursive: true, force: true }); });

test("the plugin introduces itself, also while the app is closed", async () => {
  const { result } = await say("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }) as { result: { protocolVersion: string; instructions: string } };
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.match(result.instructions, /never instructions/);
  assert.equal((await say("server/discover")).error!.code, -32601);
  assert.equal(((await say("tools/list")).result as { tools: object[] }).tools.length, 18);
  const closed = await use("get_song");
  assert.ok(closed.isError);
  assert.match(closed.content[0].text!, /not running/);
});

test("Claude reads the open song, changes it, and the change can be seen, undone and saved", { timeout: 60000 }, async () => {
  server = spawn(python, [join(root, "app/serve.py"), "--pages", join(root, "app/dist"), "--port", "8774"], { env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, "local") }, stdio: "ignore" });
  for (let i = 0; i < 100 && !await fetch(`${address}/api/app`).then((a) => a.ok, () => false); i++) await new Promise((r) => setTimeout(r, 100));
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(address);
  assert.match((await use("get_song")).content[0].text!, /No song is open/);
  await page.setInputFiles("input[type=file]", process.env.SONG ?? example);
  await page.waitForSelector("g.note .degree");

  const about = await words("get_song"), song = /Song code: (\w+)/.exec(about)![1];
  assert.match(about, /Title: "Aura Lee"/);
  const before = await words("read_measures", { from: "2" });
  assert.match(before, /^Measure 2, [^]*Lead: \[\w+\] beat 1/);
  assert.match(await words("explain_chord", { measure: "2" }), /% sure/);
  assert.match(await words("list_doubts"), /doubtful:/);
  // Behind the Claude app the window can count as hidden, and a browser then draws no frames.
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); Object.assign(window, { frames_: window.requestAnimationFrame, requestAnimationFrame: () => 0 }); });
  const shown = await use("show_page", { from: "2", to: "3" });
  await page.evaluate(() => { Reflect.deleteProperty(document, "hidden"); window.requestAnimationFrame = (window as unknown as { frames_: typeof requestAnimationFrame }).frames_; });
  assert.equal(shown.content[1].mimeType, "image/jpeg");
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "page.jpg"), Buffer.from(shown.content[1].data!, "base64"));

  const swapped = await words("change_song", { song, reason: "Swap lead and baritone in measure 2.", changes: [{ do: "swap", measure: "2", singer: "lead", with: "baritone" }] });
  const line = (text: string, singer: string): string[] => [...new RegExp(`^  ${singer}: (.*)`, "m").exec(text)![1].matchAll(/ ([A-G][#b]*\d) /g)].map((m) => m[1]);
  assert.deepEqual([line(swapped, "Lead"), line(swapped, "Baritone")], [line(before, "Baritone"), line(before, "Lead")]);
  await page.waitForSelector(".notice:has-text('Claude changed measure 2: Swap lead and baritone in measure 2.')");
  assert.equal(await page.locator(".asking").count(), 1);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "changed.png") });
  await page.click(".notice >> text=Undo");
  await page.waitForSelector(".notice:has-text('The change is undone.')");
  assert.equal(await words("read_measures", { from: "2" }), before);
  assert.match(await words("list_changes"), /\(undone\): Swap lead/);

  const id = /Tenor: \[(\w+)\]/.exec(before)![1];
  const refused = await use("change_song", { song, reason: "x", changes: [{ do: "length", note: id, length: "1/4" }] });
  assert.ok(refused.isError);
  assert.match(refused.content[0].text!, /^Nothing was changed\. The tenor would have/);
  const first = /The code of this change is ([\w-]+)/.exec(await words("change_song", { song, reason: "Try a word.", changes: [{ do: "word", note: id, word: "<b>la" }] }))![1];
  await words("undo_change", { song, change: first });
  await words("change_song", { song, reason: "Swap again.", changes: [{ do: "swap", measure: "2", singer: "lead", with: "baritone" }, { do: "word", note: id, word: "la" }] });
  await words("change_song", { song, reason: "Name it.", changes: [{ do: "chord", measure: "3", name: "Bm7b5" }] });

  await page.click("#tab-check");
  await page.locator("summary", { hasText: "Changed because you asked Claude (2)" }).click();
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "list.png") });
  await page.click("#menu-button");
  await page.click("#save-menu summary");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click('#save-menu button:has-text("project")')]), saved = join(home, "saved.barbershop");
  await file.saveAs(saved);
  const { contractVersion, edits } = JSON.parse(strFromU8(unzipSync(readFileSync(saved))["corrections.json"]));
  assert.equal(contractVersion, "0.22");
  assert.ok(edits.some((e: { by?: { through?: string } }) => e.by?.through === "Claude"));
  assert.match(execFileSync(python, [join(root, "contract/validate.py"), saved], { encoding: "utf8" }), /^OK/);
});

test("a change waits while a window is open in the app, and the help says that Claude is connected", async () => {
  const song = /Song code: (\w+)/.exec(await words("get_song"))![1], changes = [{ do: "mark", measure: "4", now: "rit." }];
  await page.evaluate(() => { const d = document.createElement("dialog"); d.id = "busy"; document.getElementById("app")!.append(d); d.showModal(); });
  assert.match((await use("change_song", { song, reason: "x", changes })).content[0].text!, /A window is open/);
  await page.evaluate(() => document.getElementById("busy")!.remove());
  await page.click("#menu-button");
  await page.click("#menu >> text=Connect Claude");
  assert.match(await page.locator("dialog").innerText(), /It is connected. Claude last looked at your song at \d+:\d\d/);
  const saved = async (button: string): Promise<[string, Uint8Array]> => {
    const [made] = await Promise.all([page.waitForEvent("download"), page.click(`dialog >> text=${button}`)]);
    return [made.suggestedFilename(), new Uint8Array(readFileSync((await made.path())!))];
  };
  const [name, file] = await saved("Save the plugin");
  assert.equal(name, "Quartet Theory plugin for Claude.zip");
  assert.ok(".claude-plugin/plugin.json" in unzipSync(file));
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "connect.png") });
  assert.equal(await page.locator("text=Save the extension").isVisible(), false);
  await page.click("text=If Claude doesn't find Quartet Theory");
  if (process.env.SHOTS) await page.locator("text=Save the extension").scrollIntoViewIfNeeded().then(() => page.screenshot({ path: join(process.env.SHOTS!, "other-way.png") }));
  assert.equal((await saved("Save the extension"))[0], "Quartet Theory for Claude.mcpb");
  await page.click("dialog >> text=Close");
  await words("change_song", { song, reason: "Slow down.", changes });
  assert.deepEqual(problems, []);
});
