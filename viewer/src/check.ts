/** The dialogs around the optional AI check: the key, how much to check, what it costs, and how far it is. */
import type { Edit, Reading } from "./contract.ts";
import { h } from "./dom.ts";

/** Measures in a list are named by their ids. */
export type CheckScope = "doubtful" | "all" | { measures: string[] };
export interface CheckSong {
  /** The score exactly as the reader wrote it. */
  xml: string;
  reading: Reading;
  edits: Edit[];
  /** The word that each note has in the sung tracks, by note id, if there are any. */
  sung?: Record<string, string>;
  /** Draws a page of the original, this many pixels wide. Pages count from 1. */
  page(number: number, width: number): Promise<HTMLCanvasElement>;
}
export interface CheckReport { dollars: number; checked: string[]; unchecked: string[]; remarks: { measureId?: string; message: string }[]; answers?: { measureId?: string; message: string }[];
  /** The sung tracks are out of date in what the hint is about. */
  singAgain?: boolean;
  /** The names of the changes that this check made. */
  changed?: string[]; stopped?: string }
export interface CheckOptions { key: string; scope: CheckScope; maxDollars: number; hint: string; signal: AbortSignal; onProgress(p: { done: number; total: number; dollars: number }): void }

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

interface Choice { key: string; scope: CheckScope; maxDollars: number; hint: string }

/** The ids of measures that a person names by their printed numbers, as in "81, 85-87". Null when one of them does not exist. */
export function namedMeasures(text: string, measures: { id: string; number: string }[]): string[] | null {
  const out = new Set<string>();
  for (const part of text.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
    const [from, to] = part.split(/\s*[-–—]\s*/), first = measures.findIndex((m) => m.number === from), last = to === undefined ? first : measures.findLastIndex((m) => m.number === to);
    if (first < 0 || last < first || !/^[^-–—]+([-–—][^-–—]+)?$/.test(part)) return null;
    for (const m of to === undefined ? measures.filter((x) => x.number === from) : measures.slice(first, last + 1)) out.add(m.id);
  }
  return out.size ? [...out] : null;
}

/** Asks what to check. `only` is the printed number of a measure to begin with, and `about` is said beside the hint. Gives null when the person decides against it. */
export async function askToCheck(root: HTMLElement, service: CheckPages, song: CheckSong, measures: { id: string; number: string }[], only = "", about = ""): Promise<Choice | null> {
  const [few, all] = await Promise.all([service.estimate(song, "doubtful"), service.estimate(song, "all")]);
  const known = storedKey();
  const key = h("input", { type: "password", id: "claude-key", autocomplete: "off", spellcheck: "false", required: true, value: known, placeholder: "sk-ant-..." });
  const limit = h("input", { type: "number", id: "claude-limit", min: "0.1", max: "100", step: "0.01", required: true });
  const hint = h("textarea", { id: "claude-hint", rows: "3", maxlength: "600", placeholder: "Such as: In measure 12 the bass should sing “moon”, not “light”.", "aria-describedby": "claude-hint-about" });
  const limitFor = (d: number): void => { limit.value = Math.max(0.5, Math.ceil(d * 4) / 2).toFixed(2); };
  const option = (scope: "all" | "doubtful", title: string, e: { measures: number; dollars: number }, on: boolean): HTMLElement =>
    h("label", { class: "choice" }, h("input", { type: "radio", name: "scope", value: scope, checked: on, disabled: !e.measures, onchange: () => limitFor(e.dollars) }),
      h("span", {}, h("strong", {}, title), h("small", {}, e.measures ? `${e.measures} ${e.measures === 1 ? "measure" : "measures"}, about ${dollars(e.dollars)}` : "Nothing to check here")));
  const some = h("input", { type: "radio", name: "scope", value: "some", checked: Boolean(only), onchange: () => { void price(); which.focus(); } });
  const which = h("input", { type: "text", id: "claude-measures", autocomplete: "off", value: only, placeholder: "81, 85-87", "aria-label": "Measure numbers", "aria-describedby": "claude-measures-cost", oninput: () => { some.checked = true; void price(); } });
  const cost = h("small", { id: "claude-measures-cost", role: "status" }, "Type their numbers, such as 81 or 85-87");
  /** Shows what the named measures would cost. */
  const price = async (): Promise<void> => {
    const text = which.value, ids = namedMeasures(text, measures), e = ids && await service.estimate(song, { measures: ids });
    if (text !== which.value) return; // something else was typed meanwhile
    cost.textContent = e ? `${e.measures} ${e.measures === 1 ? "measure" : "measures"}, about ${dollars(e.dollars)}` : text.trim() ? "This song has no such measure" : "Type their numbers, such as 81 or 85-87";
    if (e && some.checked) limitFor(e.dollars);
  };
  limitFor(all.dollars);
  if (only) await price();
  return new Promise((resolve) => {
    let answer: Choice | null = null;
    const form = h("form", { onsubmit: (e: Event) => {
      e.preventDefault();
      const ids = some.checked ? namedMeasures(which.value, measures) : null;
      if (some.checked && !ids) { cost.textContent = which.value.trim() ? "This song has no such measure" : "Type the number of at least one measure"; which.focus(); return; }
      const scope: CheckScope = ids ? { measures: ids } : new FormData(form).get("scope") === "doubtful" ? "doubtful" : "all";
      storeKey(key.value.trim());
      answer = { key: key.value.trim(), scope, maxDollars: Number(limit.value), hint: hint.value.trim() };
      dialog.close();
    } },
      option("all", "Every measure", all, all.measures > 0 && !only), option("doubtful", "Only the doubtful places", few, !all.measures && !only),
      h("div", { class: "choice" }, some, h("span", {}, h("strong", {}, "Only these measures"), which, cost)),
      h("label", { class: "field", for: "claude-hint" }, "A hint or a request for Claude (optional)", hint),
      h("p", { class: "hint", id: "claude-hint-about" }, about && h("strong", {}, `${about} `), "Say what looks or sounds wrong, and where. Claude looks there closely and tells you what it found and changed. It still goes by what is printed. If the song has been sung, Claude also gets the words of these tracks."),
      h("label", { class: "field", for: "claude-limit" }, "Stop near this many dollars", limit),
      h("label", { class: "field", for: "claude-key" }, "Your Claude API key", key),
      h("p", { class: "hint" }, "The key is kept in this browser only, never in your saved songs. The costs are estimates, and they go to your own Claude account."),
      h("p", { class: "hint" }, "Pictures of the music are sent to Anthropic, the company that makes Claude. It may keep them, the words, and your hint, for up to 30 days."),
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
