import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import type { Plugin } from "vite";

const read = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const json = <T>(path: string): T => JSON.parse(new TextDecoder().decode(read(path))) as T;

/** Packs what the Claude app installs, a ZIP that the makers of the protocol call an MCP bundle, and puts it beside the page. */
export function extension(): Plugin {
  return {
    name: "extension",
    apply: "build",
    generateBundle() {
      const { tools } = json<{ tools: { name: string; description: string }[] }>("../contract/assistant-tools.json"), [{ version }] = json<{ version: string }[]>("changes.json");
      const manifest = {
        manifest_version: "0.3", name: "quartet-theory", display_name: "Quartet Theory", version: `${version}.0`,
        description: "Lets Claude read and correct the song that is open in Quartet Theory on this PC.",
        long_description: "Ask about the chords of the open song, or have Claude correct notes, lengths and words. Every change shows up in Quartet Theory at once and can be undone. Quartet Theory has to be running on the same PC.",
        author: { name: "Quartet Theory", url: "https://github.com/bnewtonsun/quartet-theory" }, homepage: "https://github.com/bnewtonsun/quartet-theory",
        server: { type: "node", entry_point: "server/index.js", mcp_config: { command: "node", args: ["${__dirname}/server/index.js"], env: {} } },
        tools: tools.map(({ name, description }) => ({ name, description })), license: "AGPL-3.0-or-later", compatibility: { platforms: ["win32", "darwin", "linux"], runtimes: { node: ">=18.0.0" } },
      };
      const text = (value: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(value, null, 1)}\n`);
      // A fixed date, so that the same content always gives the same file. Not compressed, because the Claude app has hung on larger
      // compressed files: https://github.com/anthropics/claude-code/issues/67865
      const source = zipSync({ "manifest.json": text(manifest), "server/index.js": read("../assistant/server.js"), "server/tools.json": read("../contract/assistant-tools.json"), LICENSE: read("../LICENSE") }, { mtime: "2026-01-01T12:00:00", level: 0 });
      this.emitFile({ type: "asset", fileName: "quartet-theory.mcpb", source });
    },
  };
}
