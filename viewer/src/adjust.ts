/** The balance that a person sets: for one chord, which the song keeps, or for a kind of chord, which this computer keeps for every song. */
import type { Analysis, Chord } from "./contract.ts";
import { h } from "./dom.ts";
import { degreeName, pretty } from "./pitch.ts";

/** What a person wants for one kind of chord. `tones` has decibels for each number of the chord, and `singers` says whether the melody
 *  and the lowest note still stand out. */
export interface Rule { tones: Record<string, number>; singers: boolean }
/** By the kind of chord, such as "dominant-ninth". */
export type Rules = Record<string, Rule>;
/** The levels of the chord that begins at a place, by singer. */
export interface ByHand { measureId: string; offset: string; levels: Record<string, number> }

/** A kind of chord, such as a barbershop ninth, with its notes and their usual levels. `semitones` counts from the root. */
export interface ChordKind { id: string; name: string; group: string; tones: { degree: string; semitones: number; level: number }[] }
/** What the analyzer knows about kinds of chords. */
export interface ChordKinds {
  all: ChordKind[];
  /** The levels by a person's rule, in the order of the members. `melody` is the voice that has it. */
  levels(chord: Chord, rule: Rule, melody?: string): number[];
}

/** Where a project keeps the chords, as contract/schemas/balance.schema.json describes. */
export const BALANCE = "viewer/balance.json";
const VERSION = "0.34", KEPT = "barbershop.balanceRules";
/** The softest that a slider goes, in decibels. */
export const SOFTEST = -12;

const allowed = (x: unknown): x is number => typeof x === "number" && x >= -24 && x <= 0;
const levelsIn = (x: unknown): x is Record<string, number> => typeof x === "object" && x !== null && Object.keys(x).length > 0 && Object.values(x).every(allowed);

export function readByHand(bytes: Uint8Array | undefined): ByHand[] {
  if (!bytes) return [];
  try {
    const { chords } = JSON.parse(new TextDecoder().decode(bytes)) as { chords: ByHand[] };
    return chords.filter((c) => typeof c.measureId === "string" && typeof c.offset === "string" && levelsIn(c.levels));
  } catch { console.error("The balance set by hand in this project is damaged and was left out."); return []; }
}
export const writeByHand = (chords: ByHand[]): Uint8Array => new TextEncoder().encode(`${JSON.stringify({ contractVersion: VERSION, chords }, null, 1)}\n`);

export function readRules(): Rules {
  try {
    const all = Object.entries(JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Rules);
    return Object.fromEntries(all.filter(([, r]) => levelsIn(r?.tones) && typeof r.singers === "boolean"));
  } catch { return {}; }
}
export function writeRules(rules: Rules): void { try { localStorage.setItem(KEPT, JSON.stringify(rules)); } catch { /* They last for this visit only. */ } }

const placeOf = (c: { measureId: string; offset: string }): string => `${c.measureId} ${c.offset}`;

/** What the analyzer said, before a person's levels took its place. */
interface Usual { levels: (number | undefined)[]; why?: string }
const usual = new WeakMap<Chord, Usual>(), versions = new WeakMap<Analysis, string>();

/** Gives every chord the levels that count now. The chords stay the same objects, so that everything that points at them still does. */
export function setLevels(analysis: Analysis, byHand: ByHand[], rules: Rules, kinds: ChordKinds | undefined, melodyAt: (c: Chord, i: number) => string | undefined): void {
  const own = new Map(byHand.map((x) => [placeOf(x), x.levels]));
  let changed = false;
  analysis.chords.forEach((c, i) => {
    if (!usual.has(c)) usual.set(c, { levels: c.members.map((m) => m.level), why: c.balance });
    const was = usual.get(c)!, hand = own.get(placeOf(c)), rule = rules[c.quality];
    if (was.levels.some((x) => x === undefined)) return;
    const from = hand ? "chord" : rule && kinds ? "kind" : undefined;
    const levels = hand ? c.members.map((m, k) => hand[m.voice] ?? was.levels[k]) : from ? kinds!.levels(c, rule, melodyAt(c, i)) : was.levels;
    c.members.forEach((m, k) => { m.level = levels[k]; });
    if (from) { c.balanceFrom = from; delete c.balance; changed = true; } else { delete c.balanceFrom; if (was.why) c.balance = was.why; }
  });
  if (!versions.has(analysis)) versions.set(analysis, analysis.contractVersion);
  analysis.contractVersion = changed ? VERSION : versions.get(analysis)!;
}

/** The chords as the analyzer balanced them. */
export const usualChords = (chords: Chord[]): Chord[] => chords.map((c) => { const was = usual.get(c); return was ? { ...c, members: c.members.map((m, k) => ({ ...m, level: was.levels[k] })) } : c; });

