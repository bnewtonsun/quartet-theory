type Child = Node | string | null | undefined | false;
type Props = Record<string, string | number | boolean | EventListener | undefined>;

/** Builds an element. Props that start with "on" are listeners, and false or undefined leaves an attribute out. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

/** Builds a part of a drawing. */
export function svg(tag: string, props: Record<string, string | number>, ...inside: (Node | string)[]): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, String(v));
  el.append(...inside);
  return el;
}

const PATHS: Record<string, string> = {
  play: "M7 4.5v15l12-7.5z", pause: "M6.5 5h4v14h-4zM13.5 5h4v14h-4z", stop: "M6 6h12v12H6z",
  // The tabs: a chord on its stem, a check mark, a pitch pipe with its holes, a microphone, headphones and a written page.
  chord: "M4 9a4.4 2.8 0 1 0 8.8 0a4.4 2.8 0 1 0-8.8 0zM4 14.4a4.4 2.8 0 1 0 8.8 0a4.4 2.8 0 1 0-8.8 0zM4 19.8a4.4 2.8 0 1 0 8.8 0a4.4 2.8 0 1 0-8.8 0zM12.8 2h1.8v18h-1.8zM14.6 2c.4 3 4.6 3.6 4.2 8.2-1-2.4-3-3-4.2-3.2z",
  check: "M9.4 19.2 2.8 12.6 5 10.4l4.4 4.4L19 5.2l2.2 2.2z",
  first: "M12 1.5a10.5 10.5 0 1 0 0 21a10.5 10.5 0 1 0 0-21zM12 8a4 4 0 1 1 0 8a4 4 0 1 1 0-8zM12 3a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM12 18.4a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM4.3 10.7a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM19.7 10.7a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM6.6 5.3a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM17.4 5.3a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM6.6 16.1a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6zM17.4 16.1a1.3 1.3 0 1 1 0 2.6a1.3 1.3 0 1 1 0-2.6z",
  sing: "M12 2a3.6 3.6 0 0 0-3.6 3.6v5.8a3.6 3.6 0 0 0 7.2 0V5.6A3.6 3.6 0 0 0 12 2zM5.2 10.8h1.9a4.9 4.9 0 0 0 9.8 0h1.9a6.8 6.8 0 0 1-5.85 6.73V20H16.5v2h-9v-2h3.55v-2.47A6.8 6.8 0 0 1 5.2 10.8z",
  tracks: "M12 3a9.3 9.3 0 0 0-9.3 9.3V18.5A2.5 2.5 0 0 0 5.2 21H7.8a1.2 1.2 0 0 0 1.2-1.2V14a1.2 1.2 0 0 0-1.2-1.2H4.8v-.5a7.2 7.2 0 0 1 14.4 0v.5H16.2A1.2 1.2 0 0 0 15 14v5.8a1.2 1.2 0 0 0 1.2 1.2h2.6a2.5 2.5 0 0 0 2.5-2.5V12.3A9.3 9.3 0 0 0 12 3z",
  notes: "M5 2.5h10l4 4V21.5H5zM8 9v1.8h8V9zM8 12.6v1.8h8v-1.8zM8 16.2V18h5v-1.8z",
  start: "M6 5h2.5v14H6zM19 5v14L9.5 12z", down: "M6 9.5l6 6 6-6-1.4-1.4L12 12.7 7.4 8.1z", menu: "M3.5 6h17v2h-17zM3.5 11h17v2h-17zM3.5 16h17v2h-17z",
};
export function icon(name: keyof typeof PATHS): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", PATHS[name]);
  path.setAttribute("fill-rule", name === "first" || name === "notes" ? "evenodd" : "nonzero");
  svg.append(path);
  return svg;
}
