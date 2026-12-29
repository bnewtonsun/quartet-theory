/** What Claude does with a folder of sheet music: read, correct, save, sing, make learning tracks, and rewrite, from the plugin to the files. */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { type Browser, chromium, type Page } from "playwright";
import { startPlugin } from "./plugin.ts";

const root = new URL("../..", import.meta.url).pathname, home = mkdtempSync(join(tmpdir(), "folder-")), python = process.env.PYTHON ?? "python3", address = "http://localhost:8775";
const example = join(root, "app/test/aura-lee.barbershop"), sheets = join(home, "Documents/Sheets"), inside = unzipSync(readFileSync(example));
let server: ChildProcess, plugin: ReturnType<typeof startPlugin>, browser: Browser, page: Page;
const problems: string[] = [], built = Boolean(process.env.SINGING_HOST && process.env.SINGING_PLUGIN);

interface Result { content: { type: string; text?: string }[]; isError?: boolean }
const use = async (name: string, args: object = {}): Promise<Result> => (await plugin.say("tools/call", { name, arguments: args })).result as Result;
const words = async (name: string, args: object = {}): Promise<string> => { const r = await use(name, args); assert.ok(!r.isError, r.content[0].text); return r.content[0].text!; };
const refused = async (name: string, args: object, why: RegExp): Promise<void> => { const r = await use(name, args); assert.ok(r.isError, r.content[0].text); assert.match(r.content[0].text!, why); };
/** As Claude does, waits until the app is done. */
async function finished(text: string): Promise<string> { while (text.startsWith("Still ")) text = await words("wait_for_app"); return text; }
const valid = (file: string): void => assert.match(execFileSync(python, [join(root, "contract/validate.py"), file], { encoding: "utf8" }), /^OK/);
const code = (text: string): string => /[Ss]ong code(?: is|:) (\w+)/.exec(text)![1];

before(async () => {
  mkdirSync(join(home, "Library/Application Support/Dreamtonics/Synthesizer V Studio 2/scripts"), { recursive: true });
  mkdirSync(join(sheets, "Tags"), { recursive: true });
  writeFileSync(join(sheets, "Aura Lee.pdf"), inside["original.pdf"]);
  writeFileSync(join(sheets, "letter.docx"), "private");
  copyFileSync(example, join(sheets, "Tags/Other.barbershop"));
  server = spawn(python, [join(root, "app/serve.py"), "--pages", join(root, "app/dist"), "--port", "8775"], { env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, "local") }, stdio: "ignore" });
  for (let i = 0; i < 100 && !await fetch(`${address}/api/app`).then((a) => a.ok, () => false); i++) await new Promise((r) => setTimeout(r, 100));
  plugin = startPlugin(python, join(home, "plugin"), "8775");
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => problems.push(e.message));
  // A reader that needs a moment, and gives what the real one gave for this page.
  let asked = 0;
  await page.route("**/api/reader**", (r) => {
    const { pathname } = new URL(r.request().url()), method = r.request().method();
    if (pathname === "/api/reader") return r.fulfill({ json: { contractVersion: "0.25", accepts: ["application/pdf"], maxMegabytes: 50, maxBookMegabytes: 500 } });
    if (method === "POST") { asked = 0; return r.fulfill({ status: 202, json: { id: "j", state: "waiting" } }); }
    if (method === "DELETE") return r.fulfill({ status: 204 });
    if (pathname.endsWith("score.musicxml")) return r.fulfill({ body: Buffer.from(inside["score.musicxml"]) });
    if (pathname.endsWith("songs.json")) return r.fulfill({ body: readFileSync(join(root, "contract/sample-songs.json")) });
    if (pathname.endsWith("reading.json")) return r.fulfill({ body: Buffer.from(inside["reading.json"]) });
    return r.fulfill({ json: ++asked < 3 ? { id: "j", state: "reading", page: 1, pageCount: 1 } : { id: "j", state: "done" } });
  });
  // The window is behind the Claude app all the time, where browsers let timers run only once a minute.
  await page.addInitScript(() => {
    const [once, often] = [window.setTimeout, window.setInterval];
    window.setTimeout = ((act: () => void, ms = 0) => once(act, ms < 200 ? ms : Math.max(ms, 60000))) as typeof window.setTimeout;
    window.setInterval = ((act: () => void, ms = 0) => often(act, Math.max(ms, 60000))) as typeof window.setInterval;
  });
  await page.goto(address);
});
after(async () => { await browser?.close(); plugin?.process.kill(); server?.kill(); rmSync(home, { recursive: true, force: true }); });