/** The same notes sung again directly before or after a chord, with the chord itself. A person hears them as one chord. */
export function sameChord(chords: Chord[], c: Chord): Chord[] {
  const sound = (x: Chord): string => [x.name, ...x.members.map((m) => `${m.voice}${m.printed}`).sort()].join(), wanted = sound(c), at = chords.indexOf(c);
  let first = at, last = at;
  while (first > 0 && sound(chords[first - 1]) === wanted) first--;
  while (last < chords.length - 1 && sound(chords[last + 1]) === wanted) last++;
  return chords.slice(first, last + 1);
}

/** Puts levels on some chords, or takes them away, and leaves the others as they are. */
export function withLevels(all: ByHand[], chords: Chord[], levels: Record<string, number> | null): ByHand[] {
  const places = new Set(chords.map(placeOf));
  return [...all.filter((x) => !places.has(placeOf(x))), ...(levels ? chords.map(({ measureId, offset }) => ({ measureId, offset, levels })) : [])];
}

const inWords = (level: number): string => (level ? `${String(level).replace("-", "−")} dB` : "Full");

/** A slider for a level. `then` gets the level when it is let go. */
function levelSlider(id: string, name: string, about: string, level: number, then: (level: number) => void): HTMLElement {
  const said = h("output", { for: id }), words = (x: number): string => (x ? `${-x} decibels under full volume` : "full volume");
  const input = h("input", { type: "range", id, min: SOFTEST, max: 0, step: 0.5, value: Math.max(SOFTEST, level), oninput: () => show(Number(input.value)), onchange: () => then(Number(input.value)) });
  const show = (x: number): void => { said.textContent = inWords(x); input.setAttribute("aria-valuetext", words(x)); };
  show(level);
  return h("div", { class: "level-set" }, h("label", { for: id }, name, about && h("small", {}, about)), input, said);
}

export interface AdjustHost {
  chords(): Chord[];
  kinds?: ChordKinds;
  nameOf(voice: string): string;
  byHand(): ByHand[];
  /** Keeps new levels, and brings the music up to date. */
  keep(byHand: ByHand[]): void;
  /** Lets the chord be heard with its levels. */
  hear(c: Chord): void;
  redraw(): void;
  /** Opens the settings for every kind of chord, at this one. */
  toKinds(quality: string): void;
  /** True when learning tracks can come from singing that has another balance. */
  sungOtherwise(): boolean;
}

/** The part of the Chord tab where a person sets the balance of the chosen chord. */
export class Adjuster {
  open = false;
  private undo: { what: string; byHand: ByHand[] } | null = null;
  private readonly host: AdjustHost;
  constructor(host: AdjustHost) { this.host = host; }

  /** Forgets what belonged to the song before. */
  opened(): void { this.undo = null; }

  /** Whose levels a chord has, in a sentence. "" when they are the app's own. */
  whose(c: Chord): string {
    if (!c.balanceFrom) return "";
    return c.balanceFrom === "chord" ? "You set the balance of this chord by hand." : `This follows your setting for every ${this.host.kinds?.all.find((k) => k.id === c.quality)?.name ?? "chord of this kind"}.`;
  }

  /** Keeps a change. The panel is drawn again, so a slider gets its focus back. */
  private changed(c: Chord, byHand: ByHand[], id?: string): void {
    this.undo = null;
    this.host.keep(byHand);
    this.host.redraw();
    if (id) document.getElementById(id)?.focus({ preventScroll: true });
    this.host.hear(c);
  }

  view(c: Chord): Node[] {
    const all = this.host.byHand(), chords = this.host.chords(), same = sameChord(chords, c), there = new Set(chords.map(placeOf)), hand = all.filter((x) => there.has(placeOf(x))).length;
    const now = Object.fromEntries(c.members.map((m) => [m.voice, m.level ?? 0])), { undo } = this;
    return [h("section", { class: "adjust levels-set", id: "adjust", "aria-label": "Balance of this chord" },
      ...c.members.map((m) => levelSlider(`level-${m.voice}`, this.host.nameOf(m.voice), m.degree === "non-chord" ? "outside" : degreeName(m.degree), m.level ?? 0, (level) => this.changed(c, withLevels(all, same, { ...now, [m.voice]: level }), `level-${m.voice}`))),
      h("p", { class: "hint" }, `${same.length > 1 ? `The same chord comes ${same.length} times in a row here, and they all change together. ` : ""}This is saved with the song.`),
      h("div", { class: "row" }, h("button", { class: "small", id: "balance-hear", onclick: () => this.host.hear(c) }, "Hear it"),
        h("button", { class: "small", id: "balance-back", disabled: c.balanceFrom !== "chord", onclick: () => this.changed(c, withLevels(all, same, null)) }, "Back to automatic"),
        hand > same.length && h("button", { class: "small", id: "balance-back-all", onclick: () => { this.undo = { what: `The ${hand} chords that you set by hand are automatic again.`, byHand: all }; this.host.keep([]); this.host.redraw(); } }, `All ${hand} chords set by hand back to automatic`)),
      undo && h("p", { class: "hint", role: "status" }, `${undo.what} `, h("button", { class: "link", id: "balance-undo", onclick: () => { this.undo = null; this.host.keep(undo.byHand); this.host.redraw(); } }, "Undo")),
      this.host.sungOtherwise() && h("p", { class: "hint", id: "balance-sung" }, "Sung tracks already play with your balance here. Learning tracks get it when you have the song sung again and make them anew."),
      this.host.kinds && c.root !== null && h("p", { class: "hint" }, h("button", { class: "link", id: "to-kinds", onclick: () => this.host.toKinds(c.quality) }, "Change every chord of a type in Settings")))];
  }
}

