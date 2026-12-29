/** The song files that a person opens and saves, so that Save can write to the same file again. Only the desktop version needs this.
 *  The page never learns where a file is. It gets a handle from the window for choosing files, which can also write to it. */
import type { ChosenFiles, SongFile, SongFileWindows } from "@barbershop-chords/viewer";

/** What this uses of a browser's file handle. On a Mac, desktop/mac/preload.cjs makes one for a song that was opened from a folder. */
export interface Handle {
  readonly name: string;
  getFile(): Promise<File>;
  queryPermission(how: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(how: { mode: "readwrite" }): Promise<PermissionState>;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
}
interface Choosing { id: string; startIn?: Handle; types: { description: string; accept: Record<string, string[]> }[] }
interface Windows {
  showOpenFilePicker(how: Choosing & { multiple: true }): Promise<Handle[]>;
  showSaveFilePicker(how: Choosing & { suggestedName: string }): Promise<Handle>;
}

const SONG = { description: "Quartet Theory project", accept: { "application/x-barbershop": [".barbershop"] } };
const MUSIC = { description: "Songs and sheet music", accept: { "application/x-barbershop": [".barbershop", ".zip", ".musicxml", ".xml", ".mxl", ".json"], "application/pdf": [".pdf"], "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"] } };
const WRITE = { mode: "readwrite" } as const;
/** The window for choosing opens in the folder of the file that was used last. */
let last: Handle | null = null;
const place = (): { startIn?: Handle } => (typeof FileSystemFileHandle === "function" && last instanceof FileSystemFileHandle ? { startIn: last } : {});
/** Gives null when the person closes the window. */
const unlessClosed = <T>(chosen: Promise<T>): Promise<T | null> => chosen.catch((e: Error) => { if (e.name === "AbortError") return null; throw e; });

const songFile = (handle: Handle): SongFile => ({
  name: handle.name,
  there: () => handle.getFile().then(() => true, () => false),
  mayWrite: async () => (await handle.queryPermission(WRITE)) === "granted",
  askToWrite: async () => (await handle.queryPermission(WRITE)) === "granted" || (await handle.requestPermission(WRITE)) === "granted",
  async write(data) {
    // The file changes only when all is written, so a fault leaves the older one as it was.
    const to = await handle.createWritable();
    try { await to.write(data); } catch (e) { await to.abort().catch(() => {}); throw e; }
    await to.close();
  },
});

export async function chosen(handles: Handle[]): Promise<ChosenFiles> {
  const files = await Promise.all(handles.map((x) => x.getFile()));
  if (handles.length) last = handles[0];
  return { files, song: handles.length === 1 && /\.barbershop$/i.test(handles[0].name) ? songFile(handles[0]) : null };
}

export const songFiles: SongFileWindows | null = "showSaveFilePicker" in globalThis && "showOpenFilePicker" in globalThis ? {
  async open() {
    const handles = await unlessClosed((globalThis as unknown as Windows).showOpenFilePicker({ id: "songs", ...place(), types: [MUSIC], multiple: true }));
    return handles && chosen(handles);
  },
  async dropped(items) {
    // All have to be asked for before the first wait, because the browser forgets them then.
    const found = await Promise.all(Array.from(items).filter((x) => x.kind === "file").map((x) => (x as unknown as { getAsFileSystemHandle(): Promise<Handle & { kind: string } | null> }).getAsFileSystemHandle()));
    return chosen(found.filter((x) => x?.kind === "file") as Handle[]);
  },
  async saveAs(name) {
    const handle = await unlessClosed((globalThis as unknown as Windows).showSaveFilePicker({ id: "songs", ...place(), types: [SONG], suggestedName: name }));
    if (handle) last = handle;
    return handle && songFile(handle);
  },
} : null;
