/** A person's own notes about the whole song, with headings, bold words and lists. They are kept with the song as a small part of Markdown. */
import { h } from "./dom.ts";

export const SONG_NOTES = "viewer/song-notes.md";
export interface Run { text: string; bold: boolean }
export interface Block { kind: "text" | "heading" | "item"; runs: Run[] }

const MARKS = { text: "", heading: "# ", item: "- " } as const;
const escaped = (words: string): string => words.replace(/[\\*]/g, "\\$&");

/** Puts neighbors that look alike together. */
function joined(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) if (r.text) { if (out.at(-1)?.bold === r.bold) out.at(-1)!.text += r.text; else out.push({ ...r }); }
  return out;
}

export function writeBlocks(blocks: Block[]): string {
  const lines = blocks.map(({ kind, runs }) => {
    // Spaces at the edge of bold words stand outside of the stars, as Markdown wants it.
    const words = joined(runs).map((r) => (r.bold && r.text.trim() ? r.text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a: string, b: string, c: string) => `${a}**${escaped(b)}**${c}`) : escaped(r.text))).join("").trim();
    return MARKS[kind] + (kind === "text" ? words.replace(/^([#-])(?= )/, "\\$1") : words);
  });
  const text = lines.map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return /[^\s#-]/.test(text) ? `${text}\n` : "";
}

export function readBlocks(markdown: string): Block[] {
  return markdown.trim() ? markdown.replace(/\r\n?/g, "\n").trim().split("\n").map((line): Block => {
    const kind = /^#+ /.test(line) ? "heading" : /^[-*] /.test(line) ? "item" : "text", runs: Run[] = [];
    let bold = false;
    for (const [piece] of (kind === "text" ? line : line.replace(/^(#+|[-*]) /, "")).matchAll(/\\[\\*#-]|\*\*|[\s\S]/g)) {
      if (piece === "**") bold = !bold; else runs.push({ text: piece.length === 2 && piece[0] === "\\" ? piece[1] : piece, bold });
    }
    return { kind, runs: joined(runs) };
  }) : [];
}

/** What stands in the box, however the browser has built it. */
function blocksIn(box: HTMLElement): Block[] {
  const out: Block[] = [];
  let open: Block | null = null;
  const begin = (kind: Block["kind"]): Block => { out.push(open = { kind, runs: [] }); return open; };
  const walk = (node: Node, kind: Block["kind"], bold: boolean): void => {
    for (const child of node.childNodes) {
      if (child instanceof Text) { const text = child.data.replace(/[\n\u00a0]/g, " "); if (text && (open || text.trim())) (open ?? begin(kind)).runs.push({ text, bold }); continue; }
      if (!(child instanceof HTMLElement)) continue;
      const tag = child.tagName, weight = child.style.fontWeight, strong = tag === "B" || tag === "STRONG" || (weight ? weight === "bold" || Number(weight) >= 600 : bold);
      if (tag === "BR") { if (open) open = null; else { begin(kind); open = null; } continue; }
      if (/^(DIV|P|H\d|LI)$/.test(tag)) { open = null; const inside = tag === "LI" ? "item" : tag[0] === "H" ? "heading" : kind, before = out.length; walk(child, inside, strong); if (out.length === before) begin(inside); open = null; } else if (tag === "UL" || tag === "OL") { open = null; walk(child, "item", bold); open = null; } else walk(child, kind, strong);
    }
  };
  walk(box, "text", false);
  return out;
}

function fill(box: HTMLElement, blocks: Block[]): void {
  let list: HTMLElement | null = null;
  box.replaceChildren();
  for (const { kind, runs } of blocks) {
    const inside = runs.length ? runs.map((r) => (r.bold ? h("b", {}, r.text) : r.text)) : [h("br")];
    if (kind !== "item") { list = null; box.append(h(kind === "heading" ? "h3" : "div", {}, ...inside)); continue; }
    if (!list) box.append(list = h("ul"));
    list.append(h("li", {}, ...inside));
  }
}

/** A box to write in, with buttons for the formatting. `of` gives the notes as they are to be saved. */
export function notesBox(markdown: string): { el: HTMLElement; of(): string } {
  const box = h("div", { class: "notes-box", id: "details-notes", contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-labelledby": "details-notes-name", "aria-describedby": "details-notes-about", "data-empty": "For example, what the song is about, or what you agreed on in rehearsal" });
  fill(box, readBlocks(markdown));
  const inHeading = (): boolean => { const at = getSelection()?.anchorNode; return Boolean(at && box.contains(at) && (at instanceof Element ? at : at.parentElement)?.closest("h3")); };
  // There is no newer way to do this in an editable box that also keeps the browser's own undo.
  const act = (command: string, value?: string): void => { box.focus(); document.execCommand("styleWithCSS", false, "false"); document.execCommand(command, false, value); paint(); };
  const button = (id: string, name: Node | string, about: string, press: () => void): HTMLButtonElement => h("button", { type: "button", class: "small", id, title: about, "aria-label": about, onmousedown: (e: Event) => e.preventDefault(), onclick: press }, name);
  const bold = button("notes-bold", h("b", {}, "Bold"), "Bold (Ctrl+B)", () => act("bold")), heading = button("notes-heading", "Heading", "Heading", () => act("formatBlock", inHeading() ? "div" : "h3")), list = button("notes-list", "• List", "List", () => act("insertUnorderedList"));
  function paint(): void {
    const here = box.contains(getSelection()?.anchorNode ?? null);
    bold.setAttribute("aria-pressed", String(here && document.queryCommandState("bold") && !inHeading()));
    heading.setAttribute("aria-pressed", String(here && inHeading()));
    list.setAttribute("aria-pressed", String(here && document.queryCommandState("insertUnorderedList")));
    box.classList.toggle("empty", !box.textContent!.trim() && !box.querySelector("li, h3"));
  }
  for (const on of ["input", "keyup", "mouseup", "focus"]) box.addEventListener(on, paint);
  // Text from elsewhere comes without its looks.
  box.addEventListener("paste", (e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? ""); });
  box.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); });
  // Only the formatting that is kept.
  box.addEventListener("beforeinput", (e) => { if (/^format(Italic|Underline|StrikeThrough|FontColor|FontName)/.test(e.inputType)) e.preventDefault(); });
  paint();
  return { of: () => writeBlocks(blocksIn(box)), el: h("div", { class: "own-notes" }, h("div", { class: "row" }, h("strong", { id: "details-notes-name" }, "Your notes"), bold, heading, list), box,
    h("p", { class: "hint", id: "details-notes-about" }, "They are saved with the song and printed at the end of the clean copy, apart from what the page says.")) };
}
