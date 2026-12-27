/** Starts the plugin as the Claude app does, and asks its tools. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { unzipSync } from "fflate";

export interface Answer { result?: unknown; error?: { code: number } }

const assistant = new URL("../../assistant", import.meta.url).pathname;

export function startPlugin(python: string, folder: string, port: string): { process: ChildProcess; say: (method: string, params?: object) => Promise<Answer> } {
  const packed = execFileSync(python, ["-c", "import sys, plugin; sys.stdout.buffer.write(plugin.pack())"], { cwd: assistant });
  for (const [name, bytes] of Object.entries(unzipSync(packed))) { const file = join(folder, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes); }
  const { command, args } = JSON.parse(readFileSync(join(folder, ".mcp.json"), "utf8")).mcpServers["quartet-theory"] as { command: string; args: string[] };
  const process_ = spawn(command, args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", folder)), { env: { ...process.env, QUARTET_THEORY_PORT: port }, stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map<number, (message: Answer) => void>();
  let count = 0;
  createInterface({ input: process_.stdout }).on("line", (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  return { process: process_, say: (method, params) => new Promise((done) => { waiting.set(++count, done); process_.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: count, method, params })}\n`); }) };
}
