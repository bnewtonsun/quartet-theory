/** Hands a PDF or a picture of a page to the reader service. contract/README.md describes the service. */
import { after, cancel, type FoundNotes, type PageReader, type ReadingProgress, ReaderProblem, type SongFinder } from "@barbershop-chords/viewer";

const HOME = "/api/reader";
const MISSING = "This copy of the app cannot read PDFs, because the PDF reader is not running beside it.";

interface About { contractVersion: string; accepts: string[]; maxMegabytes: number; maxBookMegabytes?: number }
/** `search` is there while the reader looks for the songs in a book. */
interface Job extends ReadingProgress { id: string; state: "waiting" | "reading" | "done" | "failed"; problem?: { message: string } }

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  signal.throwIfAborted();
  const stop = (): void => { cancel(timer); reject(signal.reason); };
  const timer = after(ms, () => { signal.removeEventListener("abort", stop); resolve(); });
  signal.addEventListener("abort", stop, { once: true });
});

/** A plain web server may answer any address with a page of its own, so only the right kind of answer counts. */
async function json<T>(answer: Response): Promise<T | null> {
  try { return await answer.json() as T; } catch { return null; }
}

async function about(signal: AbortSignal): Promise<About> {
  let found: About | null = null;
  try {
    const answer = await fetch(HOME, { signal });
    if (answer.ok) found = await json<About>(answer);
  } catch { signal.throwIfAborted(); }
  if (!Array.isArray(found?.accepts)) throw new ReaderProblem(MISSING);
  return found;
}

async function refuse(answer: Response): Promise<never> {
  throw new ReaderProblem((await json<{ problem?: { message: string } }>(answer))?.problem?.message ?? "The PDF reader stopped with an error.");
}

/** Asks how far the reader is. A few missed answers in a row are forgiven, since reading can take minutes. */
async function ask(address: string, signal: AbortSignal): Promise<Job> {
  for (let missed = 0; ; missed++) {
    let answer: Response | null = null;
    try { answer = await fetch(address, { signal }); } catch { signal.throwIfAborted(); }
    if (answer?.ok) { const job = await json<Job>(answer); if (job?.state) return job; }
    else if (answer && answer.status < 500) await refuse(answer);
    if (missed === 4) throw new ReaderProblem("The PDF reader stopped answering. Check that it is still running, then open the file again.");
    await pause(1000, signal);
  }
}

/** Sends a file, waits for the reader and gives the files that it made. */
async function run(file: File, type: string, wants: Record<string, string>, names: string[], onProgress: (p: ReadingProgress) => void, signal: AbortSignal): Promise<Uint8Array[]> {
  const sent = await fetch(`${HOME}/jobs?${new URLSearchParams({ ...wants, fileName: file.name })}`, { method: "POST", body: file, headers: { "Content-Type": type }, signal })
    .catch(() => { signal.throwIfAborted(); throw new ReaderProblem("The file could not be sent to the PDF reader."); });
  if (!sent.ok) await refuse(sent);
  let job = await json<Job>(sent);
  if (!job?.id) throw new ReaderProblem("The PDF reader gave an answer that the app does not understand.");
  const address = `${HOME}/jobs/${encodeURIComponent(job.id)}`;
  try {
    while (job.state === "waiting" || job.state === "reading") {
      onProgress(job);
      await pause(1000, signal);
      job = await ask(address, signal);
    }
    if (job.state === "failed") throw new ReaderProblem(job.problem?.message ?? "The PDF reader could not read this file.");
    return await Promise.all(names.map(async (name) => {
      const answer = await fetch(`${address}/${name}`, { signal });
      if (!answer.ok) await refuse(answer);
      return new Uint8Array(await answer.arrayBuffer());
    }));
  } finally {
    // Also when the person cancels, so that the reader stops working and forgets the file.
    void fetch(address, { method: "DELETE", keepalive: true }).catch(() => {});
  }
};

export const readPages: PageReader = async (file, type, onProgress, signal): Promise<FoundNotes> => {
  const service = await about(signal);
  if (!service.accepts.includes(type)) throw new ReaderProblem("The PDF reader cannot read this kind of file.");
  if (file.size > service.maxMegabytes * 1e6) throw new ReaderProblem(`This file is larger than ${service.maxMegabytes} MB, which is the most the PDF reader takes.`);
  const [score, reading] = await run(file, type, {}, ["score.musicxml", "reading.json"], onProgress, signal);
  return { score, reading };
};

/** A book that can't be looked through is no reason to stop, because the person can name the pages. */
export const findSongs: SongFinder = async (file, onProgress, signal) => {
  const most = (await about(signal)).maxBookMegabytes;
  if (!most || file.size > most * 1e6) return null;
  try {
    const [found] = await run(file, "application/pdf", { find: "songs" }, ["songs.json"], onProgress, signal);
    return (JSON.parse(new TextDecoder().decode(found)) as { songs: { title: string; first: number; last: number }[] }).songs;
  } catch (e) {
    signal.throwIfAborted();
    console.warn(e);
    return null;
  }
};
