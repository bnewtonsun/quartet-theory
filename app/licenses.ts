import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const read = (...path: string[]): string => readFileSync(join(here, ...path), "utf8").trim();
const chapter = (title: string, text: string): string => `${"=".repeat(80)}\n${title}\n${"=".repeat(80)}\n\n${text}`;

/** The folder of the package that a bundled file came from, or null for the app's own files. */
export function packageOf(file: string): string | null {
  const parts = resolve(file.replace(/^\0/, "").split("?")[0]).split(sep), at = parts.lastIndexOf("node_modules");
  if (at < 0) return null;
  const folder = parts.slice(0, at + (parts[at + 1].startsWith("@") ? 3 : 2)).join(sep);
  return existsSync(join(folder, "package.json")) ? folder : null;
}

/** A package's name, version and license, with the license's text when the package brings one. */
function library(folder: string): string {
  const about = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { name: string; version: string; license?: string; author?: string | { name?: string }; homepage?: string };
  const author = typeof about.author === "string" ? about.author : about.author?.name;
  const texts = readdirSync(folder).filter((name) => /^(licen[cs]e|copying|unlicense|notice|feel-free)/i.test(name)).sort();
  return chapter(`${about.name} ${about.version}: ${about.license ?? "see below"}`,
    texts.length ? texts.map((name) => readFileSync(join(folder, name), "utf8").trim()).join("\n\n") : [author, about.homepage].filter(Boolean).join("\n"));
}

/** Writes licenses.txt beside the page: who made what the app is built from, and on which terms. */
export function licenses(pdfjs: string): Plugin {
  return {
    name: "licenses",
    apply: "build",
    generateBundle(_, bundle) {
      const folders = new Set<string>([pdfjs]);
      for (const part of Object.values(bundle)) if (part.type === "chunk") for (const id of part.moduleIds) { const folder = packageOf(id); if (folder) folders.add(folder); }
      const parts = ["wasm", "standard_fonts"].flatMap((folder) => readdirSync(join(pdfjs, folder)).filter((name) => name.startsWith("LICENSE")).sort()
        .map((name) => chapter(`Part of PDF.js: ${name.replace("LICENSE_", "")}`, readFileSync(join(pdfjs, folder, name), "utf8").trim())));
      const source = [read("licenses/credits.txt"), chapter("Quartet Workshop: GNU Affero General Public License 3.0", read("../LICENSE")),
        chapter("Label font", read("../viewer/assets/BarbershopSans-OFL.txt")), chapter("CMU Pronouncing Dictionary", read("../vocals/cmudict.LICENSE")),
        chapter("English words", read("../reader/wordlist/COPYRIGHT.txt")), chapter("Microsoft WebView2 SDK", read("licenses/WebView2.txt")),
        ...[...new Set([...folders].map(library))].sort(),
        ...parts, chapter("GNU Lesser General Public License 3.0, for Verovio", read("licenses/LGPL-3.0.txt")),
        chapter("GNU General Public License 3.0, which the Lesser license builds on", read("licenses/GPL-3.0.txt"))].join("\n\n\n") + "\n";
      this.emitFile({ type: "asset", fileName: "licenses.txt", source });
    },
  };
}
