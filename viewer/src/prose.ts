/** Plain words for the help windows, turned into elements. */
import { h } from "./dom.ts";

/** A paragraph, a list, or steps to follow in order. Words between ** are bold. */
export type Block = string | string[] | { steps: string[] };

/** Turns the title of a page, which stands in quotation marks, into a link to it. Gives null for other words in quotation marks. */
export type LinkTo = (title: string) => HTMLElement | null;

const linked = (text: string, link?: LinkTo): (Node | string)[] => (link ? text.split(/“([^”]*)”/).map((part, i) => (i % 2 ? link(part) ?? `“${part}”` : part)) : [text]);
const words = (text: string, link?: LinkTo): (Node | string)[] => text.split("**").flatMap((part, i) => (i % 2 ? [h("strong", {}, part)] : linked(part, link)));
const items = (list: string[], link?: LinkTo): HTMLElement[] => list.map((t) => h("li", {}, ...words(t, link)));
export const prose = (blocks: Block[], link?: LinkTo): HTMLElement[] => blocks.map((b) =>
  typeof b === "string" ? h("p", {}, ...words(b, link)) : Array.isArray(b) ? h("ul", { class: "points" }, ...items(b, link)) : h("ol", { class: "points" }, ...items(b.steps, link)));
