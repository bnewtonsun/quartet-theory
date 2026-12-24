/** The dialogs around the optional AI check: the key, how much to check, what it costs, and how far it is. */
import type { Edit, Reading } from "./contract.ts";
import { h } from "./dom.ts";

export type CheckScope = "doubtful" | "all";
export interface CheckSong {
  /** The score exactly as the reader wrote it. */
  xml: string;
  reading: Reading;
  edits: Edit[];
  /** Draws a page of the original, this many pixels wide. Pages count from 1. */
  page(number: number, width: number): Promise<HTMLCanvasElement>;
}
export interface CheckReport { dollars: number; checked: string[]; unchecked: string[]; remarks: { measureId?: string; message: string }[]; stopped?: string }
export interface CheckOptions { key: string; scope: CheckScope; maxDollars: number; signal: AbortSignal; onProgress(p: { done: number; total: number; dollars: number }): void }

/** An error named "CheckProblem" has a message for the person. */
export interface CheckPages {
  estimate(song: CheckSong, scope: CheckScope): Promise<{ measures: number; dollars: number }>;
  run(song: CheckSong, options: CheckOptions): Promise<{ edits: Edit[]; report: CheckReport }>;
}

/** Where the report is kept in a project file. */
export const REPORT = "checker/report.json";
const KEY = "barbershop.claudeKey";

/** The key stays in this browser. It is never part of a project, a message or a log. */
const storedKey = (): string => { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } };
const storeKey = (key: string): void => { try { if (key) localStorage.setItem(KEY, key); else localStorage.removeItem(KEY); } catch { /* It has to be entered again next time. */ } };

export const dollars = (n: number): string => `$${n < 0.01 && n > 0 ? "0.01" : n.toFixed(2)}`;

interface Choice { key: string; scope: CheckScope; maxDollars: number }

/** Asks what to check. Gives null when the person decides against it. */
export async function askToCheck(root: HTMLElement, service: CheckPages, song: CheckSong): Promise<Choice | null> {
  const [few, all] = await Promise.all([service.estimate(song, "doubtful"), service.estimate(song, "all")]);
  const known = storedKey();
  const key = h("input", { type: "password", id: "claude-key", autocomplete: "off", spellcheck: "false", required: true, value: known, placeholder: "sk-ant-..." });
  const limit = h("input", { type: "number", id: "claude-limit", min: "0.1", max: "100", step: "0.01", required: true });
  const limitFor = (d: number): void => { limit.value = Math.max(0.5, Math.ceil(d * 4) / 2).toFixed(2); };
  const option = (scope: CheckScope, title: string, e: { measures: number; dollars: number }, on: boolean): HTMLElement =>
    h("label", { class: "choice" }, h("input", { type: "radio", name: "scope", value: scope, checked: on, disabled: !e.measures, onchange: () => limitFor(e.dollars) }),
      h("span", {}, h("strong", {}, title), h("small", {}, e.measures ? `${e.measures} ${e.measures === 1 ? "measure" : "measures"}, about ${dollars(e.dollars)}` : "Nothing to check here")));
  limitFor(all.dollars);
  return new Promise((resolve) => {
    let answer: Choice | null = null;
    const form = h("form", { onsubmit: (e: Event) => {
      e.preventDefault();
      const scope = (new FormData(form).get("scope") ?? "all") as CheckScope;
      storeKey(key.value.trim());
      answer = { key: key.value.trim(), scope, maxDollars: Number(limit.value) };
      dialog.close();
    } },
      option("all", "Every measure", all, all.measures > 0), option("doubtful", "Only the doubtful places", few, !all.measures),
      h("label", { class: "field", for: "claude-limit" }, "Stop near this many dollars", limit),
      h("label", { class: "field", for: "claude-key" }, "Your Claude API key", key),
      h("p", { class: "hint" }, "The key is kept in this browser only, never in your saved songs. The costs are estimates, and they go to your own Claude account."),
      h("p", { class: "hint" }, "Pictures of the music are sent to Anthropic, the company that makes Claude. It may keep them for up to 30 days."),
      h("div", { class: "row end" }, known ? h("button", { type: "button", class: "small", onclick: () => { storeKey(""); key.value = ""; key.focus(); } }, "Forget the key") : "",
        h("button", { type: "button", class: "plain", onclick: () => dialog.close() }, "Cancel"), h("button", { class: "strong" }, "Start the check")));
    const dialog = h("dialog", { class: "ask", "aria-labelledby": "ask-title", onclose: () => { dialog.remove(); resolve(answer); } }, h("h2", { id: "ask-title" }, "Check the notes with Claude"),
      h("p", {}, "Claude compares the notes with your original pages. It corrects what it is sure of and asks you about the rest. You can undo everything it does."), form);
    root.append(dialog);
    dialog.showModal();
    (known ? form.querySelector<HTMLElement>("input:checked") : key)?.focus();
  });
}

/** Runs the check behind a dialog that shows how far it is. */
export async function runCheck(root: HTMLElement, service: CheckPages, song: CheckSong, choice: Choice): Promise<{ edits: Edit[]; report: CheckReport }> {
  const stop = new AbortController();
  const how = h("p", { role: "status" }, "Sending the first measures to Claude."), bar = h("progress", { "aria-label": "Measures checked" });
  const cancel = h("button", { type: "button", class: "plain", onclick: () => { stop.abort(); cancel.disabled = true; how.textContent = "Stopping. What was found so far is kept."; } }, "Stop");
  const dialog = h("dialog", { "aria-labelledby": "check-title", oncancel: (e: Event) => { e.preventDefault(); cancel.click(); } }, h("h2", { id: "check-title" }, "Claude is comparing the notes"), how, bar, h("div", { class: "row end" }, cancel));
  root.append(dialog);
  dialog.showModal();
  try {
    return await service.run(song, { ...choice, signal: stop.signal, onProgress: ({ done, total, dollars: spent }) => {
      bar.max = total || 1;
      bar.value = done;
      if (!stop.signal.aborted && done) how.textContent = `${done} of ${total} parts of the pages. ${dollars(spent)} so far.`;
    } });
  } finally { dialog.remove(); }
}
