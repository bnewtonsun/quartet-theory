/** Hands songs to the vocals service and takes the sung tracks back. contract/README.md describes the service. */
import type { SingAbout, Handoff, SingSongs } from "@barbershop-chords/viewer";

const HOME = "/api/vocals", FOLDER = "vocals/tracks/";

class SingProblem extends Error {
  override name = "SingProblem";
  readonly gone: boolean;
  constructor(message: string, gone = false) { super(message); this.gone = gone; }
}

async function ask(path: string, init?: RequestInit): Promise<Response> {
  const answer = await fetch(HOME + path, init).catch(() => { throw new SingProblem("The app's window on this computer has stopped. Start the app again. Nothing is lost."); });
  if (answer.ok) return answer;
  const said = await answer.json().catch(() => null) as { problem?: { message: string } } | null;
  throw new SingProblem(said?.problem?.message ?? "The Synthesizer V steps stopped with an error.", answer.status === 404);
}
const json = async <T>(path: string, init?: RequestInit): Promise<T> => await (await ask(path, init)).json() as T;
const post = { method: "POST" };
const song = (id: string): string => `/handoffs/${encodeURIComponent(id)}`;

export const singSongs: SingSongs = {
  /** A plain web server may answer any address with a page of its own, so only the right kind of answer counts. */
  async about(title) {
    const answer = await fetch(title ? `${HOME}?${new URLSearchParams({ title })}` : HOME).catch(() => null);
    const found = await answer?.json().catch(() => null) as SingAbout & { problem?: { code: string; message: string } } | null | undefined;
    if (found?.problem?.code === "unavailable") throw new SingProblem(found.problem.message);
    return answer?.ok && found?.synthesizer && found.folders ? found : null;
  },
  setUp: () => json("/set-up", post),
  send: (project, options) => json<Handoff>(`/handoffs?${new URLSearchParams(options)}`, { method: "POST", body: project, headers: { "Content-Type": "application/zip" } }),
  chooseVoices: (wanted) => json("/voices", { method: "POST", body: JSON.stringify(wanted), headers: { "Content-Type": "application/json" } }),
  addVoices: (project) => json("/voices/project", { method: "POST", body: project, headers: { "Content-Type": "application/octet-stream" } }),
  sing: (id) => json(`${song(id)}/sing`, post),
  stop: (id) => json(`${song(id)}/stop`, post),
  ask: (id) => json(song(id)),
  async addRecording(id, file) { await ask(`${song(id)}/recordings?${new URLSearchParams({ fileName: file.name })}`, { method: "POST", body: file }); },
  async tracks(id) {
    const names = await json<string[]>(`${song(id)}/tracks`);
    return Object.fromEntries(await Promise.all(names.map(async (n) => [FOLDER + n, new Uint8Array(await (await ask(`${song(id)}/tracks/${encodeURIComponent(n)}`)).arrayBuffer())] as const)));
  },
  learn: (project, options) => json(`/learning?${new URLSearchParams(options)}`, { method: "POST", body: project, headers: { "Content-Type": "application/zip" } }),
  async open(what, title) { await ask(`/open/${what}${title ? `?${new URLSearchParams({ title })}` : ""}`, post); },
};