export interface KindsHost {
  kinds: ChordKinds;
  rules(): Rules;
  /** Keeps new rules, and brings the music up to date. */
  keep(rules: Rules): void;
  /** How many chords of each kind the open song has. */
  count(quality: string): number;
  /** Plays notes together, each with its level. */
  hear(notes: { midi: number; level: number }[]): void;
}

const capital = (words: string): string => words.replace(/^./, (x) => x.toUpperCase());
/** What a note does in its chord, so that chords of a group can be changed together. */
const roleOf = (degree: string): string => (degree === "1" ? "Root" : /^(2|b?3|4)$/.test(degree) ? "Third or fourth" : /^[b#]?5$/.test(degree) ? "Fifth" : "Sixth, seventh or ninth");
/** Where a note sounds best above a root on C3. */
const placed = (semitones: number, degree: string): number => 48 + semitones + (degree === "13" || (semitones && semitones < 6 && degree !== "b5") ? 12 : 0);

/** The settings for the balance of every kind of chord, all in one place. `at` is the kind that is open first. */
export function kindsView(host: KindsHost, at?: string): HTMLElement {
  const { all } = host.kinds, box = h("div", { class: "chord-kinds", id: "balance-kinds" }), groups = Map.groupBy(all, (k) => k.group);
  /** A kind, or a whole group. */
  let open = all.some((k) => k.id === at) ? at! : all.toSorted((a, b) => host.count(b.id) - host.count(a.id))[0].id, undo: Rules | null = null;
  const ruleOf = (k: ChordKind): Rule => host.rules()[k.id] ?? { tones: Object.fromEntries(k.tones.map((t) => [t.degree, t.level])), singers: true };

  function put(rules: Rules, focus: string): void { undo = null; host.keep(rules); draw(focus); }
  function hear(k: ChordKind): void { const rule = ruleOf(k); host.hear(k.tones.map((t) => ({ midi: placed(t.semitones, t.degree), level: rule.tones[t.degree] ?? t.level }))); }

  function draw(focus?: string): void {
    const rules = host.rules(), top = box.querySelector(".kinds-list")?.scrollTop ?? 0;
    const pick = (id: string, name: string, about: string, changed: boolean, whole = false): HTMLElement => h("button", { type: "button", class: whole ? "whole-group" : undefined, id: `kind-${id}`, "aria-pressed": String(open === id), onclick: () => { open = id; draw(`kind-${id}`); } },
      h("span", {}, name, about && h("small", {}, about)), changed && h("b", {}, "Changed"));
    const list = h("div", { class: "kinds-list" }, ...[...groups].map(([group, kinds]) => h("div", { role: "group", "aria-label": group }, h("h3", {}, group),
      ...kinds.map((k) => { const n = host.count(k.id); return pick(k.id, capital(k.name), `${k.tones.map((t) => pretty(t.degree)).join(" ")}${n ? `, ${n} in this song` : ""}`, k.id in rules); }),
      group !== "Other chords" && pick(group, "All of these together", "", false, true))));
    const chosen = groups.get(open) ?? all.filter((k) => k.id === open), together = groups.has(open), example = chosen.find((k) => k.id in rules) ?? chosen[0];
    const now = chosen.map((k) => [k, ruleOf(k)] as const), touched = chosen.filter((k) => k.id in rules).length, changed = Object.keys(rules).length;
    /** Changes the notes that `fits` names, in every chosen kind. */
    const set = (id: string, fits: (degree: string) => boolean, level: number): void => {
      put({ ...rules, ...Object.fromEntries(now.map(([k, r]) => [k.id, { ...r, tones: Object.fromEntries(k.tones.map((t) => [t.degree, fits(t.degree) ? level : r.tones[t.degree] ?? t.level])) }])) }, id);
      hear(example);
    };
    const sliders = !together ? example.tones.map((t) => levelSlider(`tone-${t.degree}`, capital(degreeName(t.degree)), pretty(t.degree), ruleOf(example).tones[t.degree] ?? t.level, (to) => set(`tone-${t.degree}`, (d) => d === t.degree, to)))
      : [...new Set(chosen.flatMap((k) => k.tones.map((t) => roleOf(t.degree))))].map((role) => {
        const levels = now.flatMap(([k, r]) => k.tones.filter((t) => roleOf(t.degree) === role).map((t) => r.tones[t.degree] ?? t.level)), id = `tone-${role.split(/\W/)[0]}`;
        return levelSlider(id, role, new Set(levels).size > 1 ? "differs now" : "", levels[0], (to) => set(id, (d) => roleOf(d) === role, to));
      });
    const singers = h("input", { type: "checkbox", id: "balance-singers", checked: now.every(([, r]) => r.singers), onchange: () => put({ ...rules, ...Object.fromEntries(now.map(([k, r]) => [k.id, { ...r, singers: singers.checked }])) }, "balance-singers") });
    box.replaceChildren(h("p", { class: "hint" }, `All ${all.length} chord types that the app can name are in this list. These settings count in every song that you open on this computer. A chord that you set by hand in the Chord tab keeps its own balance.`),
      h("div", { class: "kinds-both" }, list, h("section", { class: "adjust levels-set", "aria-label": together ? open : capital(example.name) },
        h("h3", {}, together ? open : capital(example.name)), ...sliders,
        h("label", { class: "check", for: "balance-singers" }, singers, h("span", {}, "Bring out the melody and the lowest note", h("small", { class: "hint" }, "Notes above the melody get softer. Without the check mark, singers follow only the sliders."))),
        h("div", { class: "row" }, h("button", { type: "button", class: "small", id: "kind-hear", onclick: () => hear(example) }, together ? "Hear an example" : "Hear it"),
          h("button", { type: "button", class: "small", id: "kind-back", disabled: !touched, onclick: () => put(Object.fromEntries(Object.entries(rules).filter(([id]) => !chosen.some((k) => k.id === id))), "kind-hear") }, "Back to automatic")))),
      h("div", { class: "row" }, h("button", { type: "button", class: "small", id: "kinds-back", disabled: !changed, onclick: () => { host.keep({}); undo = rules; draw("kinds-undo"); } }, "All chord types back to automatic"),
        undo && h("span", { class: "hint", role: "status" }, "All chord types are automatic again. ", h("button", { type: "button", class: "link", id: "kinds-undo", onclick: () => put(undo!, "kinds-back") }, "Undo"))));
    box.querySelector(".kinds-list")!.scrollTop = top;
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }
  draw();
  requestAnimationFrame(() => box.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest" }));
  return box;
}

/** The window for the settings, with a tab for each part of them. */
export function settingsWindow(root: HTMLElement, tabs: { id: string; name: string; view: () => Node[] }[], first?: string): void {
  let open = tabs.find((t) => t.id === first) ?? tabs[0];
  const body = h("div", { class: "settings-body", id: "settings-body", role: "tabpanel" }), strip = h("div", { class: "ways", role: "tablist", "aria-label": "Settings" });
  const turn = (to: typeof open): void => {
    open = to;
    strip.replaceChildren(...tabs.map((t, i) => h("button", { type: "button", role: "tab", id: `settings-${t.id}`, "aria-controls": "settings-body", "aria-selected": String(t === open), tabindex: t === open ? 0 : -1, onclick: () => { turn(t); document.getElementById(`settings-${t.id}`)?.focus(); },
      onkeydown: ((e: KeyboardEvent) => { const next = { ArrowRight: i + 1, ArrowLeft: i + tabs.length - 1 }[e.key]; if (next !== undefined) { e.preventDefault(); turn(tabs[next % tabs.length]); document.getElementById(`settings-${open.id}`)?.focus(); } }) as EventListener }, t.name)));
    body.setAttribute("aria-labelledby", `settings-${open.id}`);
    body.replaceChildren(...open.view());
  };
  const dialog = h("dialog", { class: "ask settings", "aria-labelledby": "settings-title", onclose: () => dialog.remove() }, h("h2", { id: "settings-title" }, "Settings"), strip, body,
    h("form", { method: "dialog" }, h("div", { class: "row end" }, h("button", { class: "strong" }, "Done"))));
  root.append(dialog);
  turn(open);
  dialog.showModal();
}
