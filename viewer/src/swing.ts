/** The swing page of the song details: an amount for each stretch of the song, a picture of what it does, and a way to try it. */
import { h, svg } from "./dom.ts";
import type { Tone } from "./player.ts";
import type { Score } from "./score.ts";
import { isCompound, STRAIGHT, SWING } from "./signs.ts";

/** An amount of swing from a place on, as the share of the beat that the first of two eighths gets. Null takes the change away. `at` counts quarter notes. */
export interface SwingRow { measure: number; at: number; share: number | null }

/** Amounts that have a name. The ratios are those of the long note to the short one. */
export const FEELS: { share: number; name: string; ratio: string }[] = [
  { share: STRAIGHT, name: "Straight", ratio: "1:1" }, { share: 4 / 7, name: "Septuplet", ratio: "4:3" }, { share: 3 / 5, name: "Quintuplet", ratio: "3:2" },
  { share: 5 / 8, name: "Golden ratio", ratio: "5:3" }, { share: SWING, name: "Triplet", ratio: "2:1" }, { share: 3 / 4, name: "Hard swing", ratio: "3:1" },
];
const LEAST = 50, MOST = 75, NEAR = 1e-6;
const percent = (share: number): number => Number((share * 100).toFixed(1));
const named = (share: number): typeof FEELS[number] | undefined => FEELS.find((f) => Math.abs(f.share - share) < 0.0011);
/** An amount in words, such as "Triplet · 2:1 · 66.7%". */
export function feelInWords(share: number): string {
  const feel = named(share);
  return `${feel ? `${feel.name} · ${feel.ratio}` : `${share < 4 / 7 ? "Light" : share < 0.7 ? "Medium" : "Hard"} swing · ${(share / (1 - share)).toFixed(2)}:1`} · ${percent(share)}%`;
}
/** The amount for a place on the slider. A named one near it wins. */
export const snapped = (share: number): number => FEELS.find((f) => Math.abs(f.share - share) <= 0.006)?.share ?? share;

/** How many beats swing changes from one place to another: those of two even eighths for every singer who moves inside the beat. */
export function swungBeats(score: Score, from: { measure: number; at: number }, to?: { measure: number; at: number }): number {
  const quarter = score.ticksPerQuarter, after = (measure: number, beat: number, p: { measure: number; at: number }): boolean => measure > p.measure || measure === p.measure && beat >= p.at - NEAR;
  let count = 0;
  score.measures.forEach((m, measure) => {
    if (isCompound(m.meter) || measure < from.measure) return;
    const onsets = score.notes.filter((n) => n.measure === measure && n.pitch).map((n) => (n.start - m.start) / quarter);
    for (let beat = 0; beat < Math.floor(m.length / quarter + NEAR); beat++) {
      const inside = onsets.map((x) => x - beat).filter((x) => x > NEAR && x < 1 - NEAR);
      if (after(measure, beat, from) && !(to && after(measure, beat, to)) && inside.length && inside.every((x) => Math.abs(x - 0.5) < NEAR)) count++;
    }
  });
  return count;
}

/** One measure of eighth notes, "doo-ba, doo-ba", as tones, in seconds. */
export function pattern(beats: number, share: number, bpm: number): { tones: Tone[]; length: number } {
  const beat = 60 / bpm;
  return { length: beats * beat, tones: Array.from({ length: beats }, (_, i): Tone[] => [
    { voice: "swing", midi: i ? 64 : 67, start: i * beat, length: share * beat * 0.95 }, { voice: "swing", midi: 60, start: (i + share) * beat, length: (1 - share) * beat * 0.95, level: -3 },
  ]).flat() };
}

/** How the page is heard. `loop` asks for the next measure again and again, so that a change is heard while it plays. */
export interface Listen {
  loop(next: () => { tones: Tone[]; length: number }, onTime: (seconds: number) => void): Promise<void>;
  song(measure: number): Promise<void>;
  stop(): void;
}
/** Where a change begins: fields to choose it, or its name when it is there already. */
export interface Place { nodes: Node[]; name: string; of(): { measure: number; at: number } }

const WIDE = 640, HIGH = 118, EDGE = 8;

