/** Lets the Claude app work on the open song. Its requests come through the app's own program, assistant/service.py. */
import { after, type ConnectClaude, type SongFiles, type Viewer } from "@barbershop-chords/viewer";

interface Request { id: string; tool: string; arguments: Record<string, unknown> }

/** Asked once, because the answer can't change while the page is open. */
const about = fetch("/api/app").then((a) => (a.ok ? a.json() as Promise<{ assistant?: boolean }> : null)).catch(() => null);
let last: Date | null = null;

export const connectClaude: ConnectClaude = {
  available: async () => (await about)?.assistant === true,
  async find() {
    const answer = await fetch("/api/assistant/claude");
    return answer.ok ? (await answer.json() as { claude: "installed" | "missing" | "unknown" }).claude : "unknown";
  },
  async plugin() {
    const answer = await fetch("/api/assistant/plugin");
    if (!answer.ok) throw new Error(`The app's program gave ${answer.status}.`);
    return new Blob([await answer.arrayBuffer()], { type: "application/zip" });
  },
  lastAsked: () => last,
};

async function ask(path: string, init?: RequestInit): Promise<Response> {
  const answer = await fetch(`/api/assistant/${path}`, init);
  if (answer.ok) return answer;
  const said = await answer.json().catch(() => null) as { problem?: { message: string } } | null;
  throw Object.assign(new Error(said?.problem?.message ?? "The files on this computer can't be reached."), { name: "FileProblem" });
}
const header = (answer: Response, name: string): string => decodeURIComponent(answer.headers.get(name) ?? "");

/** Music in the folders that a person names to Claude. contract/README.md says what can be read and written. */
export const songFiles: SongFiles = {
  list: async (folder) => (await ask(`folder${folder ? `?${new URLSearchParams({ path: folder })}` : ""}`)).json(),
  async read(path) {
    const answer = await ask(`file?${new URLSearchParams({ path })}`);
    return { folder: header(answer, "X-Folder"), name: header(answer, "X-Name"), sha256: header(answer, "X-Sha256"), bytes: new Uint8Array(await answer.arrayBuffer()) };
  },
  write: async (folder, name, data, replaces) => (await ask(`file?${new URLSearchParams({ folder, name, ...(replaces ? { replaces } : {}) })}`, { method: "POST", body: data, headers: { "Content-Type": "application/zip" } })).json(),
};

/** Hands over an answer. Without it Claude waits in vain for a change that is already made, so a connection that breaks or hangs gets another try. A second copy does no harm. */
async function reply(id: string, body: string): Promise<void> {
  for (let left = 3; ; left--) {
    try { await fetch(`/api/assistant/requests/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(10000) }); return; }
    catch (e) { if (!left) throw e; console.warn(e); }
  }
}

/** Waits for requests and answers one at a time, as long as the page is open. */
export async function answerClaude(viewer: Viewer): Promise<void> {
  if (!(await connectClaude.available())) return;
  const page = crypto.randomUUID();
  for (;;) {
    try {
      const asked = await fetch(`/api/assistant/requests?page=${page}`);
      if (asked.status === 410) return; // a newer page answers now
      if (asked.status === 204) continue;
      if (!asked.ok) throw new Error(`The app's program gave ${asked.status}.`);
      const request = await asked.json() as Request;
      last = new Date();
      const answer = await viewer.assist(request.tool, request.arguments, "Claude");
      await reply(request.id, JSON.stringify(answer));
    } catch (e) {
      console.warn(e); // the app's program is starting again, or ending
      await new Promise<void>((r) => { after(3000, r); });
    }
  }
}
