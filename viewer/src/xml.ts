/** Small helpers over the DOM, limited to what both browsers and the test parser support. */

export const kids = (el: Node, name?: string): Element[] =>
  Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (!name || (n as Element).tagName === name));

export const child = (el: Element | undefined, ...path: string[]): Element | undefined =>
  path.reduce<Element | undefined>((at, name) => (at ? kids(at, name)[0] : undefined), el);

export const text = (el: Element | undefined): string => el?.textContent?.trim() ?? "";
export const num = (el: Element | undefined): number => Number(text(el)) || 0;

export function make(doc: Document, name: string, content = "", attributes: Record<string, string> = {}): Element {
  const el = doc.createElement(name);
  if (content) el.appendChild(doc.createTextNode(content));
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  return el;
}

export const drop = (el: Element | undefined): void => { el?.parentNode?.removeChild(el); };

/** Puts `el` before the first child whose name is in `before`, or at the end. MusicXML fixes the order of a note's children. */
export function insertBefore(parent: Element, el: Element, before: string[]): void {
  parent.insertBefore(el, kids(parent).find((k) => before.includes(k.tagName)) ?? null);
}

const AFTER_DURATION = ["tie", "instrument", "footnote", "level", "voice", "type", "dot", "accidental", "time-modification", "stem", "notehead", "staff", "beam", "notations", "lyric", "play"];
/** What may follow this child of a note, for `insertBefore`. */
export const after = (name: string): string[] => AFTER_DURATION.slice(AFTER_DURATION.indexOf(name) + 1);

export function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.documentElement?.tagName !== "score-partwise") throw new Error("This is not a MusicXML score that the app can open.");
  return doc;
}

export const toXml = (doc: Document): string => {
  const out = new XMLSerializer().serializeToString(doc);
  return out.startsWith("<?xml") ? out : `<?xml version="1.0" encoding="UTF-8"?>\n${out}`;
};

/** A copy of the score without the words of these notes. */
export function withoutWords(xml: string, notes: Set<string>): string {
  const doc = parseXml(xml);
  for (const part of kids(doc.documentElement, "part")) for (const m of kids(part, "measure")) for (const n of kids(m, "note")) if (notes.has(n.getAttribute("id") ?? "")) for (const l of kids(n, "lyric")) drop(l);
  return toXml(doc);
}
