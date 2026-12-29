/**
 * Takes the pictures for the Store page. The song has to be in the public domain, and arranged by a person.
 * Those of 0.21 show "Soldier's Farewell" by Johanna Kinkel from "College Songs", compiled by Henry Randall Waite, Boston 1887.
 * Usage, after `npx vite build` in app/: node ../desktop/store/pictures.mjs <new folder> <the song, a .barbershop file> [a folder with its learning tracks]
 */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../../app/", import.meta.url));
const { chromium } = createRequire(join(app, "package.json"))("playwright");
const target = resolve(process.argv[2]), song = resolve(process.argv[3]), tracks = process.argv[4], home = mkdtempSync(join(tmpdir(), "pictures-")), port = 8791;
mkdirSync(target);
if (tracks) cpSync(tracks, join(home, "Barbershop/Learning tracks", basename(song, ".barbershop")), { recursive: true });
const service = spawn("python3", ["serve.py", "--pages", "dist", "--port", String(port)], { cwd: app, env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, "data") }, stdio: "ignore" });
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
try {
  // 1920 x 1080 pixels, with words large enough for the small pictures in the Store.
  const page = await browser.newPage({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 });
  const captions = [];
  const picture = async (name, caption) => {
    await page.waitForTimeout(1200);
    captions.push(`${captions.length + 1} ${name}.png\n${caption}\n`);
    await page.screenshot({ path: join(target, `${captions.length} ${name}.png`) });
  };
  for (let i = 0; ; i++) try { await page.goto(`http://localhost:${port}`); break; } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 200)); }
  await page.setInputFiles("input[type=file]", song);
  await page.waitForSelector("g.note .degree");
  await page.locator("g.note .notehead").nth(8).click();
  await picture("chord", "Every chord named, with each singer's place in it.");
  await page.click("text=Original page");
  await picture("original page", "Your score beside the page it came from.");
  await page.click("text=Original page");
  await page.click("#tab-first");
  await picture("first pitch", "Practice finding your first note from the pitch pipe.");
  if (tracks) {
    await page.click("#tab-tracks");
    await page.click("text=Original page");
    const place = page.waitForResponse((r) => r.url().endsWith("/timing"));
    await page.click(".whole");
    await place;
    await page.waitForTimeout(6000);
    await page.click("#track-play");
    await picture("learning tracks", "Play your learning tracks, and follow the words as they are sung.");
    await page.click("text=Original page");
  }
  await page.click("#tab-notes");
  await page.click(".ways >> text=Bass");
  await page.fill("#panel-body textarea", "Softer here, so that the melody leads.");
  await picture("notes", "The range of each part, and room for your own notes.");
  await page.click("#song-map");
  await page.waitForSelector(".map-plot");
  const plot = await page.locator(".map-plot").boundingBox();
  const rise = Array.from({ length: 41 }, (_, i) => [i / 40, 0.86 - 0.36 * Math.exp(-(((i - 27) / 7) ** 2)) - 0.06 * Math.sin(i / 3)]);
  const wide = Math.min(plot.width, 1536 - plot.x - 60);
  for (const [i, [x, y]] of rise.entries()) {
    await page.mouse.move(plot.x + 10 + (wide - 20) * x, plot.y + plot.height * y);
    if (!i) await page.mouse.down();
  }
  await page.mouse.up();
  await picture("song map", "Draw how the feeling of the song rises and falls, and plan how you will sing it.");
  await page.click("#song-map");
  await page.click("#tab-check");
  await picture("check", "The app marks the notes it is unsure of, and you decide.");
  writeFileSync(join(target, "captions.txt"), captions.join("\n"));

  // The app's icon, which is drawn in index.html, in the size that the Store asks for.
  const drawing = decodeURIComponent(readFileSync(join(app, "index.html"), "utf8").match(/href="data:image\/svg\+xml,([^"]+)"/)[1]);
  const icon = await browser.newPage({ viewport: { width: 300, height: 300 } });
  await icon.setContent(`<style>body { margin: 0 } svg { display: block }</style>${drawing.replace("<svg ", '<svg width="300" height="300" ')}`);
  await icon.screenshot({ path: join(target, "icon 300 x 300.png"), omitBackground: true });
} finally {
  await browser.close();
  service.kill();
  rmSync(home, { recursive: true, force: true });
}
