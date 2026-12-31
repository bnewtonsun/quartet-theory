/** Sends a song to the real vocals service, sings it with a stand-in for Synthesizer V, and plays what comes back. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { startPlugin } from "./plugin.ts";

const root = new URL("../..", import.meta.url).pathname, home = mkdtempSync(join(tmpdir(), "sing-")), python = process.env.PYTHON ?? "python3";
const example = join(root, "app/test/aura-lee.barbershop"), address = "http://localhost:8771";
const scripts = join(home, "Library/Application Support/Dreamtonics/Synthesizer V Studio 2/scripts");
let server: ChildProcess, browser: Browser, context: BrowserContext;
const problems: string[] = [];
const studio = (...what: string[]): string => execFileSync(python, [join(root, "vocals/pretend_studio.py"), home, ...what], { encoding: "utf8" });

async function start(): Promise<void> {
  server = spawn(python, [join(root, "app/serve.py"), "--pages", join(root, "app/dist"), "--port", "8771"], { env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, "local") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { if (await fetch(`${address}/api/vocals`).then((a) => a.ok, () => false)) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("The app did not start.");
}
async function stop(): Promise<void> { const gone = new Promise((r) => server.once("exit", r)); server.kill(); await gone; }
async function opened(file: string): Promise<Page> {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(address);
  await page.setInputFiles("input[type=file]", file);
  await page.waitForSelector("g.note .degree");
  return page;
}

before(async () => {
  mkdirSync(scripts, { recursive: true });
  await start();
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
});
after(async () => { await browser?.close(); await stop(); rmSync(home, { recursive: true, force: true }); });

test("without Synthesizer V nothing about singing is shown, and the settings say why", async () => {
  rmSync(join(home, "Library"), { recursive: true });
  await stop();
  await start();
  const page = await opened(example);
  assert.deepEqual((await page.locator(".tabs button").allTextContents()).map((t) => t.replace(/^\d+/, "")), ["Chord", "Check", "First pitch", "Tracks", "Notes"]);
  await page.click("#tab-tracks");
  assert.equal(await page.locator("#why-synthesizer a").getAttribute("href"), "https://store.dreamtonics.com/product/synthesizer-v-studio-2-pro/");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/why.png` });
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  assert.match(await page.locator(".ask .choice").innerText(), /was not found on this computer. Its features are hidden/);
  await page.check(".ask .choice input");
  await page.waitForSelector("#tab-sing");
  await page.uncheck(".ask .choice input");
  assert.equal(await page.locator("#tab-sing").count(), 0);
  assert.deepEqual(readdirSync(home).filter((f) => f === "Barbershop"), [], "and nothing is written");
  await page.evaluate(() => localStorage.clear());
  await page.close();
  mkdirSync(scripts, { recursive: true });
  await stop();
  await start();
});

test("a song goes to Synthesizer V and comes back sung", { timeout: 180000 }, async () => {
  const page = await opened(example);
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  assert.ok(await page.isChecked(".ask .choice input"), "it is on without asking");
  if (process.env.SINGING_PLUGIN) await page.check("text=In the Synthesizer V program");
  await page.click(".ask >> text=Done");
  await page.click("#tab-tracks");
  await page.click(".panel >> text=Make learning tracks");
  assert.match(await page.locator("dialog").innerText(), /Export the four voices from Synthesizer V first/);
  await page.click("dialog >> text=Go to the Sing tab");
  await page.fill("#sing-tempo", "120");
  await page.click("text=Send to Synthesizer V");
  await page.waitForSelector(".steps");
  assert.match(await page.locator(".panel").innerText(), /Rescan/);
  // News from the singing must not replace a list that is in use in another tab.
  await page.click("#tab-first");
  await page.evaluate(() => { Object.assign(window, { list: document.getElementById("first-pause") }); });
  assert.match(studio("run"), /4 tracks with \d+ notes/);
  await page.waitForTimeout(4000); // it asks for news every 1.5 seconds
  assert.ok(await page.evaluate(() => (window as unknown as { list: HTMLElement }).list.isConnected), "the list in First pitch stays");
  await page.click("#tab-sing");
  await page.waitForFunction(() => !/Rescan/.test(document.querySelector(".panel")!.textContent!) && document.querySelectorAll(".ticked").length === 2);

  studio("export", "TLRB");
  await page.waitForFunction(() => (document.getElementById("instrument") as HTMLSelectElement).value === "tracks", undefined, { timeout: 90000 });
  assert.equal(await page.locator("#tempo").inputValue(), "120");
  assert.match(await page.locator(".notice").innerText(), /The singing is in/);
  await page.click(".play");
  await page.waitForTimeout(1500);
  assert.notEqual(await page.locator(".where .clock").first().innerText(), "0:00");
  await page.click(".play");
  assert.ok(!readdirSync(join(home, "Barbershop/Learning tracks")).length, "learning tracks are only made when asked");
  // A key chosen in First pitch counts, and on either pipe the tracks get a true recording of that note.
  await page.click("#tab-first");
  await page.selectOption("#pipe-model", "A");
  await page.selectOption("#first-key", { label: "F major" });
  await page.click("#tab-tracks");
  await page.click(".panel >> text=Make learning tracks");
  await page.fill("#collection", "Test Chorus");
  assert.match(await page.locator("dialog").innerText(), /Each track begins with the key note, F, on a pitch pipe/);
  await page.evaluate(() => {  // a file that a page sends cannot be read from outside
    const w = window as unknown as { asked: number[] }, send = window.fetch;
    window.fetch = async (to, options) => { if (String(to).includes("/learning?")) { w.asked = [...new Uint8Array(await (options!.body as Blob).arrayBuffer())]; window.fetch = send; } return send(to, options); };
  });
  await page.click("dialog >> text=Make the 17 learning tracks");
  await page.waitForSelector("dialog progress");
  if (process.env.KEEP) { await page.waitForTimeout(3000); await page.screenshot({ path: join(process.env.KEEP, "making.png") }); }
  await page.click("dialog >> text=Close");
  await page.waitForSelector(".notice >> text=The learning tracks of this song are ready", { timeout: 90000 });
  const asked = unzipSync(Uint8Array.from(await page.evaluate(() => (window as unknown as { asked: number[] }).asked)));
  assert.ok(Buffer.from(asked["vocals/pitch-pipe.mp3"]).equals(readFileSync(new URL("../../viewer/assets/pipe/65.mp3", import.meta.url))), "the recording of F");
  await page.click(".notice >> text=Listen to them");
  assert.equal(await page.locator(".grid .cell").count(), 16);
  await page.click("#tab-sing");
  assert.equal(readdirSync(join(home, "Barbershop/Learning tracks/Aura Lee")).length, 17);
  if (process.env.KEEP) cpSync(join(home, "Barbershop/Learning tracks/Aura Lee"), join(process.env.KEEP, "tracks"), { recursive: true });

  await page.click("#menu-button");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const saved = join(home, "sung.barbershop");
  await file.saveAs(saved);
  const files = unzipSync(readFileSync(saved));
  assert.equal(JSON.parse(strFromU8(files["vocals/settings.json"])).speed, 120);
  execFileSync(python, [join(root, "contract/validate.py"), saved]);
  if (process.env.KEEP) writeFileSync(join(process.env.KEEP, "sung.barbershop"), readFileSync(saved));
  await page.close();
});

test("closing the app in between loses nothing", { timeout: 180000 }, async () => {
  const before = await opened(join(home, "sung.barbershop"));
  await before.click("#tab-sing");
  await before.waitForSelector(".steps");
  assert.equal(await before.locator("text=Add the singing to this song").count(), 0, "it is in the project already");
  await before.click("#tab-tracks");
  await before.click(".panel >> text=Make them again");
  assert.match(await before.locator("dialog").innerText(), /All 17 are ready[^]*Learning tracks\/Aura Lee/);
  if (process.env.KEEP) await before.screenshot({ path: join(process.env.KEEP, "learning.png") });
  await before.click("dialog >> text=Close");
  await before.close();
  await stop();
  await start();
  studio("export", "L"); // one singer again
  const page = await opened(example); // the same song, without its singing or its tempo
  await page.click("#tab-sing");
  await page.waitForSelector("text=Add the singing to this song");
  await page.waitForSelector("text=Checking and mixing", { timeout: 30000 });
  await page.waitForFunction(() => (document.getElementById("instrument") as HTMLSelectElement).value === "tracks", undefined, { timeout: 90000 });

  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  await page.uncheck(".ask .choice input");
  await page.click(".ask >> text=Done");
  assert.equal(await page.locator("#tab-sing").count(), 0);
  assert.equal(await page.locator("#instrument").inputValue(), "tracks", "the tracks still play");
  await page.click("#tab-tracks");
  await page.click(".panel >> text=Make them again");  // it needs only the singing, not Synthesizer V
  assert.match(await page.locator("#tracks-kept").innerText(), /keeps these.*“Earlier”/);
  if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, "kept.png") });
  await page.click("dialog >> text=Make them again");
  await page.waitForSelector("dialog >> text=/Making the 17/");
  await page.waitForSelector("dialog >> text=All 17 are ready", { timeout: 90000 });
  await page.click("dialog >> text=Close");
  await page.waitForFunction(() => document.querySelectorAll("#track-set option").length === 2);
  const sets = await page.locator("#track-set option").allTextContents();
  assert.ok(sets[0] === "Aura Lee (17)" && /^Earlier, made \d{4}-\d\d-\d\d, \d+:\d\d [AP]M \(17\)$/.test(sets[1]), String(sets));
  await page.selectOption("#track-set", { index: 1 });
  assert.equal(await page.locator(".grid .cell").count(), 16);
  await page.waitForFunction(() => { const el = document.querySelector("#track-set"), list = el?.closest(".track-list"); return !!el && !!list && el.clientWidth > list.clientWidth - 4; }); // room for long titles
  assert.equal(await page.locator("#track-key").count(), 0);
  if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, "again.png") });
  const shown = (): Promise<string | null | undefined> => page.evaluate(() => document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent);
  await page.click(".panel >> text=Make them again");
  await page.click("dialog >> text=Make them again");
  await page.waitForSelector("dialog >> text=All 17 are ready", { timeout: 90000 });
  await page.click("dialog >> text=Close");
  await page.waitForFunction(() => document.querySelectorAll("#track-set option").length === 3);
  assert.equal(await shown(), "Aura Lee (17)", "the new tracks are shown");
  await page.close();
  assert.deepEqual(problems, []);
});

test("the app writes the project itself once it knows the voices", { timeout: 180000 }, async () => {
  const first = await opened(example);
  await first.evaluate(() => { localStorage.clear(); localStorage.setItem("barbershop.singWith", "program"); });  // the test before switched the features off
  await first.close();
  const page = await opened(example);
  await page.click("#tab-sing");
  await page.click("text=Send the song again");
  await page.fill("#sing-tempo", "120");
  await page.click("text=Send to Synthesizer V");
  await page.waitForSelector(".steps >> text=Run the script");
  const voice = (name: string): object => ({ database: { name, language: "english", languageOverride: "", backendType: "SVR3", version: "201" } });
  const mine = join(home, "mine.svp");
  writeFileSync(mine, JSON.stringify({ tracks: [["Tenor", "Kevin 2"], ["Lead", "Kevin 2"], ["Bass", "Liam"]].map(([name, v]) => ({ name, mainRef: voice(v!), groups: [] })) }));
  await page.setInputFiles("#voice-project", mine);
  await page.waitForSelector("#voice-R");
  assert.equal(await page.locator(".steps >> text=Run the script").count(), 0);
  assert.equal(await page.inputValue("#voice-T"), "Kevin 2");
  assert.ok(await page.locator(".steps >> text=Open in Synthesizer V").isDisabled(), "one singer has no voice yet");
  await page.selectOption("#voice-R", "Liam");
  await page.waitForSelector(".steps button:enabled:has-text('Open in Synthesizer V')");
  if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, "voices.png") });
  await page.click(".steps >> text=Open in Synthesizer V");
  const songs = join(home, "Barbershop/Songs"), written = (): boolean => existsSync(songs) && readdirSync(songs).some((f) => f.endsWith(".svp"));
  for (let i = 0; i < 100 && !written(); i++) await page.waitForTimeout(100);
  await page.waitForFunction(() => document.querySelectorAll(".ticked").length >= 2);
  studio("render", "TLRB");
  await page.waitForFunction(() => (document.getElementById("instrument") as HTMLSelectElement).value === "tracks", undefined, { timeout: 90000 });
  await page.click("#tab-sing");
  await page.click("text=Use the script instead");
  await page.waitForSelector(".steps >> text=Run the script");
  await page.click("text=Let the app write it");
  await page.waitForSelector("#voice-T");
  await page.close();
  assert.deepEqual(problems, []);
});

test("the plugin sings unless the person chose the program", async () => {
  const page = await context.newPage(), about = await (await fetch(`${address}/api/vocals`)).json();
  page.setDefaultTimeout(15000);
  await page.route(/\/api\/vocals(\?|$)/, (r) => r.fulfill({ json: { ...about, synthesizer: { ...about.synthesizer, plugin: true } } }));
  const before = await page.goto(address).then(() => page.evaluate(() => localStorage.getItem("barbershop.singWith")));
  // Up to 0.20, choosing the program was kept as an empty text.
  for (const [kept, chosen] of [[null, "plugin"], ["", "program"], ["program", "program"], ["plugin", "plugin"]]) {
    await page.evaluate((k) => { if (k === null) localStorage.removeItem("barbershop.singWith"); else localStorage.setItem("barbershop.singWith", k); }, kept);
    await page.reload();
    await page.setInputFiles("input[type=file]", example);
    await page.waitForSelector("#tab-sing");
    await page.click("#menu-button");
    await page.click("#menu >> text=Settings");
    assert.equal(await page.locator("input[name=sing-with]:checked").getAttribute("value"), chosen, `kept as ${kept}`);
    if (kept === "plugin") { await page.check("text=In the Synthesizer V program"); assert.equal(await page.evaluate(() => localStorage.getItem("barbershop.singWith")), "program"); }
  }
  await page.evaluate((k) => { if (k === null) localStorage.removeItem("barbershop.singWith"); else localStorage.setItem("barbershop.singWith", k); }, before);
  await page.close();
  assert.deepEqual(problems, []);
});

test("singing again sings the song as it is now: its balance, chord types, tempo, swing and marks", { timeout: 120000 }, async () => {
  const page = await context.newPage(), real = await (await fetch(`${address}/api/vocals`)).json();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message));
  // The real service takes the song. Only the singing itself is left out.
  let asked = 0;
  await page.route(/\/api\/vocals(\?|$)/, async (r) => { const about = await (await r.fetch()).json(); await r.fulfill({ json: { ...about, synthesizer: { ...about.synthesizer, plugin: true, problem: undefined } } }); });
  await page.route(/\/handoffs\/[^/]+\/sing$/, async (r) => { asked++; await r.fulfill({ json: await (await fetch(r.request().url().replace(/\/sing$/, ""))).json() }); });
  assert.equal(Object.keys(real.voices.chosen).length, 4);
  await page.goto(address);
  await page.evaluate(() => { localStorage.removeItem("barbershop.balanceRules"); localStorage.setItem("barbershop.singWith", "plugin"); });
  const open = async (): Promise<void> => { await page.reload(); await page.setInputFiles("input[type=file]", example); await page.waitForSelector("#tab-sing"); };
  interface Sung { tempo: { bpm: number }[]; parts: { voice: string; level: number; notes: { at: string; balance?: number }[] }[] }
  const sung = (): Sung => JSON.parse(readFileSync(join(home, "Barbershop/song.json"), "utf8")), bass = (): Sung["parts"][0] => sung().parts.find((p) => p.voice === "B")!;
  const again = async (stale: boolean): Promise<void> => {
    await page.click("#tab-sing");
    if (stale) await page.waitForSelector("text=Let the plugin sing it to hear your changes");
    const before = asked;
    await page.click(".steps >> text=/^Sing (it again|this song)$/");
    for (let i = 0; i < 150 && asked === before; i++) await page.waitForTimeout(100);
    assert.equal(asked, before + 1);
    await page.waitForFunction(() => !document.querySelector(".panel")!.textContent!.includes("hear your changes"));
  };
  const slide = (id: string, to: number): Promise<void> => page.locator(`[id="${id}"]`).evaluate((el, v) => { (el as HTMLInputElement).value = String(v); el.dispatchEvent(new Event("change")); }, to);
  await open();
  await page.click("#tab-sing");
  if (await page.locator("#sing-tempo").count()) { await page.click(".panel button.strong"); await page.waitForSelector("#sing-again-tempo"); }
  await again(false);
  assert.ok(bass().notes.every((n) => n.balance === undefined));

  const adjust = async (): Promise<void> => { await page.locator("g.note .notehead").first().click(); await page.click("#tab-chord"); if (!await page.locator("#level-B").count()) await page.click("#adjust-balance"); };
  await adjust();
  await slide("level-B", -11);
  await again(true);
  assert.equal(bass().notes[0].balance, -11);

  // The song stays sent when the app is closed. Opened as it was before, it no longer is what was sent.
  await open();
  await page.click("#tab-sing");
  await page.waitForSelector("text=Let the plugin sing it to hear your changes");
  await again(true);
  assert.ok(bass().notes.every((n) => n.balance === undefined));

  await adjust();
  await page.click("#to-kinds");
  await slide("tone-1", -7);
  await page.click(".settings >> text=Done");
  await again(true);
  assert.ok(bass().notes.some((n) => n.balance !== undefined));

  const commit = async (): Promise<void> => { await page.click("dialog.details >> text=/^Commit/"); await page.waitForSelector("dialog.details", { state: "detached" }); };
  await page.click("#menu-button");
  await page.click("text=Song details");
  await page.click("#details-tab-tempo");
  await page.fill("#details-tempo", "77");
  await commit();
  await page.click("#tab-sing");
  await page.waitForFunction(() => (document.getElementById("sing-again-tempo") as HTMLInputElement).value === "77");
  await again(true);
  assert.equal(sung().tempo[0].bpm, 77);
  await page.click("#menu-button");
  await page.click("text=Song details");
  await page.click("#details-tab-swing");
  await page.click(".swing-ticks button:has-text('Triplet')");
  await commit();
  await again(true);
  assert.equal(sung().tempo[0].bpm, 77);
  const sent = (name: string): string => strFromU8(unzipSync(readFileSync(join(home, "Barbershop/App data/project.barbershop")))[name]);
  assert.match(sent("corrected/score.musicxml"), />Swing</, "this song has no eighth notes, so only its score shows the swing");
  await page.click("#bar-control");
  await page.click("#bar-control-row >> text=Follow");
  await again(true);
  assert.equal(JSON.parse(sent("vocals/settings.json")).followMarks, false);

  // Claude's way to the singing, in a song that was sung before
  const folder = join(root, "contract/sample-project"), inside = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  await page.evaluate(() => { localStorage.removeItem("barbershop.balanceRules"); localStorage.setItem("barbershop.followMarks", "on"); });
  await page.reload();
  const files: Record<string, Uint8Array> = Object.fromEntries(inside.map((f) => [f.slice(folder.length + 1), new Uint8Array(readFileSync(f))])), hash = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");
  const openSample = async (): Promise<void> => { await page.setInputFiles("input[type=file]", { name: "sample.barbershop", mimeType: "application/zip", buffer: Buffer.from(zipSync(files)) }); await page.waitForSelector("g.note .degree"); };
  await openSample();
  // Its corrected score was made by hand, so the singing gets the hash of the one that the app makes.
  await page.click("#menu-button");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const song = JSON.parse(strFromU8(files["vocals/tracks/song.json"])), about = JSON.parse(strFromU8(files["vocals/tracks/tracks.json"]));
  files["vocals/tracks/song.json"] = strToU8(JSON.stringify({ ...song, scoreSha256: hash(unzipSync(readFileSync(await saved.path()))["corrected/score.musicxml"]) }));
  files["vocals/tracks/tracks.json"] = strToU8(JSON.stringify({ ...about, songSha256: hash(files["vocals/tracks/song.json"]) }));
  await page.reload();
  await openSample();
  const plugin = startPlugin(python, join(home, "plug in"), "8771"), before = asked;
  const ask = async (): Promise<string> => JSON.stringify(await plugin.say("tools/call", { name: "sing_song", arguments: {} }));
  try {
    await plugin.say("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.match(await ask(), /has singing already, and nothing has changed since/);
    await adjust();
    await slide("level-B", -12);
    const said = ask(); // it answers when the singing is over
    for (let i = 0; i < 150 && asked === before; i++) await page.waitForTimeout(100);
    assert.equal(asked, before + 1);
    assert.equal(bass().notes[0].balance, -12);
    await said;
  } finally { plugin.process.kill(); }
  await page.evaluate(() => { localStorage.removeItem("barbershop.balanceRules"); localStorage.setItem("barbershop.singWith", "program"); });
  await page.close();
  assert.deepEqual(problems, []);
});

test("the plugin sings by itself", { timeout: 300000, skip: !(process.env.SINGING_HOST && process.env.SINGING_PLUGIN) && "the audio host and the stand-in plugin are not built" }, async () => {
  for (const f of readdirSync(join(home, "Barbershop/Exports"))) rmSync(join(home, "Barbershop/Exports", f));
  const page = await opened(example);
  await page.evaluate(() => localStorage.removeItem("barbershop.singWith"));
  await page.reload();
  await page.setInputFiles("input[type=file]", example);
  await page.waitForSelector("#tab-sing");
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  assert.ok(await page.isChecked("text=By the Synthesizer V plugin"), "it is chosen without asking");
  if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, "who.png") });
  await page.click(".ask >> text=Done");
  await page.click("#tab-sing");
  assert.equal(await page.locator("text=Send the song again").count(), 0, "singing it again is enough");
  // Another song was sent since, so this one may have to be prepared first.
  await page.waitForSelector("#sing-tempo, #sing-again-tempo");
  if (await page.locator("#sing-tempo").count()) await page.click(".panel button.strong");
  await page.fill("#sing-again-tempo", "160");
  assert.equal(await page.inputValue("#voice-R"), "Liam", "the voices are remembered");
  await page.click(".steps >> text=/^Sing (it again|this song)$/");
  await page.waitForSelector(".steps progress");
  assert.equal(await page.locator(".singers progress").count(), 4, "one bar for each singer");
  await page.click(".steps >> text=Stop");
  await page.click(".steps >> text=Sing this song");
  await page.waitForSelector("text=/[1-3] of 4 parts are finished/", { timeout: 120000 });
  if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, "singing.png") });
  await page.waitForFunction(() => (document.getElementById("instrument") as HTMLSelectElement).value === "tracks", undefined, { timeout: 200000 });
  assert.equal(await page.locator("#tempo").inputValue(), "160");
  // What is changed now is sung as it is on the page, without sending the song by hand.
  const before = JSON.parse(readFileSync(join(home, "Barbershop/song.json"), "utf8")).scoreSha256;
  await page.click("#tab-chord");
  await page.locator("g.syl").first().click();
  if (process.env.KEEP) await page.screenshot({ path: join(process.env.KEEP, "words.png") });
  await page.locator(".words input:focus").fill("Oh");
  await page.click("text=/^Commit measure .* and stay here$/");
  await page.click("#tab-sing");
  await page.waitForSelector("text=Let the plugin sing it to hear your changes");
  await page.click(".steps >> text=/^Sing (it again|this song)$/");
  await page.waitForSelector(".steps progress");
  assert.notEqual(JSON.parse(readFileSync(join(home, "Barbershop/song.json"), "utf8")).scoreSha256, before);
  await page.click(".steps >> text=Stop");
  await page.close();
  assert.deepEqual(problems, []);
});

test("pages are never taken from an older version, and the app says when singing could not start", { timeout: 60000 }, async () => {
  const at = "http://localhost:8772", broken = join(home, "broken");
  mkdirSync(broken, { recursive: true });
  writeFileSync(join(broken, "jsonschema.py"), "raise ImportError('made to fail')");
  const other = spawn(python, [join(root, "app/serve.py"), "--pages", join(root, "app/dist"), "--port", "8772"], { env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, "local"), PYTHONPATH: broken }, stdio: "ignore" });
  const ended = new Promise((r) => other.once("exit", r));
  try {
    for (let i = 0; i < 100 && !await fetch(`${at}/api/reader`).then((a) => a.ok, () => false); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await fetch(at)).headers.get("cache-control"), "no-cache");
    assert.deepEqual(await (await fetch(`${at}/api/app`)).json(), { build: null, singing: false, assistant: true, store: false });
    const page = await context.newPage();
    await page.goto(at);
    await page.getByText("The Synthesizer V steps could not start").waitFor({ timeout: 10000 });
    await page.click("#menu-button");
    await page.click("#menu >> text=About");
    assert.match(await page.locator("dialog").innerText(), /Synthesizer V[^]*could not start/);
    await page.click("dialog >> text=Close");
    assert.equal(await page.locator("#tab-sing").count(), 0);
    await page.close();
    assert.equal((await fetch(`${at}/api/app/stop`, { method: "POST", headers: { Origin: "http://example.com" } })).status, 403);
    assert.equal((await fetch(`${at}/api/app/stop`, { method: "POST" })).status, 204);
    assert.equal(await ended, 0, "it stops when the start script asks");
  } finally { other.kill(); }
});

test("lengths that do not add up are named before singing, and an error leads to its measure", { timeout: 120000 }, async () => {
  const files = unzipSync(readFileSync(example)), corrections = JSON.parse(strFromU8(files["corrections.json"]));
  corrections.contractVersion = "0.12";
  corrections.edits = [{ id: "e1", op: "set", noteId: "n16T", field: "duration", before: "1", after: "2", status: "applied", by: { kind: "person" } }];
  files["corrections.json"] = strToU8(JSON.stringify(corrections));
  const file = join(home, "long.barbershop");
  writeFileSync(file, zipSync(files));
  const page = await opened(file);
  await page.click("#tab-sing");
  assert.match(await page.locator(".panel").innerText(), /Measure 5: the notes of the tenor don't add up/);
  await page.click("text=Fix measure 5");
  assert.match(await page.locator(".panel").innerText(), /tenor line has 5 beats instead of 4 since the corrections/);
  for (const id of ["n13T", "n14T", "n15T"]) await page.selectOption(`#len-${id}`, "2/3");
  await page.selectOption("#len-n16T", "2");
  await page.click("text=Commit this length");
  await page.waitForFunction(() => !document.querySelector("#len-n16T"));
  await page.click("#tab-sing");
  assert.doesNotMatch(await page.locator(".panel").innerText(), /Measure 5:/);
  await page.route("**/api/vocals/handoffs?*", (r) => r.fulfill({ status: 422, json: { problem: { code: "not-singable", message: "This song can't be sung yet, because of measure 7 in the lead part.", measureId: "m7" } } }));
  await page.click("text=Send to Synth");
  await page.click("text=Go to measure 7");
  assert.match(await page.locator(".panel").innerText(), /[Mm]easure 7/);
  assert.equal(await page.locator("#tab-check").getAttribute("aria-selected"), "true");
  assert.equal(await page.locator("text=Have Claude fix it").count(), 0, "not when the notes are not to blame");
  await page.unroute("**/api/vocals/handoffs?*");
  await page.route("**/api/vocals/handoffs?*", (r) => r.fulfill({ status: 422, json: { problem: { code: "not-singable", message: "In measure 12, the baritone has 3 beats instead of 4.", measureId: "m12", cause: "lengths" } } }));
  for (const [button, sign] of [["Fix it myself", ".lengths"], ["Have Claude fix it", "#claude-measures"]]) {
    await page.click("#tab-sing");
    await page.click("text=Send to Synth");
    await page.locator("button", { hasText: button }).first().click();
    await page.waitForSelector(sign);
  }
  assert.equal(await page.inputValue("#claude-measures"), "12");
  await page.close();
});

