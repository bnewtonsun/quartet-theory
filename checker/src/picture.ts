/** Draws the pictures that Claude sees: part of a page, with the measure numbers in a strip above it. */
import type { Region } from "./layout.ts";

export interface Picture { data: string; width: number; height: number }
export type NewCanvas = (width: number, height: number) => HTMLCanvasElement;

/** Pages are drawn this wide, about 300 dots per inch. */
export const PAGE_WIDTH = 2550;
const STRIP = 44;

const inBrowser: NewCanvas = (width, height) => Object.assign(document.createElement("canvas"), { width, height });

/** `width` is how wide the part of the page becomes, in pixels. */
export function cut(page: HTMLCanvasElement, region: Region, names: Map<string, string>, width: number, newCanvas: NewCanvas = inBrowser): Picture {
  const [x, y, w, h] = [region.area[0] * page.width, region.area[1] * page.height, region.area[2] * page.width, region.area[3] * page.height];
  const scale = Math.min(2, width / w);
  const canvas = newCanvas(Math.round(w * scale), Math.round(h * scale) + STRIP), pen = canvas.getContext("2d")!;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(page, x, y, w, h, 0, STRIP, canvas.width, canvas.height - STRIP);
  pen.fillStyle = pen.strokeStyle = "#0046c8";
  pen.lineWidth = 3;
  pen.font = "bold 26px sans-serif";
  for (const p of region.places) {
    const from = (p.left * page.width - x) * scale - 12, to = (p.right * page.width - x) * scale + 12;
    pen.beginPath();
    pen.moveTo(from, STRIP); pen.lineTo(from, STRIP - 8); pen.lineTo(to, STRIP - 8); pen.lineTo(to, STRIP);
    pen.stroke();
    pen.fillText(names.get(p.measure)!, from, STRIP - 15);
  }
  return { data: canvas.toDataURL("image/png").split(",")[1], width: canvas.width, height: canvas.height };
}

/** What a picture costs to send. https://platform.claude.com/docs/en/build-with-claude/vision */
export const pictureTokens = (width: number, height: number): number => Math.min(4784, Math.ceil(width / 28) * Math.ceil(height / 28));
