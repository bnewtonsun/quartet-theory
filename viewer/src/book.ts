/** Choosing one song from a songbook: the list of its songs, and a look at the pages before any of them is read. */
import { h } from "./dom.ts";
import type { Pages } from "./pages.ts";
import { type BookSearch, pageRange, searchWords } from "./range.ts";

export { type BookSearch, searchWords };

/** Where a song is, with pages counted from the start of the file. */
export interface BookSong { title: string; first: number; last: number }
export type Choice = BookSong | "whole";

/** A PDF of its own with some pages of a book. */
export async function takePages(book: Uint8Array, first: number, last: number): Promise<Uint8Array<ArrayBuffer>> {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  // Many books may be opened by anyone but are encrypted all the same. An empty password opens those.
  const from = await PDFDocument.load(book, { ignoreEncryption: true }).then((pdf) => pdf.isEncrypted ? PDFDocument.load(book, { password: "" }) : pdf);
  const pdf = await PDFDocument.create();
  for (const page of await pdf.copyPages(from, Array.from({ length: last - first + 1 }, (_, i) => first - 1 + i))) pdf.addPage(page);
  return await pdf.save() as Uint8Array<ArrayBuffer>;
}

/** Shows the songs and the pages. Gives null when the person cancels. `trouble` says why there is no list. */
export function chooseSong(root: HTMLElement, name: string, songs: BookSong[], pages: Pages, trouble = ""): Promise<Choice | null> {
  return new Promise((resolve) => {
    const count = pages.count;
    let first = songs[0]?.first ?? 1, last = songs[0]?.last ?? 1, chosen: BookSong | null = songs[0] ?? null, turn = 0;
    const search = h("input", { type: "search", placeholder: "Find a song", "aria-label": "Find a song", oninput: () => filter() });
    const none = h("p", { class: "quiet", hidden: true }, "No song in the list has these words.");
    const rows = songs.map((s) => ({ song: s, button: h("button", { type: "button", onclick: () => take(s) }, h("span", {}, s.title), h("small", {}, s.first === s.last ? `page ${s.first}` : `pages ${s.first}–${s.last}`)) }));
    const list = h("div", { class: "book-songs", role: "group", "aria-label": "Songs in this book" }, ...rows.map((r) => r.button), none);
    const from = h("input", { type: "number", id: "book-from", min: 1, max: count, onchange: () => type() }), to = h("input", { type: "number", id: "book-to", min: 1, max: count, onchange: () => type() });
    const strip = h("div", { class: "book-pages", tabindex: 0, role: "group", "aria-label": "Pages" });
    const heading = h("h3", { "aria-live": "polite" });
    const go = h("button", { value: "go", class: "strong" });
    const dialog = h("dialog", { class: "book", "aria-labelledby": "book-title" },
      h("h2", { id: "book-title" }, songs.length ? "Which song do you want to open?" : "Which pages do you want to open?"),
      h("p", { class: "quiet" }, songs.length ? `${name} has ${songs.length} songs, as far as the app can see. Only the pages of your song are read.` : `${trouble || `The app found no song titles in ${name}.`} Enter the pages of one song, counted from the start of the file.`),
      h("div", { class: songs.length ? "book-main" : "book-main alone" },
        songs.length > 0 && h("div", { class: "book-list" }, songs.length > 10 && search, list),
        h("div", { class: "book-look" }, heading,
          h("div", { class: "book-range" }, h("label", { for: "book-from" }, "From page"), from, h("label", { for: "book-to" }, "to"), to, h("span", { class: "quiet" }, `of ${count} in the file`)), strip)),
      h("form", { method: "dialog" }, h("button", { value: "whole", class: "plain" }, `Read all ${count} pages`), h("button", { value: "", class: "plain" }, "Cancel"), go));

    function filter(): void {
      const words = search.value.toLowerCase().split(/\s+/);
      for (const r of rows) r.button.hidden = !words.every((w) => r.song.title.toLowerCase().includes(w));
      none.hidden = rows.some((r) => !r.button.hidden);
    }
    function take(song: BookSong): void { [chosen, first, last] = [song, song.first, song.last]; paint(true); }
    function type(): void {
      const [a, b] = [Math.round(Number(from.value)), Math.round(Number(to.value))];
      if (a !== first && a > last) last = a; // a new beginning past the old end starts over
      else last = b;
      first = a;
      [first, last] = [Math.min(count, Math.max(1, first || 1)), Math.min(count, Math.max(1, last || 1))];
      if (last < first) first = last;
      paint(true);
    }
    /** A page in the strip. Those just before and after can be added, and the outer ones left out. */
    function sheet(n: number, mine: number): HTMLElement {
      const inside = n >= first && n <= last, edge = inside && first !== last && (n === first || n === last);
      const frame = h("div", { class: "sheet-frame" });
      void pages.page(n, 420).then((c) => {
        if (mine !== turn) return;
        const copy = h("canvas", { role: "img", "aria-label": `Page ${n}` });
        [copy.width, copy.height] = [c.width, c.height];
        copy.getContext("2d")!.drawImage(c, 0, 0);
        frame.replaceChildren(copy);
      }, (e: unknown) => { console.error(e); frame.textContent = "This page can't be shown."; });
      const change = inside ? edge && h("button", { type: "button", onclick: () => { if (n === first) first++; else last--; paint(false); } }, "Leave out")
        : h("button", { type: "button", onclick: () => { if (n < first) first = n; else last = n; paint(false); } }, "Add this page");
      return h("figure", { class: inside ? "" : "outside" }, frame, h("figcaption", {}, h("span", {}, `Page ${n}`), change));
    }
    function paint(fromStart: boolean): void {
      const mine = ++turn, at = strip.scrollLeft;
      for (const r of rows) r.button.setAttribute("aria-pressed", String(r.song === chosen));
      [from.value, to.value] = [String(first), String(last)];
      heading.textContent = chosen?.title ?? (first === last ? `Page ${first}` : `Pages ${first} to ${last}`);
      go.textContent = `Open ${last - first + 1 === 1 ? "this page" : `these ${last - first + 1} pages`}`;
      strip.replaceChildren(...pageRange(first, last, count).map((n) => n === null ? h("p", { class: "quiet" }, "…") : sheet(n, mine)));
      if (fromStart) strip.scrollLeft = first > 1 ? (strip.children[1] as HTMLElement).offsetLeft - strip.offsetLeft - 60 : 0; else strip.scrollLeft = at;
    }

    dialog.addEventListener("close", () => {
      turn++;
      dialog.remove();
      resolve(dialog.returnValue === "whole" ? "whole" : dialog.returnValue === "go" ? { title: chosen?.title ?? "", first, last } : null);
    });
    root.append(dialog);
    dialog.showModal();
    paint(true);
    (songs.length > 10 ? search : rows[0]?.button ?? from).focus();
  });
}
