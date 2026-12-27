/**
 * The part that runs in the Claude app: a server for the Model Context Protocol on standard input and output, one JSON message
 * a line. It passes every request on to Quartet Theory on the same computer and holds no music logic. Needs Node 18 and nothing else.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");

/** Where the app can be, see desktop/src/Server.cs. */
const PORTS = process.env.QUARTET_THEORY_PORT ? [process.env.QUARTET_THEORY_PORT] : [8765, 8791, 8792, 8793];
/** The versions of the protocol that work the same way here. The newest one is offered to anyone who asks for another. */
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const NOT_RUNNING = "Quartet Theory is not running on this computer. Ask the person to start it and open the song.";
const file = (...path) => JSON.parse(readFileSync(join(__dirname, ...path), "utf8"));
/** The tools as they were when this was packed, for when the app is not running yet. */
const PACKED = file("tools.json"), { version } = file("..", "manifest.json");

/** The address of the running app, or null. */
async function findApp() {
  for (const port of PORTS) {
    const address = `http://127.0.0.1:${port}`;
    try {
      const answer = await fetch(`${address}/api/app`, { signal: AbortSignal.timeout(3000) });
      if (answer.ok && (await answer.json()).assistant) return address;
    } catch { /* Nothing there, or another program. */ }
  }
  return null;
}

/** The running app may be newer than this file, so its own list of tools comes first. */
async function tools() {
  const app = await findApp();
  if (app) try { return (await (await fetch(`${app}/api/assistant/tools`, { signal: AbortSignal.timeout(3000) })).json()).tools; } catch { /* The packed ones then. */ }
  return PACKED.tools;
}

const failed = (text) => ({ content: [{ type: "text", text }], isError: true });

async function call(tool, args) {
  const app = await findApp();
  if (!app) return failed(NOT_RUNNING);
  let answer, body;
  try {
    answer = await fetch(`${app}/api/assistant/requests`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tool, arguments: args }) });
    body = await answer.json();
  } catch { return failed("Quartet Theory was closed before it answered. If this was a change, read the song again before you repeat it."); }
  if (!answer.ok) return failed(body.problem?.message ?? "Quartet Theory could not answer.");
  const pictures = (body.pictures ?? []).flatMap((p) => { const m = /^data:(image\/\w+);base64,(.*)$/.exec(p); return m ? [{ type: "image", mimeType: m[1], data: m[2] }] : []; });
  return { content: [{ type: "text", text: String(body.text ?? "") }, ...pictures], ...(body.failed ? { isError: true } : {}) };
}

class Refused extends Error { constructor(code, message) { super(message); this.code = code; } }

async function handle(method, params = {}) {
  switch (method) {
    case "initialize": return { protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "quartet-theory", title: "Quartet Theory", version }, instructions: PACKED.instructions };
    case "ping": return {};
    case "tools/list": return { tools: await tools() };
    case "tools/call":
      if (typeof params.name !== "string") throw new Refused(-32602, "The name of the tool is missing.");
      return call(params.name, params.arguments ?? {});
    default: throw new Refused(-32601, `There is no method ${method}.`);
  }
}

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: "This is not JSON." } }); return; }
  if (!message || typeof message !== "object" || message.id === undefined || message.id === null || typeof message.method !== "string") return; // a notification, or an answer to nothing
  try { send({ id: message.id, result: await handle(message.method, message.params) }); } catch (e) {
    send({ id: message.id, error: { code: e instanceof Refused ? e.code : -32603, message: e instanceof Refused ? e.message : "Something went wrong in the Quartet Theory extension." } });
  }
});