/** Draws a measure with its beats as pairs of a long and a short note. */
function picture(beats: number): { el: SVGElement; show(share: number): void; point(part: number | null): void } {
  const step = (WIDE - 2 * EDGE) / beats, line = svg("line", { y1: 14, y2: 82, class: "swing-now", visibility: "hidden" });
  const pairs = Array.from({ length: beats }, (_, i) => {
    const x = EDGE + i * step, long = svg("rect", { x: x + 1, y: 22, height: 52, rx: 5, class: "swing-long" }), short = svg("rect", { y: 30, height: 44, rx: 5, class: "swing-short" });
    const doo = svg("text", { y: 53, class: "swing-word on-long" }, "doo"), ba = svg("text", { y: 57, class: "swing-word" }, "ba"), and = svg("text", { y: 98, class: "swing-count" }, "&");
    return { x, long, short, doo, ba, and, all: [long, short, svg("line", { x1: x + step / 2, x2: x + step / 2, y1: 12, y2: 82, class: "swing-even" }), doo, ba, svg("text", { x: x + 9, y: 98, class: "swing-count beat" }, String(i + 1)), and] };
  });
  const el = svg("svg", { viewBox: `0 0 ${WIDE} ${HIGH}`, class: "swing-picture", role: "img" }, ...pairs.flatMap((p) => p.all), line);
  return {
    el,
    show(share) {
      for (const p of pairs) {
        const cut = p.x + share * step, mid = (a: number, b: number): string => String((a + b) / 2);
        p.long.setAttribute("width", String(share * step - 2));
        p.short.setAttribute("x", String(cut + 1));
        p.short.setAttribute("width", String((1 - share) * step - 2));
        p.doo.setAttribute("x", mid(p.x, cut));
        p.ba.setAttribute("x", mid(cut, p.x + step));
        p.and.setAttribute("x", String(cut + 8));
      }
      el.setAttribute("aria-label", `${beats} beats, each with two eighth notes. The first takes ${percent(share)} percent of the beat and the second ${percent(1 - share)}.`);
    },
    point(part) {
      line.setAttribute("visibility", part === null ? "hidden" : "visible");
      if (part !== null) for (const k of ["x1", "x2"]) line.setAttribute(k, String(EDGE + part * (WIDE - 2 * EDGE)));
    },
  };
}

export interface SwingPage { nodes: Node[]; of(): { swing: number; swings: SwingRow[] } }

