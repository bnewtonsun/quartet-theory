/** Shows pages of the original PDF. */
import type { Box } from "./contract.ts";
import type { Piece } from "./printed.ts";
import { pageType } from "./project.ts";

type Pdf = Awaited<ReturnType<typeof import("pdfjs-dist").getDocument>["promise"]>;

/** A picture of a page becomes a PDF of one page, so that both can be shown and written on in the same way. */
export async function asPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const type = pageType(bytes);
  if (type === "application/pdf" || !type) return bytes;
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  const pdf = await PDFDocument.create();
  const image = type === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  const width = 612, height = (width * image.height) / image.width;
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  return pdf.save();
}

export class Pages {
  private readonly drawn = new Map<string, Promise<HTMLCanvasElement>>();
  private readonly pdf: Pdf;
  private constructor(pdf: Pdf) { this.pdf = pdf; }

  /** `assets` is where the host serves the wasm and standard_fonts folders of pdfjs-dist, which some scans need. */
  static async open(bytes: Uint8Array, assets: string): Promise<Pages> {
    const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    // pdf.js takes over the bytes it is given, and the app still needs them for saving.
    return new Pages(await pdfjs.getDocument({ data: (await asPdf(bytes)).slice(), wasmUrl: `${assets}wasm/`, standardFontDataUrl: `${assets}standard_fonts/` }).promise);
  }

  get count(): number { return this.pdf.numPages; }

  /** Gives the memory back. Nothing can be drawn afterwards. */
  close(): void { void this.pdf.loadingTask.destroy(); }

  page(number: number, width: number): Promise<HTMLCanvasElement> {
    const key = `${number}/${width}`;
    let found = this.drawn.get(key);
    if (!found) {
      // A very sharp page takes much memory, so only the last one is kept.
      if (width > 1700) for (const old of this.drawn.keys()) if (Number(old.split("/")[1]) > 1700) this.drawn.delete(old);
      found = (async () => {
        const page = await this.pdf.getPage(number);
        const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        // While the window is hidden, as behind the Claude app, only drawing for print goes on.
        await page.render({ canvas, viewport, ...(document.hidden ? { intent: "print" } : {}) }).promise;
        return canvas;
      })();
      found.catch(() => this.drawn.delete(key));
      this.drawn.set(key, found);
      if (this.drawn.size > 6) this.drawn.delete(this.drawn.keys().next().value!);
    }
    return found;
  }

  /** The height of a page divided by its width. */
  async shape(number: number): Promise<number> { const { width, height } = (await this.pdf.getPage(number)).getViewport({ scale: 1 }); return height / width; }

  /** The text that the PDF itself holds for a page. A scan has none, or only what some program recognized. */
  async pieces(number: number): Promise<Piece[]> {
    const page = await this.pdf.getPage(number), view = page.getViewport({ scale: 1 }), [a, b, c, d, e, f] = view.transform;
    return (await page.getTextContent()).items.flatMap((item) => {
      if (!("str" in item) || !item.str.trim()) return [];
      const [, , up, over, x, y] = item.transform as number[], size = Math.hypot(up, over), [left, base] = [a * x + c * y + e, b * x + d * y + f];
      return [{ text: item.str, box: [left / view.width, (base - 0.92 * size) / view.height, item.width / view.width, (1.15 * size) / view.height] as Box }];
    });
  }

  /** Part of a page, enlarged, with rings around the notes in question. */
  async crop(number: number, area: Box, rings: Box[]): Promise<HTMLCanvasElement> {
    const page = await this.page(number, 1700);
    const [x, y, w, h] = [area[0] * page.width, area[1] * page.height, area[2] * page.width, area[3] * page.height];
    const scale = Math.max(1, Math.min(3, 900 / w));
    const out = document.createElement("canvas");
    out.width = Math.round(w * scale);
    out.height = Math.round(h * scale);
    const pen = out.getContext("2d")!;
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, out.width, out.height);
    pen.drawImage(page, x, y, w, h, 0, 0, out.width, out.height);
    pen.strokeStyle = "#d97a00";
    pen.lineWidth = 4;
    for (const [bx, by, bw, bh] of rings) {
      pen.beginPath();
      pen.ellipse(((bx + bw / 2) * page.width - x) * scale, ((by + bh / 2) * page.height - y) * scale, bw * page.width * scale * 0.95, bh * page.height * scale * 1.1, 0, 0, 2 * Math.PI);
      pen.stroke();
    }
    return out;
  }
}

/** The part of the page that holds these boxes, with room around it for stems, words and the staff lines. */
export function around(boxes: Box[]): Box {
  const left = Math.max(0, Math.min(...boxes.map((b) => b[0])) - 0.045), right = Math.min(1, Math.max(...boxes.map((b) => b[0] + b[2])) + 0.035);
  const top = Math.max(0, Math.min(...boxes.map((b) => b[1])) - 0.035), bottom = Math.min(1, Math.max(...boxes.map((b) => b[1] + b[3])) + 0.035);
  // A narrow measure keeps some of its neighbors, so that it still fills the frame.
  const width = Math.max(right - left, 0.24), start = Math.min(1 - width, Math.max(0, (left + right - width) / 2));
  return [start, top, width, bottom - top];
}
