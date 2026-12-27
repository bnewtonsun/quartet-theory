/** Stands in for the Claude API: answers each request with what `reply` gives for it. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface Asked { kind: "look" | "choose" | "words" | "answer"; texts: string[]; pictures: Buffer[]; body: Record<string, any> }
/** An object is Claude's answer. A number is an HTTP error with its message. A string is another reason to stop. */
export type Reply = (asked: Asked) => object | [number, string] | string | Promise<object | [number, string] | string>;

/** `words` answers the look at the words alone. Mostly it finds nothing. */
export async function fakeClaude(reply: Reply, words: Reply = () => ({ doubts: [], spelling: [] })): Promise<{ url: string; asked: Asked[]; askedWords: Asked[]; close(): void }> {
  const asked: Asked[] = [], askedWords: Asked[] = [];
  const server: Server = createServer(async (request, response) => {
    for (const what of ["Origin", "Headers"]) response.setHeader(`Access-Control-Allow-${what}`, "*"); // for a page in a browser
    if (request.method === "OPTIONS") return response.end();
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const body = JSON.parse(Buffer.concat(parts).toString()), content = body.messages[0].content as any[];
    const one: Asked = {
      kind: body.output_config.format.schema.properties.choices ? "choose" : body.output_config.format.schema.properties.spelling ? "words" : body.output_config.format.schema.properties.singAgain ? "answer" : "look", body,
      texts: content.filter((c) => c.type === "text").map((c) => c.text), pictures: content.filter((c) => c.type === "image").map((c) => Buffer.from(c.source.data, "base64")),
    };
    (one.kind === "words" ? askedWords : asked).push(one);
    const answer = await (one.kind === "words" ? words : reply)(one);
    if (Array.isArray(answer)) {
      response.writeHead(answer[0], { "content-type": "application/json", "x-should-retry": "false" });
      return response.end(JSON.stringify({ type: "error", error: { type: "error", message: answer[1] } }));
    }
    const stop = typeof answer === "string" ? answer : "end_turn", text = typeof answer === "string" ? "" : JSON.stringify(answer);
    response.writeHead(200, { "content-type": "text/event-stream" });
    const events: Record<string, unknown>[] = [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 500 } },
      { type: "message_stop" },
    ];
    for (const e of events) response.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, askedWords, close: () => { server.closeAllConnections(); server.close(); } };
}
