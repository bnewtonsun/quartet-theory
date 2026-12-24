/** The circle of fifths, with the song's chords drawn as a path around it. */
import type { Analysis, Chord } from "./contract.ts";
import { pretty } from "./pitch.ts";

const NAMES = ["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"];
const SIZE = 360, MIDDLE = SIZE / 2, RADIUS = 138;
const TRAIL = 6;

const place = (fifths: number): number => ((fifths % 12) + 12) % 12;
const point = (p: number, r = RADIUS): [number, number] => {
  const angle = (p / 12) * 2 * Math.PI - Math.PI / 2;
  return [MIDDLE + r * Math.cos(angle), MIDDLE + r * Math.sin(angle)];
};
const fix = (n: number): string => n.toFixed(1);

/** The chords as separate events: repeats of a name and moments with no chord are skipped. */
export function steps(analysis: Analysis): Chord[] {
  const out: Chord[] = [];
  for (const c of analysis.chords) if (c.root !== null && c.name !== out.at(-1)?.name) out.push(c);
  return out;
}

function move(a: Chord, b: Chord, className: string, opacity = 1): string {
  const [p, q] = [place(a.fifthsFromC ?? 0), place(b.fifthsFromC ?? 0)];
  if (p === q) return "";
  const [x1, y1] = point(p, RADIUS - 21), [x2, y2] = point(q, RADIUS - 21);
  // Neighbors bend a little and far moves cross near the middle, but never through the name in the center.
  const apart = Math.min(Math.abs(p - q), 12 - Math.abs(p - q));
  const [mx, my] = [(x1 + x2) / 2 - MIDDLE, (y1 + y2) / 2 - MIDDLE];
  const away = Math.hypot(mx, my) || 1;
  const pull = apart > 4 ? 78 : away * 0.82;
  const [ux, uy] = away < 5 ? [-(y2 - y1) / (2 * RADIUS), (x2 - x1) / (2 * RADIUS)] : [mx / away, my / away];
  return `<path class="${className}" style="opacity:${opacity}" d="M${fix(x1)} ${fix(y1)}Q${fix(MIDDLE + ux * pull)} ${fix(MIDDLE + uy * pull)} ${fix(x2)} ${fix(y2)}"/>`;
}

/** `current` is any chord of the song. `run` limits the bright path to a named run of chords. */
export function circleSvg(analysis: Analysis, current: Chord | null, run: Chord[] | null): string {
  const all = steps(analysis);
  let now = -1;
  if (current) {
    const order = new Map(analysis.chords.map((c, i) => [c.id, i]));
    now = all.findLastIndex((c) => order.get(c.id)! <= order.get(current.id)!);
  }
  const counts = Array<number>(12).fill(0);
  const spelled = [...NAMES];
  for (const c of all) counts[place(c.fifthsFromC ?? 0)]++;
  for (const c of [...all].reverse()) spelled[place(c.fifthsFromC ?? 0)] = c.root!;
  const lit = all[now];
  if (lit) spelled[place(lit.fifthsFromC ?? 0)] = lit.root!;
  const key = analysis.keys[current?.keyIndex ?? 0];
  const home = key?.fifthsFromC === undefined ? -1 : place(key.fifthsFromC);
  const most = Math.max(1, ...counts);

  const faint = [...new Set(all.slice(1).map((c, i) => move(all[i], c, "faint")))].join("");
  let bright = "";
  if (run) bright = run.slice(1).map((c, i) => move(run[i], c, "run")).join("");
  else for (let i = Math.max(1, now - TRAIL + 1); i <= now; i++) bright += move(all[i - 1], all[i], "trail", (i - now + TRAIL) / TRAIL);

  const nodes = counts.map((count, p) => {
    const [x, y] = point(p);
    const on = lit && place(lit.fifthsFromC ?? 0) === p;
    const words = pretty(spelled[p]);
    const said = `${words}${p === home ? ", the home key" : ""}: ${count ? `${count} ${count === 1 ? "time" : "times"} in this song` : "not used in this song"}`;
    return `<g class="node${count ? " used" : ""}${on ? " on" : ""}" data-place="${p}"${count ? ` role="button" tabindex="0"` : ""} aria-label="${said}"><title>${said}</title>`
      + (p === home ? `<circle class="home" cx="${fix(x)}" cy="${fix(y)}" r="27"/>` : "")
      + `<circle class="spot" cx="${fix(x)}" cy="${fix(y)}" r="${count ? fix(15 + 6 * Math.sqrt(count / most)) : 13}"/><text x="${fix(x)}" y="${fix(y + 5.5)}">${words}</text></g>`;
  }).join("");
  const center = lit && current?.root ? pretty(current.name) : current ? "No chord" : "";
  return `<svg viewBox="0 0 ${SIZE} ${SIZE}" role="group" aria-label="Circle of fifths">${faint}${bright}${nodes}`
    + `<text class="center" x="${MIDDLE}" y="${MIDDLE + 6}" style="font-size:${center.length > 6 ? 28 : 40}px">${center}</text>`
    + (key ? `<text class="key" x="${MIDDLE}" y="${MIDDLE + 32}">in ${pretty(key.tonic)} ${key.mode}</text>` : "") + "</svg>";
}

/** The next chord after `current` whose root sits at this place on the circle, starting over at the end. */
export function nextAt(analysis: Analysis, current: Chord | null, p: number): Chord | undefined {
  const at = current ? analysis.chords.indexOf(current) : -1;
  return [...analysis.chords.slice(at + 1), ...analysis.chords.slice(0, at + 1)].find((c, i, list) =>
    c.root !== null && place(c.fifthsFromC ?? 0) === p && list[i - 1]?.name !== c.name);
}
