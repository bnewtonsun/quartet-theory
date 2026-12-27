import { cpSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { extension } from "./extension.ts";
import { licenses } from "./licenses.ts";

// pdf.js loads its image decoders and spare fonts by name at run time, so they are served as plain files.
const pdfjs = dirname(createRequire(new URL("../viewer/package.json", import.meta.url)).resolve("pdfjs-dist/package.json"));
const target = fileURLToPath(new URL("public/pdfjs/", import.meta.url));
for (const folder of ["wasm", "standard_fonts"]) if (!existsSync(join(target, folder))) cpSync(join(pdfjs, folder), join(target, folder), { recursive: true });

export default defineConfig({
  base: "./",
  plugins: [licenses(pdfjs), extension()],
  build: { target: "es2022", chunkSizeWarningLimit: 9000, assetsInlineLimit: 0 },
  // The PDF reader runs as a program of its own while the app is being worked on.
  server: { fs: { allow: [".."] }, proxy: { "/api": `http://127.0.0.1:${process.env.READER_PORT ?? 8765}` } },
  optimizeDeps: { exclude: ["verovio"] },
});
