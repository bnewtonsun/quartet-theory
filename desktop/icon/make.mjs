/**
 * Makes barbershop.ico and the Store's logos from two drawings: the icon in app/index.html, and small.svg,
 * which leaves out the eight keys outside the chord because they blur at the sizes of the title bar and the taskbar.
 * A new barbershop.ico makes a new Barbershop.exe, which Norton has to get to know again.
 * Usage: node desktop/icon/make.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const { chromium } = createRequire(path("../../app/package.json"))("playwright");
const full = decodeURIComponent(readFileSync(path("../../app/index.html"), "utf8").match(/href="data:image\/svg\+xml,([^"]+)"/)[1]);
const small = readFileSync(path("small.svg"), "utf8");
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage();

/** The drawing at one size, as a PNG file and as bare pixels (red, green, blue, alpha). */
async function draw(drawing, size) {
  const { png, pixels } = await page.evaluate(async ([drawing, size]) => {
    const image = new Image(size, size);
    image.src = "data:image/svg+xml," + encodeURIComponent(drawing.replace("<svg ", `<svg width="${size}" height="${size}" `));
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size }), brush = canvas.getContext("2d");
    brush.drawImage(image, 0, 0, size, size);
    return { png: canvas.toDataURL("image/png").split(",")[1], pixels: [...brush.getImageData(0, 0, size, size).data] };
  }, [drawing, size]);
  return { png: Buffer.from(png, "base64"), pixels };
}

/** A picture as older parts of Windows expect it in an .ico file: rows from the bottom up, then a mask, empty because alpha does its work. */
function bitmap(pixels, size) {
  const mask = Math.ceil(size / 32) * 4 * size, data = Buffer.alloc(40 + size * size * 4 + mask);
  data.writeUInt32LE(40, 0);
  data.writeInt32LE(size, 4);
  data.writeInt32LE(size * 2, 8);
  data.writeUInt16LE(1, 12);
  data.writeUInt16LE(32, 14);
  data.writeUInt32LE(size * size * 4 + mask, 20);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = (y * size + x) * 4, to = 40 + ((size - 1 - y) * size + x) * 4;
    [data[to], data[to + 1], data[to + 2], data[to + 3]] = [pixels[from + 2], pixels[from + 1], pixels[from], pixels[from + 3]];
  }
  return data;
}

const sizes = [16, 20, 24, 32, 48, 64, 256], pictures = [];
for (const size of sizes) {
  const { png, pixels } = await draw(size <= 32 ? small : full, size);
  pictures.push(size < 256 ? bitmap(pixels, size) : png);
}
const list = Buffer.alloc(6 + 16 * sizes.length);
list.writeUInt16LE(1, 2);
list.writeUInt16LE(sizes.length, 4);
let start = list.length;
sizes.forEach((size, i) => {
  const at = 6 + 16 * i;
  list[at] = list[at + 1] = size % 256;
  list.writeUInt16LE(1, at + 4);
  list.writeUInt16LE(32, at + 6);
  list.writeUInt32LE(pictures[i].length, at + 8);
  list.writeUInt32LE(start, at + 12);
  start += pictures[i].length;
});
writeFileSync(path("../barbershop.ico"), Buffer.concat([list, ...pictures]));

// Windows shrinks the 44 pixel logos for the taskbar, so they get the small drawing too. Song is for saved songs in a folder.
for (const [name, drawing, size] of [["Square150x150Logo", full, 150], ["Square44x44Logo", small, 44], ["Square44x44Logo.targetsize-44_altform-unplated", small, 44], ["StoreLogo", full, 50], ["Song", full, 256]])
  writeFileSync(path(`../store/${name}.png`), (await draw(drawing, size)).png);
await browser.close();
