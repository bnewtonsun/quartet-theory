/** Plain words for the help windows, turned into elements. */
import { h } from "./dom.ts";

/** A paragraph, a list, or steps to follow in order. Words between ** are bold. */
export type Block = string | string[] | { steps: string[] };

const words = (text: string): (Node | string)[] => text.split("**").map((part, i) => (i % 2 ? h("strong", {}, part) : part));
const items = (list: string[]): HTMLElement[] => list.map((t) => h("li", {}, ...words(t)));
export const prose = (blocks: Block[]): HTMLElement[] => blocks.map((b) =>
  typeof b === "string" ? h("p", {}, ...words(b)) : Array.isArray(b) ? h("ul", { class: "points" }, ...items(b)) : h("ol", { class: "points" }, ...items(b.steps)));