/** `place` makes the fields for a new change, or null where the song is too short for one. `bpm` is the speed that the song begins with, in quarter notes. */
export function swingPage(s: { score: Score; swing: number; swings: SwingRow[]; place: ((fixed?: SwingRow) => Place) | null; bpm: () => number; listen: Listen }): SwingPage {
  const { score, listen } = s, { measures } = score, compound = measures.map((m) => isCompound(m.meter)), usual = measures.find((m) => !isCompound(m.meter));
  if (!usual) {
    const [beats, unit] = measures[0]?.meter ?? [6, 8];
    return { of: () => ({ swing: s.swing, swings: [] }), nodes: [h("p", { id: "swing-none" }, `This song is in ${beats}/${unit}. Its eighth notes are counted themselves, often in threes, so there are no pairs to swing. That meter already has the lilt that swing gives to 4/4.`)] };
  }
  interface Line { place: Place; share: number; el: HTMLElement; radio: HTMLInputElement; said: HTMLElement; fresh: boolean }
  const lines: Line[] = [], gone: SwingRow[] = [], rows = h("div", { class: "swing-rows", role: "radiogroup", "aria-label": "Where the swing begins or changes" });
  let count = 0, chosen: Line;
  const slider = h("input", { type: "range", id: "details-swing", min: LEAST, max: MOST, step: 0.1, "aria-label": "Amount of swing" });
  const ticks = h("div", { class: "swing-ticks" }, ...FEELS.map((f, i) => h("button", { type: "button", class: i % 2 ? "low" : "", style: `--at: ${(100 * f.share - LEAST) / (MOST - LEAST)}`, "data-share": percent(f.share), onclick: () => give(f.share) }, h("strong", {}, f.name), ` ${f.ratio}`)));
  const said = h("p", { class: "swing-said", role: "status" }), reach = h("p", { class: "hint", id: "swing-reach" }), times = h("p", { class: "hint", id: "swing-times" });

  const board = h("div", { class: "swing-board" }), meter = h("p", { class: "hint", id: "swing-meter" });
  let drawn: ReturnType<typeof picture> | null = null, beats = 0;
  const speed = h("input", { type: "range", id: "swing-speed", min: 50, max: 240, step: 1, "aria-label": "Tempo to try", value: Math.min(240, Math.max(50, s.bpm())) }), speedSaid = h("output", {});
  const even = h("input", { type: "checkbox", id: "swing-even" });
  const heard = (): number => (even.checked ? STRAIGHT : chosen.share);

  function paint(): void {
    const { share, place } = chosen, here = place.of(), meterHere = (compound[here.measure] ? usual! : measures[here.measure]).meter, now = Math.max(1, Math.round(meterHere[0] * 4 / meterHere[1])), bpm = Number(speed.value);
    if (now !== beats) { beats = now; drawn = picture(beats); board.replaceChildren(drawn.el); }
    drawn!.show(heard());
    slider.value = String(percent(share));
    slider.setAttribute("aria-valuetext", feelInWords(share));
    said.textContent = feelInWords(share);
    for (const t of ticks.querySelectorAll("button")) t.setAttribute("aria-pressed", String(Number(t.dataset.share) === percent(share)));
    for (const l of lines) l.said.textContent = feelInWords(l.share);
    rows.classList.toggle("alone", lines.length < 2);
    const next = lines.filter((l) => l !== chosen).map((l) => l.place.of()).filter((p) => p.measure > here.measure || p.measure === here.measure && p.at > here.at).sort((a, b) => a.measure - b.measure || a.at - b.at)[0], number = swungBeats(score, here, next);
    reach.textContent = number ? `This is about ${number} ${number === 1 ? "beat" : "beats"} ${lines.length < 2 ? "of the song" : "in this stretch"}: those with two plain eighth notes. All other rhythms are sung as written, also triplets and a dotted eighth with a sixteenth.` : `No beat ${lines.length < 2 ? "of the song" : "in this stretch"} has two plain eighth notes, so you won't hear a difference there.`;
    const long = Math.round(heard() * 60000 / bpm), short = Math.round((1 - heard()) * 60000 / bpm);
    times.textContent = `At this tempo, the first note lasts ${long} milliseconds and the second ${short}.${!even.checked && share > STRAIGHT && short < 90 ? " That is very short to sing. At such a tempo, less swing sounds more natural." : ""}`;
    speedSaid.textContent = `${bpm} quarter notes a minute`;
    meter.textContent = `One measure in ${meterHere.join("/")}. The dashed lines show where the second note falls when eighths are straight.`;
  }
  function give(share: number): void { chosen.share = share; even.checked = false; paint(); }
  function choose(line: Line): void { chosen = line; line.radio.checked = true; for (const l of lines) l.el.classList.toggle("chosen", l === line); paint(); }
  function add(place: Place, share: number, was: SwingRow | null, first = false): Line {
    const id = `swing-row-${++count}`, radio = h("input", { type: "radio", name: "swing-row", id, "aria-label": `Set the swing ${first ? "from the start" : was ? place.name : "of the new change"}`, onchange: () => choose(line) }), words = h("span", { class: "swing-amount" });
    const line: Line = { place, share, radio, said: words, fresh: !was && !first, el: h("div", { class: "detail-row swing-row", onclick: ((e: Event) => { if (!(e.target as Element).closest("button, select")) choose(line); }) as EventListener }, radio, ...place.nodes, words, !first && h("button", { type: "button", class: "small", "aria-label": `Remove the swing change ${was ? place.name : ""}`.trim(), onclick: () => {
      lines.splice(lines.indexOf(line), 1);
      if (was) gone.push({ ...was, share: null });
      line.el.remove();
      if (chosen === line) choose(lines[0]); else paint();
    } }, "Remove")) };
    line.el.addEventListener("change", (e) => { if (e.target instanceof HTMLSelectElement) choose(line); });
    lines.push(line);
    rows.append(line.el);
    return line;
  }
  const start = add({ name: "from the start", nodes: [h("strong", {}, "From the start")], of: () => ({ measure: 0, at: 0 }) }, s.swing, null, true);
  for (const c of s.swings) add(s.place!(c), c.share!, c);

  let dragging = false;
  slider.addEventListener("pointerdown", () => { dragging = true; });
  for (const over of ["pointerup", "pointercancel", "change"]) slider.addEventListener(over, () => { dragging = false; });
  slider.addEventListener("input", () => { const share = Number(slider.value) / 100; give(dragging ? snapped(share) : share); });
  slider.addEventListener("keydown", (e) => {
    const now = chosen.share, step = { ArrowRight: 0.005, ArrowUp: 0.005, ArrowLeft: -0.005, ArrowDown: -0.005 }[e.key];
    const to = step ? Math.round((now + step) * 1000) / 1000 : e.key === "PageUp" ? FEELS.find((f) => f.share > now + 0.001)?.share : e.key === "PageDown" ? FEELS.findLast((f) => f.share < now - 0.001)?.share : undefined;
    if (to === undefined) return;
    e.preventDefault();
    give(Math.min(MOST / 100, Math.max(LEAST / 100, to)));
  });
  speed.addEventListener("input", paint);
  even.addEventListener("change", paint);

  const play = h("button", { type: "button", class: "small", id: "swing-play" }, "Play the pattern"), song = h("button", { type: "button", class: "small", id: "swing-song" }, "Hear it in the song");
  let turn = 0;
  /** Plays until something else is asked for, and lets the same button stop it. */
  async function run(button: HTMLElement, name: string, act: () => Promise<void>): Promise<void> {
    const mine = ++turn, again = button.dataset.on === "yes";
    for (const [b, words] of [[play, "Play the pattern"], [song, "Hear it in the song"]] as const) { b.dataset.on = ""; b.textContent = words; }
    drawn!.point(null);
    listen.stop();
    if (again) return;
    button.dataset.on = "yes";
    button.textContent = "Stop";
    try { await act(); } finally { if (mine === turn) { button.dataset.on = ""; button.textContent = name; drawn!.point(null); } }
  }
  play.addEventListener("click", () => {
    let length = 1;
    void run(play, "Play the pattern", () => listen.loop(() => { const next = pattern(beats, heard(), Number(speed.value)); length = next.length; return next; }, (at) => { if (play.dataset.on === "yes") drawn!.point(Math.min(1, at / length)); }));
  });
  song.addEventListener("click", () => {
    // It begins where there is something to hear.
    const here = chosen.place.of(), first = measures.findIndex((_, i) => i >= here.measure && swungBeats(score, { measure: i, at: 0 }, { measure: i + 1, at: 0 }) > 0);
    void run(song, "Hear it in the song", () => listen.song(first < 0 ? here.measure : first));
  });
  choose(start);

  return {
    of: () => ({ swing: start.share, swings: [...gone, ...lines.filter((l) => l !== start).map((l) => ({ ...l.place.of(), share: l.share }))] }),
    nodes: [
      h("p", { class: "hint" }, "With swing, the first of two eighth notes is longer and the second comes late: “doo-ba, doo-ba”. The beat itself stays where it is, and only the “&” after it moves. The page still shows even eighths."),
      rows, s.place && h("button", { type: "button", class: "small", id: "details-add-swing", onclick: () => { const line = add(s.place!(), chosen.share, null); choose(line); line.el.querySelector("select")!.focus(); } }, "Add a swing change"),
      h("div", { class: "swing-slider" }, said, slider, ticks), reach, compound.some(Boolean) && h("p", { class: "hint" }, "Measures in a meter such as 6/8 stay as they are, because their eighth notes are counted themselves."),
      h("section", { class: "swing-try", "aria-label": "Try it" }, h("h3", {}, "See and hear it"),
        h("div", { class: "row" }, play, song, h("label", { class: "swing-check", for: "swing-even" }, even, "Straight, to compare")), board, meter, times,
        h("label", { class: "swing-tempo", for: "swing-speed" }, h("span", {}, "Tempo to try"), speed, speedSaid), h("p", { class: "hint" }, "This tempo is only for the pattern. It doesn't change the song.")),
      h("details", { class: "swing-more" }, h("summary", {}, "How much swing is right?"),
        h("p", {}, "There is no single right amount. Written instructions often say “triplet”, but real players move freely between straight and more than 3:1."),
        h("p", {}, "The tempo matters most. In recordings of jazz drummers, slow songs swung hard and fast songs were nearly straight. The short note hardly ever got shorter than about a tenth of a second. Try the tempo above to see how long yours is."),
        h("p", { class: "hint" }, "Source: ", h("a", { href: "https://acoustics.org/pressroom/httpdocs/137th/friberg.html", target: "_blank", rel: "noopener" }, "Friberg and Sundström, “Jazz drummers' swing ratio in relation to tempo”"), ", 1999.")),
    ].filter((n): n is HTMLElement => Boolean(n)),
  };
}
