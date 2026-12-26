/**
 * Waiting that also works while the window is hidden. Browsers let the timers of a hidden page run only once a minute,
 * and the app's window is behind the Claude app while Claude works through a folder. Timers of a worker go on as usual.
 */
const waiting = new Map<number, () => void>();
let count = 0, worker: Worker | null | undefined;

function clock(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const url = URL.createObjectURL(new Blob(["onmessage = ({ data: [id, ms] }) => setTimeout(() => postMessage(id), ms);"], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = ({ data }: MessageEvent<number>) => ring(data);
    worker.onerror = () => { worker = null; for (const id of waiting.keys()) setTimeout(() => ring(id), 1000); };
  } catch { worker = null; }
  return worker;
}
function ring(id: number): void {
  const act = waiting.get(id);
  waiting.delete(id);
  act?.();
}

/** Like setTimeout. Gives a number for `cancel`. */
export function after(ms: number, act: () => void): number {
  const id = ++count, by = clock();
  waiting.set(id, act);
  if (by) by.postMessage([id, ms]); else setTimeout(() => ring(id), ms);
  return id;
}
export const cancel = (id: number): void => { waiting.delete(id); };
