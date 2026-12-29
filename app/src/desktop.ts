/** Talks to the window of the desktop version (desktop/src/MainWindow.cs). In a browser there is none, and the app does without. */
import type { ChosenFiles } from "@barbershop-chords/viewer";
import { chosen, type Handle } from "./songfile.ts";

/** What the window sends. A file to open comes beside the message, as a handle. */
type Message = { type: "open" } | { type: "saved"; state: "done" | "cancelled" | "failed" };
interface Window {
  postMessage(message: { type: "ready" }): void;
  addEventListener(type: "message", listener: (e: { data: Message; additionalObjects?: ArrayLike<Handle> }) => void): void;
}
export interface Desktop {
  /** Offers the usual window for choosing a folder and a name. Gives false when the person closes it. */
  save(name: string, data: Blob): Promise<boolean>;
  /** Songs that the person opened from a folder. */
  onOpen(open: (found: ChosenFiles) => void): void;
}

function connect(shell: Window): Desktop {
  let answer: ((state: "done" | "cancelled" | "failed") => void) | null = null;
  shell.addEventListener("message", ({ data }) => { if (data.type === "saved") { answer?.(data.state); answer = null; } });
  return {
    async save(name, data) {
      if (answer) throw new Error("Another file is still being saved.");
      const url = URL.createObjectURL(data), link = document.createElement("a");
      [link.href, link.download] = [url, name];
      const state = await new Promise<"done" | "cancelled" | "failed">((resolve) => { answer = resolve; link.click(); });
      URL.revokeObjectURL(url);
      if (state === "failed") throw new Error("The file could not be saved there. Try another folder or name.");
      return state === "done";
    },
    onOpen(open) {
      shell.addEventListener("message", ({ data, additionalObjects }) => {
        if (data.type === "open" && additionalObjects) void chosen(Array.from(additionalObjects)).then(open);
      });
      shell.postMessage({ type: "ready" });
    },
  };
}

const shell = (globalThis as { chrome?: { webview?: Window } }).chrome?.webview;
export const desktop: Desktop | null = shell ? connect(shell) : null;