test("a PDF from a folder is read, compared with its page, corrected and saved beside it", { timeout: 90000 }, async () => {
  assert.match(await words("list_folder"), /Folders in it: "Documents"/);
  const list = await words("list_folder", { folder: "Documents/Sheets" });
  assert.match(list, /Music \(1\):\n- "Aura Lee.pdf"\nFolders in it: "Tags"/);
  assert.doesNotMatch(list, /letter/);
  await refused("open_song", { path: join(sheets, "letter.docx") }, /Only PDFs/);
  const about = await finished(await words("open_song", { path: join(sheets, "Aura Lee.pdf") })), song = code(about);
  assert.match(about, /^Opened\. It was read from the page now and is not saved yet[^]*Title: "Aura Lee"/);
  await refused("open_song", { path: join(sheets, "Tags/Other.barbershop") }, /not saved/);

  const doubts = await words("list_doubts"), open = Number(/^(\d+) doubtful/.exec(doubts)![1]), [, measure, note] = /^Measure (\d+), \w+: \[(\w+)\]/m.exec(doubts)!;
  await refused("confirm_notes", { song, notes: [note], reason: "x" }, /show_page first/);
  await words("show_page", { from: measure });
  const said = await use("confirm_notes", { song, notes: [note], reason: "The page shows it clearly." });
  if (!said.isError) assert.match(await words("list_doubts"), new RegExp(`^${open - 1} doubtful|settled`));
  else assert.match(said.content[0].text!, /doesn't add up/);

  const saved = await words("save_song");
  assert.match(saved, /^Saved as .*Sheets\/Aura Lee\.barbershop\.\nStill open in this song: /);
  valid(join(sheets, "Aura Lee.barbershop"));
  assert.match(await words("list_folder", { folder: sheets }), /"Aura Lee.pdf", has the song file "Aura Lee.barbershop"/);
  await refused("open_song", { path: join(sheets, "Aura Lee.pdf") }, /has a song file with its corrections/);
  // Saving again brings the same file up to date.
  const id = /Lead: \[(\w+)\]/.exec(await words("read_measures", { from: "1" }))![1];
  await words("change_song", { song, reason: "The page shows a B.", changes: [{ do: "pitch", note: id, pitch: "G3" }] });
  await words("save_song");
  assert.deepEqual(readdirSync(sheets).sort(), ["Aura Lee.barbershop", "Aura Lee.pdf", "Tags", "letter.docx"]);
  assert.match(strFromU8(unzipSync(readFileSync(join(sheets, "Aura Lee.barbershop")))["corrections.json"]), /The page shows a B/);
});

test("a song whose lines don't fill a measure is not sung", { timeout: 60000 }, async () => {
  await refused("make_learning_tracks", {}, /no singing yet/);
  // A line that doesn't fill its measure can't be sung. The page shows two half notes there.
  await refused("sing_song", {}, /Measure 12: The baritone line has 3 beats instead of 4/);
  await words("change_song", { song: code(await words("get_song")), reason: "The page shows a half note.", changes: [{ do: "length", note: "n37R", length: "2" }] });
  await words("save_song");
  await refused("sing_song", {}, built ? /No voice is chosen yet for Tenor, Lead, Baritone, Bass/ : /plugin of Synthesizer V Studio 2 was not found/);
});

test("the song is sung, and its learning tracks are made", { timeout: 240000, skip: !built && "the audio host and the stand-in plugin are not built" }, async () => {
  const voice = (name: string): object => ({ database: { name, language: "english", languageOverride: "", backendType: "SVR3", version: "201" } });
  await fetch(`${address}/api/vocals/voices/project`, { method: "POST", body: JSON.stringify({ tracks: [["Tenor", "Kevin 2"], ["Bass", "Liam"]].map(([name, v]) => ({ name, mainRef: voice(v), groups: [] })) }) });
  await refused("sing_song", {}, /No voice is chosen yet for Lead, Baritone\. The app knows these voices: Kevin 2, Liam/);
  assert.match(await finished(await words("sing_song", { voices: { tenor: "Kevin 2", lead: "Kevin 2", baritone: "Liam", bass: "Liam" } })), /^The singing is in the open song/);
  assert.match(await words("sing_song"), /has singing already/);
  await words("save_song");
  valid(join(sheets, "Aura Lee.barbershop"));
  assert.match(await finished(await words("make_learning_tracks")), /^17 learning tracks are ready in .*Learning tracks\/Aura Lee\.$/);
  assert.equal(readdirSync(join(home, "Barbershop/Learning tracks/Aura Lee")).length, 17);
});

test("a rewriting makes a new version, can be undone, and leaves the original alone", { timeout: 90000 }, async () => {
  assert.match(await words("barbershop_guide"), /REMOVING A KEY CHANGE/);
  const original = readFileSync(join(sheets, "Aura Lee.barbershop")), before = await words("read_measures", { from: "1", to: "2" }), song = code(await words("get_song"));
  await refused("rewrite_song", { song, version: "x", reason: "x", steps: [{ do: "write", measure: "1", singer: "lead", notes: [{ pitch: "F3", length: "1" }] }] }, /^Nothing was changed\. Step 1 \(write\)/);
  const made = await words("rewrite_song", { song, version: "in C", reason: "Move it up to C.", steps: [{ do: "change_key", from: "1", to: "8", key: "C major" }] });
  assert.match(made, /Made a new version called Aura Lee \(in C\)\. The song it was made from is unchanged/);
  const mine = code(made);
  assert.notEqual(mine, song);
  if (process.env.SHOTS) { await page.click("#tab-check"); await page.locator("summary", { hasText: "How this version was made" }).click(); await page.screenshot({ path: join(process.env.SHOTS, "version.png") }); }
  await words("rewrite_song", { song: mine, reason: "Bass lower.", steps: [{ do: "octave", from: "1", singers: ["bass"], octaves: -1 }] });
  assert.match(await words("check_voicing", { from: "1" }), /bass's C2 is lower than a bass usually sings/);
  const last = code(await words("get_song"));
  assert.match(await words("undo_change", { song: last, change: "v2" }), new RegExp(`Song code: ${mine}`));
  assert.match(await words("save_song"), /Sheets\/Aura Lee \(in C\)\.barbershop/);
  valid(join(sheets, "Aura Lee (in C).barbershop"));
  assert.ok(readFileSync(join(sheets, "Aura Lee.barbershop")).equals(original));
  // Corrections work on the version as on any song.
  const id = /Lead: \[(\w+)\]/.exec(await words("read_measures", { from: "1" }))![1];
  const change = /code of this change is ([\w-]+)/.exec(await words("change_song", { song: mine, reason: "A word.", changes: [{ do: "word", note: id, word: "Oh" }] }))![1];
  await refused("undo_change", { song: mine, change: "v1" }, /Corrections were made after/);
  await words("undo_change", { song: mine, change });
  await words("open_song", { path: join(sheets, "Aura Lee.barbershop"), without_saving: true });
  assert.equal(await words("read_measures", { from: "1", to: "2" }), before);
  assert.deepEqual(problems, []);
});

test("one song of a songbook is opened by its pages", { timeout: 90000 }, async () => {
  const shelf = join(home, "Documents/Books"), path = join(shelf, "Book.pdf");
  mkdirSync(shelf);
  execFileSync(python, [join(root, "reader/kit/book.py"), path]);
  const first = await use("open_song", { path, without_saving: true }), list = first.content[0].text!.startsWith("Still ") ? await use("wait_for_app") : first;
  assert.ok(list.isError);
  assert.match(list.content[0].text!, /a book with 12 pages[^]*"Sample Song", pages 2-4\n- "Sample Tag", pages 5-5\n[^]*"pages"/);
  const wrong = await use("open_song", { path, pages: "5-13", without_saving: true });
  assert.match((wrong.content[0].text!.startsWith("Still ") ? await use("wait_for_app") : wrong).content[0].text!, /has 12 pages/);
  assert.match(await finished(await words("open_song", { path, pages: "2-4", without_saving: true })), /^Opened\. It was read from the page now/);
  assert.match(await words("save_song"), /Books\/Sample Song\.barbershop/);
  valid(join(shelf, "Sample Song.barbershop"));
});
