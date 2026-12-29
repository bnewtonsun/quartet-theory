/**
 * Makes desktop/mac/icon.icns from the same two drawings as make.mjs. Icons on a Mac have an empty edge around them, a tenth on every side.
 * Usage: node desktop/icon/mac.mjs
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
const draw = async (drawing, size) => Buffer.from(await page.evaluate(async ([drawing, size]) => {
  const image = new Image(), inner = Math.round(size * 0.805);
  image.src = "data:image/svg+xml," + encodeURIComponent(drawing.replace("<svg ", `<svg width="${inner}" height="${inner}" `));
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  canvas.getContext("2d").drawImage(image, (size - inner) / 2, (size - inner) / 2, inner, inner);
  return canvas.toDataURL("image/png").split(",")[1];
}, [drawing, size]), "base64");

const parts = [];
// What each part of the file is called, and its size in pixels: https://en.wikipedia.org/wiki/Apple_Icon_Image_format
for (const [name, size] of [["ic11", 32], ["ic12", 64], ["ic07", 128], ["ic13", 256], ["ic08", 256], ["ic14", 512], ["ic09", 512], ["ic10", 1024]]) {
  const picture = await draw(size <= 64 ? small : full, size), head = Buffer.alloc(8);
  head.write(name, 0, "latin1");
  head.writeUInt32BE(picture.length + 8, 4);
  parts.push(head, picture);
}
const file = Buffer.concat(parts), head = Buffer.alloc(8);
head.write("icns", 0, "latin1");
head.writeUInt32BE(file.length + 8, 4);
writeFileSync(path("../mac/icon.icns"), Buffer.concat([head, file]));
await browser.close();
