/** Uses the installed desktop version on a real Windows PC or a real Mac as a person would.
 * It reaches the page through port 9333, which .github/workflows/desktop.yml opens on the test PC. mac.mjs holds what is done in another way on a Mac.
 * Usage, from app/ (for its Playwright): node ../desktop/test/window.mjs <Barbershop.exe or Quartet Theory.app> <folder for results> [--packaged, for the Store version] */
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";

const { chromium } = createRequire(resolve("package.json"))("playwright");
const { unzipSync, zipSync } = createRequire(resolve("package.json"))("fflate");
const [program, results] = [process.argv[2], resolve(process.argv[3])];
mkdirSync(results, { recursive: true });
const began = Date.now();
const step = (words) => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${words}`);
const mac = process.platform === "darwin" ? await import("./mac.mjs") : null, home = homedir();
const screen = mac?.screen ?? ((what, options = {}) => JSON.parse(execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", new URL("screen.ps1", import.meta.url).pathname.slice(1), "-Do", what, ...Object.entries(options).flat()], { encoding: "utf8" })));
let pictures = 0;
function picture(name) {
  const file = join(results, `${++pictures} ${name}.jpg`);
  screen("picture", { "-Text": file });
  // Printed as well, for whoever can read the log but not the results.
  console.log(`PICTURE ${name} ${readFileSync(file).toString("base64")}`);
}
const start = (file) => mac ? mac.start(program, file) : spawn(program, file ? [file] : [], { detached: true, stdio: "ignore" });
const running = (name) => mac ? mac.running(name) : execFileSync("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/NH"], { encoding: "utf8" }).includes(name);
const black = () => screen("windows").filter((w) => /ConsoleWindowClass|CASCADIA/.test(w.kind) && w.title.match(/python|barbershop|start\.ps1|ffmpeg|uv/i) || /^python/.test(w.program ?? ""));

// Playwright would otherwise take over saving files and questions, which are the window's to handle.
async function connect() {
  // Electron shows the app in a new process after its start screen. Playwright can wait forever when it connects at that very moment.
  if (mac) {
    for (let i = 0; i < 120 && !(await fetch("http://127.0.0.1:8765/api/app", { signal: AbortSignal.timeout(2000) }).catch(() => null))?.ok; i++) await pause(500);
    await pause(2000);
  }
  for (let i = 0; ; i++) {
    try { return await chromium.connectOverCDP("http://127.0.0.1:9333", { noDefaults: true }); } catch (e) { if (i === 60) throw e; await pause(1000); }
  }
}
/** The app's page, once it has started. */
async function theApp(browser, minutes) {
  let last = "";
  for (const until = Date.now() + minutes * 60000; Date.now() < until; await pause(500)) {
    const page = browser.contexts()[0].pages()[0];
    if (page?.url().startsWith("http://127.0.0.1:")) {
      page.setDefaultTimeout(15000);
      // On a Mac, screenY is the top of the window with its title bar. Everything here needs the top of the page.
      if (mac) await page.evaluate(() => { if (window.aimed) return; window.aimed = true; const top = Object.getOwnPropertyDescriptor(window, "screenY").get; Object.defineProperty(window, "screenY", { configurable: true, get: () => top.call(window) + outerHeight - innerHeight }); });
      return page;
    }
    const words = await page?.locator("#words").textContent({ timeout: 1000 }).catch(() => null);
    if (words && words !== last) { step(`it says: ${words}`); last = words; }
    if (await page?.locator("#again").isVisible().catch(() => false)) throw new Error(`Starting failed: ${await page.locator("main").innerText()}`);
  }
  throw new Error("The app did not open.");
}
async function save(page, what, target) {
  for (let i = 0; ; i++) {
    await page.click("#menu-button");
    if (what === "Save as") await page.click("#save-as");
    else if (what === "Song map") {  // it has a button of its own
      await page.keyboard.press("Escape");
      await page.click("#map-pdf");
      await page.check("#paper-legal");
      await page.click("dialog >> text=Export PDF");
    } else {
      await page.click("#export-menu summary");
      await page.locator("#export-menu button", { hasText: what }).click();
      if (what === "Clean new copy") await page.click("dialog >> text=Export PDF");  // the app asks first what to show
    }
    await pause(1000);
    // A slow PC may not be done with the file before, although it is there already. A person tries again.
    if (!/still being saved/.test(await page.locator(".notice").innerText().catch(() => ""))) break;
    if (i === 20) throw new Error("The app never finished saving the file before.");
    step("the file before is still being saved");
    await page.click(".notice >> text=Close");
  }
  const dialog = screen("dialog", target ? { "-Text": target, "-Button": "1" } : { "-Button": "2" });
  if (!target) { await pause(3000); return dialog; }  // the page hears a little later that the window was closed, and saves nothing else before
  for (let i = 0; i < 40 && !(existsSync(target) && statSync(target).size); i++) await pause(250);
  await pause(500);
  if (!existsSync(target)) {
    console.log(JSON.stringify(dialog), await page.locator(".notice").innerText().catch(() => ""));
    for (const f of ["Documents", "Downloads", "Desktop"]) console.log(f, readdirSync(join(home, f)).join(", "));
  }
  return readFileSync(target);
}
async function ended() {
  for (let i = 0; i < 60 && (running("Barbershop.exe") || running("python.exe")); i++) await pause(250);
  assert.ok(!running("Barbershop.exe"), "the window's program is still running");
  assert.ok(!running("python.exe"), "the program behind the window is still running");
}
/** Does what the Claude app does with the plugin that the app makes. */
async function claude(page, pdf) {
  const folder = join(home, "Documents", "Sheet müsic"), at = join(results, "plugin");
  mkdirSync(folder, { recursive: true });
  copyFileSync(pdf, join(folder, "Aura Lee.pdf"));
  const packed = new Uint8Array(await (await fetch("http://127.0.0.1:8765/api/assistant/plugin")).arrayBuffer());
  for (const [name, bytes] of Object.entries(unzipSync(packed))) { mkdirSync(join(at, name, ".."), { recursive: true }); writeFileSync(join(at, name), bytes); }
  const { command, args } = JSON.parse(readFileSync(join(at, ".mcp.json"), "utf8")).mcpServers["quartet-theory"];
  console.log(`The plugin starts ${command}`);
  if (process.argv.includes("--packaged")) assert.match(command, /\\WindowsApps\\quartet-theory-claude\.exe$/);
  const plugin = spawn(command, args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", at)), { stdio: ["pipe", "pipe", "inherit"] }), waiting = new Map();
  createInterface({ input: plugin.stdout }).on("line", (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  let count = 0;
  const use = async (name, args = {}) => {
    const { result } = await new Promise((done) => { waiting.set(++count, done); plugin.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: count, method: "tools/call", params: { name, arguments: args } })}\n`); });
    assert.ok(result && !result.isError, `${name}: ${JSON.stringify(result)}`);
    return result.content[0].text;
  };
  const songCode = (text) => /[Ss]ong code(?: is|:) (\w+)/.exec(text)[1];
  // Claude can start the plugin more than once, for a chat and for its other parts.
  const second = spawn(command, args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", at)), { stdio: ["pipe", "pipe", "inherit"] });
  second.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } })}\n`);
  const [greeting] = await once(createInterface({ input: second.stdout }), "line", { signal: AbortSignal.timeout(30000) });
  assert.equal(JSON.parse(greeting).result.serverInfo.name, "quartet-theory");
  try {
    console.log(`The Claude app: ${JSON.stringify(await (await fetch("http://127.0.0.1:8765/api/assistant/claude")).json())}`);
    assert.match(await use("list_folder", { folder: "Documents" }), /Sheet müsic/);
    assert.match(await use("list_folder", { folder }), /- "Aura Lee.pdf"/);
    let about = await use("open_song", { path: join(folder, "Aura Lee.pdf") });
    while (about.startsWith("Still ")) about = await use("wait_for_app");
    assert.match(about, /Title: "Aura Lee"/);
    await use("show_page", { from: "1" });
    const note = /Lead: \[(\w+)\]/.exec(await use("read_measures", { from: "1" }))[1];
    await use("change_song", { song: songCode(about), reason: "A test.", changes: [{ do: "word", note, word: "Oh" }] });
    for (let i = 0; i < 2; i++) assert.match(await use("save_song"), /Saved as .*Sheet müsic[\\/]Aura Lee\.barbershop/);
    const made = await use("rewrite_song", { song: songCode(await use("get_song")), version: "in C", reason: "A test.", steps: [{ do: "change_key", from: "1", to: "8", key: "C major" }] });
    assert.match(made, /The song it was made from is unchanged/);
    await page.click("#tab-check");
    picture("a version made by Claude");
    await use("save_song");
    assert.deepEqual(readdirSync(folder).sort(), ["Aura Lee (in C).barbershop", "Aura Lee.barbershop", "Aura Lee.pdf"]);
  } finally { plugin.kill(); second.kill(); }
}

function packSample(song) {
  const sample = join("..", "contract", "sample-project"), files = readdirSync(sample, { recursive: true }).filter((name) => statSync(join(sample, name)).isFile());
  // Git gives text files on Windows other line ends, and then the project's checksums no longer fit.
  const content = (file) => new Uint8Array(/\.wav$/.test(file) ? readFileSync(file) : Buffer.from(readFileSync(file, "utf8").replaceAll("\r\n", "\n")));
  writeFileSync(song, zipSync(Object.fromEntries(files.map((name) => [name.replaceAll("\\", "/"), content(join(sample, name))]))));
}

/** Slows down and repeats a sung song, moves it to another key, and uses the Notes tab and the song map. */
async function practice(page) {
  const song = join(results, "Sample.barbershop");
  packSample(song);
  await page.setInputFiles("input[type=file]", song);
  await page.waitForSelector("g.note .degree");
  const value = (id) => page.$eval(id, (e) => Number(e.value));
  const tempo = (to) => page.$eval("#tempo", (e, v) => { e.value = String(v); e.dispatchEvent(new Event("input")); e.dispatchEvent(new Event("change")); }, to);
  await page.click("#bar-hear");
  await page.selectOption("#instrument", "tracks");
  await page.waitForSelector("#tempo[title*='was sung at']", { state: "attached" });
  await tempo(40);
  await page.click(".play");
  await page.waitForFunction(() => Number(document.getElementById("position").value) > 1, null, { timeout: 60000 });
  picture("sung tracks at half their tempo");
  await page.click(".play");
  await page.click("#bar-control");
  await page.click("#loop");
  await page.selectOption("#loop-from", { index: 1 });
  await page.selectOption("#loop-to", { index: 1 });
  await page.selectOption("#loop-speed", { label: "10% faster each time" });
  await tempo(68);
  await page.click(".play");
  await page.waitForFunction(() => document.getElementById("tempo").value === "80", null, { timeout: 60000 });
  await page.click(".play");
  await page.click("#loop");
  step(`sung tracks play slowly, and measures repeat up to a tempo of ${await value("#tempo")}`);

  await page.setInputFiles("input[type=file]", "../app/test/aura-lee.barbershop");
  await page.waitForFunction(() => document.querySelector("#transposed")?.textContent === "B♭ major");
  await page.click("[aria-label='Up a half step']");
  await page.click("[aria-label='Up a half step']");
  await page.waitForFunction(() => document.querySelector(".credits")?.textContent?.includes("C major, transposed up 2 half steps from B♭ major"));
  picture("transposed");
  assert.match((await save(page, "MusicXML", join(results, "In C.musicxml"))).toString(), /<fifths>0<\/fifths>/);
  await page.click("#tab-notes");
  await page.click("#notes-L");
  await page.fill("#note-text", "Bréathe here");
  await page.click(".add-note .strong");
  await page.waitForSelector(".own .go");
  picture("the Notes tab");
  await page.click("#song-map");
  await page.waitForSelector(".map-plot");
  await pause(1000);
  const line = () => page.getAttribute(".map-plot path.story", "d");
  assert.ok(!await line());
  const places = await page.evaluate(() => {
    const at = document.querySelector(".map-plot").getBoundingClientRect();
    return [[0.1, 0.8], [0.4, 0.4], [0.7, 0.7]].map(([x, y]) => [(screenX + at.x + at.width * x) * devicePixelRatio, (screenY + at.y + at.height * y) * devicePixelRatio].map(Math.round)).flat().join(" ");
  });
  const finger = screen("finger", { "-Text": places });
  await pause(1000);
  picture("a line drawn with a finger");
  assert.equal(finger.fault, 0, "the computer did not take the finger");
  const drawn = await line();
  assert.ok(drawn?.length > 200, `no line was drawn: ${drawn}`);
  // The finger pulls the handle over the melody down, which takes space from it. On this small screen the one over the words is out of sight.
  const melody = () => page.$eval(".map-melody", (e) => e.getBoundingClientRect().height), usual = await melody();
  const pull = await page.$eval('.map-handle[aria-label="Space for the melody"]', (e) => {
    const r = e.getBoundingClientRect(), x = (screenX + r.x + r.width / 2) * devicePixelRatio, y = (screenY + r.y + r.height / 2) * devicePixelRatio;
    return [x, y, x, y + 25 * devicePixelRatio].map(Math.round).join(" ");
  });
  assert.equal(screen("finger", { "-Text": pull }).fault, 0, "the computer did not take the finger");
  await pause(500);
  picture("a band sized with a finger");
  assert.ok(await melody() < usual - 10, `the finger did not size the band: ${usual}, then ${await melody()}`);
  step("a finger sizes a band of the song map");
  const kept = unzipSync(await save(page, "Save as", join(results, "With a map.barbershop")));
  assert.ok(kept["viewer/plan.json"] && kept["viewer/notes.json"], Object.keys(kept).join(", "));
  assert.match(Buffer.from(kept["viewer/notes.json"]).toString("utf8"), /Bréathe here/);
  assert.equal((await save(page, "Song map", join(results, "Song map.pdf"))).subarray(0, 4).toString(), "%PDF");
  step("the song map is saved as a PDF");
  await page.click("#song-map");
  step("a song is transposed, and its notes and a line drawn with a finger are saved");
}

/** Changes the open song and saves it with Save, which must not ask for a name but for a permission at most. */
async function saves(page, file) {
  const before = readFileSync(file), shown = await page.textContent("#transposed");
  await page.click("#bar-control");
  await page.click("[aria-label='Up a half step']");
  await page.waitForFunction((was) => document.querySelector("#transposed").textContent !== was, shown);
  await page.click("#menu-button");
  await page.click("#save");
  const saved = page.waitForFunction(() => /^Saved in /.test(document.querySelector(".notice:not([hidden]) span")?.textContent ?? ""), null, { timeout: 60000 }), asked = mac ? { pressed: null } : await allow(page);
  await saved;
  await pause(500);
  const transpose = (bytes) => JSON.parse(Buffer.from(unzipSync(bytes)["corrections.json"]).toString("utf8")).transpose ?? 0;
  const [was, now] = [transpose(before), transpose(readFileSync(file))];
  assert.equal(now, was + 1);
  assert.deepEqual(readdirSync(join(file, "..")).filter((name) => /\.(new|crswap|tmp)$/.test(name)), []);
  step(`Save changed the same file, ${asked.pressed ? `after a question answered with "${asked.pressed}"` : "without a question"}`);
}
/** Allows the app to change a file, if it asks. */
async function allow(page) {
  await pause(1500);
  if (await page.locator(".notice:not([hidden]) span", { hasText: /^Saved in / }).count()) return { pressed: null };
  picture("may the app change the file");
  return screen("allow");
}

/** Finds the songs in a book. Its pages hold no notes, so none is opened. */
async function songbook(page) {
  const book = join(results, "A bóok.pdf");
  execFileSync("python", ["../reader/kit/book.py", book]);
  await page.setInputFiles("input[type=file]", book);
  await page.waitForSelector("dialog.book", { timeout: 120000 });
  assert.deepEqual(await page.locator(".book-songs button span").allTextContents(), ["River Song", "Lantern Street", "The Quiet Evening", "Little Tag", "Other Tag", "Homeward (Reprise)"]);
  assert.equal(await page.locator(".book button.strong").textContent(), "Open these 2 pages");
  picture("a songbook");
  await page.click(".book >> text=Cancel");
  await page.waitForSelector("dialog.book", { state: "detached" });
  step("the songs in a book are found");
}

/** A sound file in which these notes are heard as plain tones with overtones, after some seconds of silence. */
function sung(notes, before) {
  const rate = 11025, sound = new Float32Array(Math.ceil((before + Math.max(...notes.map((n) => n.start + n.length)) + 1) * rate));
  for (const { midi, start, length } of notes) {
    const turn = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) / rate, first = Math.round((before + start) * rate), count = Math.round(length * 0.95 * rate);
    for (let i = 0; i < count; i++) for (const k of [1, 2, 3]) sound[first + i] += Math.sin(turn * k * i) / k * 0.1 * Math.min(1, i / 200, (count - i) / 200);
  }
  const file = Buffer.alloc(44 + sound.length * 2);
  file.write("RIFF", 0); file.writeUInt32LE(36 + sound.length * 2, 4); file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34); file.write("data", 36); file.writeUInt32LE(sound.length * 2, 40);
  sound.forEach((x, i) => file.writeInt16LE(Math.round(x * 32767), 44 + i * 2));
  return file;
}

try {
  start();
  let browser = await connect(), page = await theApp(browser, 5);
  await page.waitForSelector(".welcome");
  step("the app is open");
  assert.deepEqual(black(), []);
  picture("start screen");

  await page.setInputFiles("input[type=file]", "../app/test/aura-lee.barbershop");
  await page.waitForSelector("g.note .degree");
  await page.click("[aria-label=Play]");
  await page.waitForSelector("[aria-label=Pause]");
  await pause(1500);
  await page.click("[aria-label=Pause]");
  picture("a song");
  await page.click("#menu-button");
  await page.click("#menu >> text=User guide");
  await page.fill("#guide-search", "pitch pipe");
  await page.waitForSelector("dialog.guide .entry:visible >> text=Find your first note from the pitch pipe");
  picture("the user guide");
  await page.click("dialog.guide form button");
  await page.click("#menu-button");
  await page.click("#menu >> text=About");
  await page.waitForSelector("dialog >> text=Report a problem");
  assert.equal(await page.locator("dialog >> text=Rate and review in the Store").count(), process.argv.includes("--packaged") ? 1 : 0);
  await page.click("dialog >> text=Copy the address");
  await page.waitForSelector("dialog >> text=Copied.");
  const copied = (mac ? execFileSync("pbpaste") : execFileSync("powershell", ["-NoProfile", "-Command", "Get-Clipboard"])).toString().trim();
  assert.equal(copied, "QuartetTheoryApp@gmail.com");
  picture("about");
  await page.click("dialog >> text=Close");
  step("the user guide and About open");
  const pdf = join(results, "Aura Lee.pdf"), project = join(results, "Aura Lee saved.barbershop");
  await save(page, "Save as");  // and the person closes the window for saving
  const saved = await save(page, "Save as", project);
  assert.ok(unzipSync(saved)["score.musicxml"]);
  writeFileSync(pdf, unzipSync(saved)["original.pdf"]);
  assert.equal((await save(page, "Clean new copy", join(results, "Clean.pdf"))).subarray(0, 4).toString(), "%PDF");
  step("files are saved where the person chose");
  await saves(page, project);

  // A track that the person already has, in the usual folder, and another folder to choose in the settings.
  const usual = join(home, "Barbershop", "Learning tracks"), other = join(home, "Music", "More tracks");
  for (const folder of [join(usual, "Aura Lee"), other]) mkdirSync(folder, { recursive: true });
  copyFileSync("../viewer/assets/pipe/69.mp3", join(usual, "Aura Lee", "Aura Lee - Bari-Left.mp3"));
  await page.click("#tab-tracks");
  const looked = () => page.waitForResponse((r) => r.url().endsWith("/timing"));
  let timing = looked();
  await page.click(".cell[aria-label='Bari left']");
  await page.waitForSelector("[aria-label='Pause the track']");
  const asked = await timing;
  assert.equal((await asked.json()).follows, false);  // a pitch pipe is not the song
  writeFileSync(join(usual, "Aura Lee", "Aura Lee - Full-Mix.wav"), sung(JSON.parse(asked.request().postData()).notes, 3));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  timing = looked();
  await page.click(".whole");
  assert.equal((await (await timing).json()).follows, true);
  await page.click("text=Original page");
  await page.waitForSelector(".sheet .sung", { state: "attached" });
  await page.waitForSelector(".leaf .moment", { state: "attached" });
  picture("a learning track plays");
  await page.click("#track-play");
  const looks = () => page.evaluate(() => {
    const at = document.querySelector(".page-view").getBoundingClientRect(), ratio = devicePixelRatio;
    return { size: document.querySelector("[aria-label='Fit the original page to the width']").textContent, ratio, turns: window.turns, at: `${Math.round((screenX + at.x + at.width / 2) * ratio)} ${Math.round((screenY + at.y + at.height / 3) * ratio)}` };
  });
  await page.evaluate(() => { window.turns = []; addEventListener("wheel", (e) => window.turns.push([e.ctrlKey, e.deltaY, e.clientX, e.clientY]), { capture: true, passive: true }); });
  const small = await looks(), wheel = screen("wheel", { "-Text": small.at });
  await pause(1000);
  const large = await looks();
  console.log(JSON.stringify({ small, wheel, large }));
  picture("the original page enlarged with the wheel");
  assert.equal(large.ratio, small.ratio, "the whole window was enlarged");
  assert.notEqual(large.size, small.size);
  await page.click("[aria-label='Fit the original page to the width']");
  step(`Ctrl and the mouse wheel enlarge only the original page, from ${small.size} to ${large.size}`);
  // Over the music they change its size, and elsewhere nothing. The window as a whole never changes.
  const over = (selector) => page.evaluate((s) => { const at = document.querySelector(s).getBoundingClientRect(); return `${Math.round((screenX + at.x + at.width / 2) * devicePixelRatio)} ${Math.round((screenY + at.y + Math.min(at.height, 300) / 2) * devicePixelRatio)}`; }, selector);
  const music = () => page.evaluate(() => ({ note: document.querySelector(".sheet g.notehead").getBoundingClientRect().height, ratio: devicePixelRatio }));
  const plain = await music();
  for (const part of [".panel", ".transport"]) {
    screen("wheel", { "-Text": await over(part) });
    await pause(1000);
    assert.deepEqual(await music(), plain, `something was enlarged from ${part}`);
  }
  screen("wheel", { "-Text": await over(".sheet") });
  await pause(2000);
  const grown = await music();
  picture("the music enlarged with the wheel");
  assert.equal(grown.ratio, plain.ratio, "the whole window was enlarged");
  assert.ok(grown.note > plain.note * 1.2, `the music did not grow: ${plain.note} to ${grown.note}`);
  step("Ctrl and the mouse wheel enlarge the music, and never the window");
  await page.click("text=Original page");
  step("the music lights up while a learning track plays");
  await page.click("#menu-button");
  await page.click("#menu >> text=Settings");
  await page.click("#track-folders >> text=Change");
  await page.waitForSelector(".browse .folders button");
  const places = await page.locator(".browse .row button").allInnerTexts();
  const drive = mac ? /^Macintosh HD/ : /^C:/;
  assert.ok(places.some((name) => drive.test(name)), `no drive among: ${places}`);
  await page.click(`.browse .row >> text=${drive}`);
  await page.waitForSelector(`.browse .folders >> text=${mac ? "Applications" : "Windows"}`);
  await page.locator(".browse .row button", { hasText: "Music" }).click();
  await page.click(".browse .folders >> text=More tracks");
  await page.waitForFunction((want) => document.getElementById("folder-path").value === want, other);
  picture("choosing a folder for learning tracks");
  await page.click("text=Use this folder");
  await page.waitForFunction((want) => document.getElementById("track-folder")?.textContent === want, other);
  await page.click(".ask >> text=Done");
  await page.waitForSelector(".cell[aria-label='Bari left']");  // the old folder is still looked in
  step("a learning track is found and played, and their folder can be changed");
  await page.click("#tab-first");
  await pause(1500);
  picture("first pitch");
  await page.click("#tab-chord");

  const files = mac ? "Finder" : "explorer";
  assert.equal(screen("front").program, mac ? "Quartet Theory" : "Barbershop");
  assert.ok(await page.evaluate(() => fetch("/api/vocals/open/scripts", { method: "POST" }).then((a) => a.ok)));
  let front;
  for (let i = 0; i < 20 && (front = screen("front").program) !== files; i++) await pause(500);
  picture("a folder opened from the app");
  assert.equal(front, files, "the folder opened behind the window");
  step("a folder that the app opens comes to the front");
  if (process.argv.includes("--packaged")) {
    // The test computers may have no Store, so this only tells what happened. Once, Windows never answered.
    const answer = await page.evaluate(() => fetch("/api/vocals/open/review", { method: "POST", signal: AbortSignal.timeout(20000) }).then((a) => a.status, (e) => e.message));
    await pause(8000);
    step(`the link for reviews answered ${answer}, and ${screen("front").program} is in front`);
    picture("the link for reviews");
    // Without a Store, Windows asks which program should open the link.
    for (const name of ["WinStore.App.exe", "OpenWith.exe"]) if (running(name)) execFileSync("taskkill", ["/F", "/IM", name]);
  }

  await page.evaluate(() => localStorage.setItem("barbershop.trial", "kept"));
  start(pdf);  // as if opened from a folder while the app is running
  await page.waitForSelector("dialog >> text=Reading Aura Lee.pdf");
  await pause(3000);
  assert.deepEqual(black(), []);
  picture("reading a PDF");
  await page.waitForFunction(() => !document.querySelector("dialog") && document.querySelector("g.note .degree"), null, { timeout: 400000 });
  step("a PDF was read");

  await page.mouse.click(700, 300);
  await browser.close();  // lets go of the page, which stays open
  screen("close");
  const question = screen("dialog", { "-Button": "2" });
  assert.match(question.words, /not saved/);
  await pause(1000);
  assert.ok(running("Barbershop.exe"));
  browser = await connect();
  page = await theApp(browser, 1);
  assert.ok(await page.locator("g.note .degree").count(), "the song is gone after choosing to stay");
  await browser.close();
  step("closing asks about changes that are not saved, and staying keeps the song");
  screen("close");
  screen("dialog", { "-Button": "1" });
  await ended();
  step("closing ends everything");

  const icon = screen("icon", { "-Text": project });
  assert.ok(icon.red > 0.4, `a saved song does not have the app's icon: ${icon.red}`);
  screen("open", { "-Text": project });
  browser = await connect();
  page = await theApp(browser, 1);
  await page.waitForSelector("g.note .degree");
  const title = await page.title(), sample = join(results, "Sample.barbershop");
  packSample(sample);
  screen("open", { "-Text": sample });
  await page.waitForFunction((before) => document.title !== before, title);
  await saves(page, sample);
  await page.click("#menu-button");
  await page.click("#menu >> text=Open");
  screen("dialog", { "-Text": project, "-Button": "1" });
  await page.waitForFunction((before) => document.title === before, title);
  await pause(1000);
  await saves(page, project);
  step(`a saved song has the app's icon, and a double-click opens it, also while the app runs: ${title}, then ${await page.title()}`);
  assert.equal(await page.evaluate(() => localStorage.getItem("barbershop.trial")), "kept");
  step("a project opened from a folder starts the app with it, and settings are kept");
  const otherView = async () => { await page.click("#menu-button"); await page.click("#view-entry"); };
  await otherView();
  await page.waitForSelector(".simple .sheet .my-part");
  await page.selectOption("#i-sing", "B");
  await page.waitForFunction(() => document.querySelector(".sheet .my-part")?.id.endsWith("B"));
  picture("the simple view");
  await otherView();
  await page.waitForSelector("g.note .degree");
  assert.equal(await page.locator(".simple").count(), 0);
  step("the simple view follows one part, and everything comes back");
  await page.locator("g.syl").first().click();
  await page.getByRole("button", { name: "All together" }).click();
  await page.locator(".words input").first().fill("Slowly");
  await page.getByText(/^Commit these words for all in measure/).click();
  await page.waitForFunction(() => document.querySelector("g.syl")?.textContent.trim() === "Slowly");
  assert.match(await page.locator(".said").innerText(), /all singers sing one line of words/);
  picture("one line of words for all singers");
  step("words typed once are sung by all singers");
  await page.click("#song-details");
  await page.click("#details-notes");
  await page.click("#notes-heading");
  await page.keyboard.type("Our plan");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Start ");
  await page.click("#notes-bold");
  await page.keyboard.type("softly");
  await page.click("#notes-bold");
  await page.keyboard.type(" and grow.");
  await page.keyboard.press("Enter");
  await page.click("#notes-list");
  await page.keyboard.type("Breathe together");
  assert.deepEqual(await page.locator("#details-notes").evaluate((box) => ["h3", "b, strong", "li"].map((s) => box.querySelector(s)?.textContent)), ["Our plan", "softly", "Breathe together"]);
  picture("notes about the song");
  await page.click("#details-tab-swing");
  await page.click("#swing-play");
  await page.waitForSelector(".swing-now[visibility=visible]", { state: "attached" });
  await pause(1500);
  assert.equal(await page.textContent("#swing-play"), "Stop");
  picture("the pattern of the swing plays");
  await page.click("#swing-play");
  assert.equal(await page.textContent("#swing-play"), "Play the pattern");
  await page.locator("dialog.details button", { hasText: /^Commit/ }).click();
  await page.waitForSelector("dialog.details", { state: "detached" });
  step("notes about the song take headings, bold words and lists, and the swing can be heard");
  if (mac) mac.kill(); else execFileSync("taskkill", ["/F", "/IM", "Barbershop.exe"]);
  await ended();
  step("nothing is left behind when the window's program is ended by force");

  start();
  browser = await connect();
  page = await theApp(browser, 1);
  await page.waitForSelector(".welcome");
  // Up to 0.23, Ctrl and the wheel could enlarge the whole window. Whoever left it like that has to get the normal size back.
  // On a Mac there never was a way to do that.
  const normal = await page.evaluate(() => devicePixelRatio);
  if (!mac) {
    await page.evaluate(() => { WheelEvent.prototype.preventDefault = () => {}; });
    screen("wheel", { "-Text": await over("body") });
    await pause(1000);
    const enlarged = await page.evaluate(() => devicePixelRatio);
    console.log(JSON.stringify({ normal, enlarged }));
    assert.ok(enlarged > normal, "the window was not enlarged, so this shows nothing");
  }
  screen("close");
  await ended();
  step("without changes, the app closes at once");

  start();
  browser = await connect();
  page = await theApp(browser, 1);
  assert.equal(await page.evaluate(() => devicePixelRatio), normal, "the window is still enlarged after a new start");
  step("a window that was enlarged opens at its normal size");
  await page.waitForSelector(".welcome");
  await claude(page, pdf);
  step("the plugin for the Claude app works through a folder and rewrites a song");
  screen("close");
  await ended();

  start();
  browser = await connect();
  page = await theApp(browser, 1);
  await page.waitForSelector(".welcome");
  await songbook(page);
  await practice(page);
  screen("close");
  await ended();

  // The Store version keeps its Python to itself, so nothing else can be started with it.
  if (!process.argv.includes("--packaged")) {
    // A copy that runs already, such as the ZIP version.
    const app = mac ? join(mac.files(program), "app") : join(program, "..", "app");
    spawn(mac ? mac.python(program) : join(program, "../python/python.exe"), [join(app, "serve.py"), "--pages", join(app, "dist")], { stdio: "ignore" });
    for (let i = 0; i < 60 && !(await fetch("http://127.0.0.1:8765/api/app").catch(() => null)); i++) await pause(500);
    start();
    browser = await connect();
    assert.match(screen("dialog", { "-Button": "2" }).words, /Another copy of the app is still running/);
    const window = browser.contexts()[0].pages()[0];
    await window.locator("#words", { hasText: "Another copy of the app is still open" }).waitFor({ timeout: 15000 });
    assert.ok((await fetch("http://127.0.0.1:8765/api/app")).ok, "the other copy was closed without permission");
    await window.click("#again");
    screen("dialog", { "-Button": "1" });
    page = await theApp(browser, 1);
    await page.waitForSelector(".welcome");
    screen("close");
    await ended();
    step("a copy that runs already is closed only after a yes");
  }
} catch (error) {
  console.log(JSON.stringify(screen("windows")));
  picture("when it went wrong");
  throw error;
}
process.exit(0);
