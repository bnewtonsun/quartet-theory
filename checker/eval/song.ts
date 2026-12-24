/** Loads a folder with score.musicxml, reading.json, perhaps corrections.json, and the pages as page1.png, page2.png and so on. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Song } from "../src/index.ts";
import type { NewCanvas } from "../src/picture.ts";

export const newCanvas = createCanvas as unknown as NewCanvas;

export function loadSong(folder: string): Song {
  const read = (name: string): string => readFileSync(join(folder, name), "utf8");
  return {
    xml: read("score.musicxml"), reading: JSON.parse(read("reading.json")), edits: existsSync(join(folder, "corrections.json")) ? JSON.parse(read("corrections.json")).edits : [],
    async page(number, width) {
      const image = await loadImage(join(folder, `page${number}.png`)), page = newCanvas(width, Math.round((image.height * width) / image.width));
      page.getContext("2d")!.drawImage(image as unknown as HTMLCanvasElement, 0, 0, page.width, page.height);
      return page;
    },
  };
}
