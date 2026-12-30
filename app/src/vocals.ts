/** Hands songs to the vocals service and takes the sung tracks back. contract/README.md describes the service. */
import type { SingAbout, Handoff, LearningTracks, SingSongs, SiteSong, SongRef } from "@barbershop-chords/viewer";

const HOME = "/api/vocals", FOLDER = "vocals/tracks/";

class SingProblem extends Error {
  override name = "SingProblem";
  readonly gone: boolean;
  /** The measure to look at, when one is the reason. */
  readonly measureId?: string;
  /** "lengths" when the notes there do not add up, so that correcting them helps. */
  readonly cause?: string;
  constructor(message: string, gone = false, at: { measureId?: string; cause?: string } = {}) { super(message); this.gone = gone; [this.measureId, this.cause] = [at.measureId, at.cause]; }
}

async function ask(path: string, init?: RequestInit): Promise<Response> {
  const answer = await fetch(HOME + path, init).catch(() => { throw new SingProblem("The app's window on this computer has stopped. Start the app again. Nothing is lost."); });
  if (answer.ok) return answer;
  const said = await answer.json().catch(() => null) as { problem?: { message: string; measureId?: string; cause?: string } } | null;
  throw new SingProblem(said?.problem?.message ?? "The Synthesizer V steps stopped with an error.", answer.status === 404, said?.problem);
}
const json = async <T>(path: string, init?: RequestInit): Promise<T> => await (await ask(path, init)).json() as T;
const post = { method: "POST" };
const named = (song: { title: string; id: string }): URLSearchParams => new URLSearchParams({ title: song.title, song: song.id });
const song = (id: string): string => `/handoffs/${encodeURIComponent(id)}`;

export const singSongs: SingSongs = {
  /** A plain web server may answer any address with a page of its own, so only the right kind of answer counts. */
  async about(song) {
    const answer = await fetch(song ? `${HOME}?${named(song)}` : HOME).catch(() => null);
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
  async open(what, song) { await ask(`/open/${what}${song ? `?${named(song)}` : ""}`, post); },
};

const asJson = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const about = (path: string, { title, song }: SongRef, more: Record<string, string> = {}): string => `/library${path}?${new URLSearchParams({ title, song, ...more })}`;
export const learningTracks: LearningTracks = {
  find: (song) => json(about("", song)),
  belongs: (song, set, yes) => json(about(`/sets/${encodeURIComponent(set)}/${yes ? "yes" : "no"}`, song), post),
  choose: (song, set, key) => json(about(`/sets/${encodeURIComponent(set)}/choose`, song, { key }), post),
  async add(song, file) { await ask(about("/tracks", song, { fileName: file.name }), { method: "POST", body: file }); },
  sound: async (track) => (await ask(`/library/files/${encodeURIComponent(track)}`)).arrayBuffer(),
  async timing(track, notes) {
    const found = await json<{ follows: boolean; points: [number, number][] }>(`/library/files/${encodeURIComponent(track)}/timing`, { method: "POST", body: JSON.stringify({ notes }), headers: { "Content-Type": "application/json" } });
    return found.follows ? found.points : null;
  },
  settle: (song, wanted) => json(about("/folders", song), { method: "POST", body: JSON.stringify(wanted), headers: { "Content-Type": "application/json" } }),
  folders: (path) => json(`/library/folders${path ? `?${new URLSearchParams({ path })}` : ""}`),
  web: {
    about: () => json("/library/site"),
    look: (address) => json("/library/site", asJson({ address })),
    signIn: (username, password, stay) => json("/library/site/sign-in", asJson({ username, password, stay })),
    signOut: () => json("/library/site/sign-out", post),
    songs: async (song, again) => (await json<{ songs: SiteSong[] }>(about("/site/tracks", song, again ? { again: "yes" } : {}))).songs,
    async add(song, track) { await ask(about(`/site/tracks/${encodeURIComponent(track)}`, song), post); },
    watch: () => json("/library/downloads", post),
    downloads: () => json("/library/downloads"),
    take: (song, download) => json(about(`/downloads/${encodeURIComponent(download)}`, song), post),
  },
  async openFolder(set) { await ask(`/open/tracks?${new URLSearchParams({ set })}`, post); },
};