// This one comes last, because the service keeps only the song that was sent last, and the tests above use the one in B flat.
test("a transposed song is sung again, and the tracks of both keys stay side by side", { timeout: 180000 }, async () => {
  const first = await opened(example);
  await first.evaluate(() => { localStorage.clear(); localStorage.setItem("barbershop.singWith", "program"); localStorage.setItem("barbershop.singByScript", "yes"); });
  await first.close();
  const page = await opened(join(home, "sung.barbershop"));
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForSelector("#tempo[title*=\"was sung at\"]", { state: "attached" });  // the sung tracks are loaded
  await page.click("#bar-control");
  await page.click("[aria-label='Up a half step']");
  await page.waitForSelector(".notice >> text=The sung tracks were sung in B♭ major");
  await page.click("#tab-tracks");
  await page.waitForSelector("#track-key >> text=The music is in B major now");
  await page.click(".panel >> text=Make them again");
  await page.waitForSelector("dialog >> text=The singing in this song is in B♭ major, and the music is in B major now.");
  assert.equal(await page.locator("dialog >> text=/Make the 17|again$/").count(), 0, "no tracks are made from singing in the old key");
  await page.click("dialog >> text=Close");
  await page.click("#tab-sing");
  // Where the tests with the plugin ran before, the service holds another song by now, and this one is sent as if for the first time.
  const resend = page.locator(".panel >> text=Send the song again").first();
  await resend.or(page.locator("text=Send to Synthesizer V")).first().waitFor();
  if (await resend.count()) await resend.click();
  await page.click("text=Send to Synthesizer V");
  await page.waitForSelector(".steps");
  assert.match(studio("run"), /4 tracks with \d+ notes/);
  studio("export", "TLRB");
  await page.waitForFunction(() => (document.getElementById("instrument") as HTMLSelectElement).value === "tracks", undefined, { timeout: 90000 });
  assert.equal(await page.locator("#instrument option[value=tracks]").textContent(), "Sung tracks");
  await page.click("#tab-tracks");
  await page.click(".panel >> text=Make them again");
  await page.click("dialog >> text=Make the 17 learning tracks");
  await page.waitForSelector("dialog progress");
  await page.click("dialog >> text=Close");
  await page.waitForSelector(".notice >> text=The learning tracks of this song are ready", { timeout: 90000 });
  assert.deepEqual(["Aura Lee", "Aura Lee (B major)"].map((f) => readdirSync(join(home, "Barbershop/Learning tracks", f)).filter((n) => n.endsWith(".mp3")).length), [17, 17]);
  await page.waitForFunction(() => document.querySelector<HTMLSelectElement>("#track-set")?.selectedOptions[0].textContent?.startsWith("Aura Lee (B major)"));
  assert.equal(await page.locator("#track-key").count(), 0);

  // Closing the app loses nothing in the new key either.
  await page.click("#menu-button");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#save")]), saved = join(home, "sung in B.barbershop");
  await file.saveAs(saved);
  await page.close();
  execFileSync(python, [join(root, "contract/validate.py"), saved]);
  await stop();
  await start();
  const again = await opened(saved);
  await again.click("#tab-sing");
  await again.waitForSelector(".steps");
  assert.equal(await again.locator("text=Add the singing to this song").count(), 0, "it is in the project already");
  assert.equal(await again.locator("#instrument option[value=tracks]").textContent(), "Sung tracks");
  await again.close();
});
