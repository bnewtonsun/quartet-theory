/**
 * The emotion wheel: a pop-up for finding the word for a feeling. Near the middle are the broad feelings, and each opens outward into finer
 * ones. It turns by finger, mouse, mouse wheel or keyboard, and the word beside the pointer is the chosen one.
 *
 * The idea of such a wheel comes from Gloria Willcox, "The Feeling Wheel" (Transactional Analysis Journal, 1982). The words, their order and
 * the drawing are ours, chosen for what songs are about.
 */
import { h, svg } from "./dom.ts";

/** Each broad feeling with its color (a hue), its four finer feelings, and two still finer ones for each of those. */
export const FEELINGS: [name: string, hue: number, finer: [string, string, string][]][] = [
  ["Joy", 90, [["Cheerful", "Sunny", "Merry"], ["Playful", "Teasing", "Mischievous"], ["Excited", "Eager", "Thrilled"], ["Proud", "Confident", "Triumphant"]]],
  ["Love", 5, [["Romantic", "Smitten", "Passionate"], ["Tender", "Gentle", "Caring"], ["Devoted", "Steadfast", "Cherishing"], ["Grateful", "Blessed", "Touched"]]],
  ["Peace", 150, [["Content", "Satisfied", "Cozy"], ["Safe", "Trusting", "At home"], ["Relieved", "Unburdened", "Forgiven"], ["Hopeful", "Reassured", "Optimistic"]]],
  ["Longing", 310, [["Dreamy", "Wishful", "Faraway"], ["Nostalgic", "Wistful", "Sentimental"], ["Homesick", "Uprooted", "Adrift"], ["Yearning", "Aching", "Pining"]]],
  ["Sadness", 255, [["Lonely", "Abandoned", "Forgotten"], ["Heartbroken", "Crushed", "Grieving"], ["Regretful", "Guilty", "Ashamed"], ["Weary", "Empty", "Resigned"]]],
  ["Fear", 200, [["Vulnerable", "Exposed", "Fragile"], ["Nervous", "Restless", "Shy"], ["Worried", "Uneasy", "Troubled"], ["Desperate", "Trapped", "Panicked"]]],
  ["Anger", 35, [["Hurt", "Betrayed", "Wronged"], ["Jealous", "Envious", "Suspicious"], ["Bitter", "Resentful", "Scornful"], ["Defiant", "Stubborn", "Furious"]]],
  ["Wonder", 60, [["Surprised", "Startled", "Astonished"], ["Curious", "Fascinated", "Puzzled"], ["Enchanted", "Spellbound", "Inspired"], ["Awed", "Humbled", "Reverent"]]],
];
/** The three rings from the middle out: their words, and how many finest words each word spans. */
export const RINGS: { words: string[]; span: number }[] = [
  { words: FEELINGS.map(([name]) => name), span: 8 },
  { words: FEELINGS.flatMap(([, , finer]) => finer.map(([name]) => name)), span: 2 },
  { words: FEELINGS.flatMap(([, , finer]) => finer.flatMap(([, a, b]) => [a, b])), span: 1 },
];
const COUNT = RINGS[2].words.length, STEP = 360 / COUNT, RADII = [60, 142, 234, 332], TAP = 7;
/** The finest word at the pointer when the wheel is turned so far. The pointer is at the right, where the words are level. */
export const placeAt = (turn: number): number => (Math.floor(-turn / STEP) % COUNT + COUNT) % COUNT;
/** How far to turn for a word to stand at the pointer, by the shorter way from where the wheel is. */
export function turnTo(ring: number, word: number, from: number): number {
  const to = -(word + 0.5) * RINGS[ring].span * STEP;
  return to + Math.round((from - to) / 360) * 360;
}
/** Adds a word to what is written already. */
export const withWord = (text: string, word: string): string => (text.trim() ? `${text.trim().replace(/[,;]$/, "")}, ${word.toLowerCase()}` : word);

/** The button that opens the wheel, with a small wheel in its colors. */
export function wheelButton(open: () => void, id = ""): HTMLButtonElement {
  const picture = svg("svg", { viewBox: "-12 -12 24 24", "aria-hidden": "true" }, ...FEELINGS.map(([, hue], i) => svg("path", { d: `M0 0L${at(12, i * 45)}A12 12 0 0 1 ${at(12, i * 45 + 45)}Z`, style: `fill: oklch(0.72 0.17 ${hue})` })), svg("circle", { r: 3.2, fill: "#fff" }));
  return h("button", { type: "button", class: "small wheel-button", id: id || undefined, onclick: open }, picture, "Emotion wheel");
}

const at = (radius: number, degrees: number): string => `${(radius * Math.cos(degrees * Math.PI / 180)).toFixed(2)} ${(radius * Math.sin(degrees * Math.PI / 180)).toFixed(2)}`;
/** Where the wheel stood last, so that it opens there again. */
let turn = turnTo(2, 0, 0), ring = 2;

export function openWheel(parent: HTMLElement, add: (word: string) => void): void {
  const words: { el: SVGElement; label: SVGElement; ring: number; word: number; middle: number; flipped: boolean | null }[] = [];
  RINGS.forEach((r, i) => r.words.forEach((name, k) => {
    const wide = r.span * STEP, from = k * wide, to = from + wide, [inner, outer] = [RADII[i], RADII[i + 1]];
    const label = svg("text", { "text-anchor": "middle", "dominant-baseline": "central" }, name);
    const el = svg("g", { class: `ring-${i}`, style: `--hue: ${FEELINGS[Math.floor(k * r.span / 8)][1]}` },
      svg("path", { d: `M${at(inner, from)}L${at(outer, from)}A${outer} ${outer} 0 0 1 ${at(outer, to)}L${at(inner, to)}A${inner} ${inner} 0 0 0 ${at(inner, from)}Z` }), label);
    words.push({ el, label, ring: i, word: k, middle: from + wide / 2, flipped: null });
  }));
  const disk = svg("g", {}, ...words.map((w) => w.el));
  // The sheet lies still over a narrow window with the wheel's right half in view, so that the words stay large.
  const narrow = matchMedia("(max-width: 700px)").matches;
  const wheel = svg("svg", { class: "wheel", viewBox: narrow ? "-20 -300 390 600" : "-340 -340 704 680", tabindex: 0, role: "slider", "aria-label": "Emotion wheel. Up and down turn it, left goes to a broader feeling and right to a finer one", "aria-valuemin": 1, "aria-valuemax": COUNT },
    disk, svg("circle", { class: "hub", r: RADII[0] - 3 }), svg("path", { class: "pointer", d: "M336 0l24 -13v26z" }));
  const trail = h("p", { class: "wheel-trail", "aria-hidden": "true" }), use = h("button", { type: "button", class: "strong", id: "wheel-add", onclick: () => { add(chosen()); dialog.close(); } });
  const dialog = h("dialog", { class: "emotions", "aria-labelledby": "wheel-title" }, h("h2", { id: "wheel-title" }, "Emotion wheel"),
    h("p", {}, "Spin the wheel or tap a word. The words get finer toward the edge."), wheel as unknown as HTMLElement,
    h("div", { class: "wheel-foot" }, trail, h("form", { method: "dialog" }, h("button", { class: "plain" }, "Cancel"), use)));

  const wordOf = (i: number): number => Math.floor(placeAt(turn) / RINGS[i].span), chosen = (): string => RINGS[ring].words[wordOf(ring)];
  const draw = (): void => {
    disk.setAttribute("transform", `rotate(${turn.toFixed(2)})`);
    for (const w of words) {
      // A word in the left half is turned around, so that none stands on its head.
      const seen = ((w.middle + turn) % 360 + 360) % 360, flipped = seen > 90 && seen < 270;
      if (flipped !== w.flipped) { w.flipped = flipped; w.label.setAttribute("transform", `rotate(${w.middle}) translate(${(RADII[w.ring] + RADII[w.ring + 1]) / 2})${flipped ? " rotate(180)" : ""}`); }
      w.el.classList.toggle("chosen", w.ring === ring && w.word === wordOf(ring));
    }
    const way = RINGS.slice(0, ring + 1).map((r, i) => r.words[wordOf(i)]);
    trail.replaceChildren(...way.flatMap((name, i) => [i ? " › " : "", i === ring ? h("b", {}, name) : name]));
    use.textContent = `Add “${chosen().toLowerCase()}”`;
    wheel.setAttribute("aria-valuenow", String(placeAt(turn) + 1));
    wheel.setAttribute("aria-valuetext", way.join(", "));
  };

  let frame = 0;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, stop = (): void => cancelAnimationFrame(frame);
  const glide = (to: number): void => {
    stop();
    if (still) { turn = to; draw(); return; }
    const from = turn, began = performance.now(), takes = Math.min(700, 180 + Math.abs(to - from) * 4);
    const move = (now: number): void => {
      const t = Math.min(1, Math.max(0, (now - began) / takes));
      turn = from + (to - from) * (1 - (1 - t) ** 3);
      draw();
      if (t < 1) frame = requestAnimationFrame(move);
    };
    frame = requestAnimationFrame(move);
  };
  const settle = (): void => glide(turnTo(ring, wordOf(ring), turn));
  /** Runs on after a push, slower and slower, and comes to rest with a word at the pointer. */
  const coast = (speed: number): void => {
    stop();
    if (still || Math.abs(speed) < 0.02) return settle();
    let before = performance.now(), pace = Math.max(-1.4, Math.min(1.4, speed));
    const move = (now: number): void => {
      const passed = Math.min(50, Math.max(0, now - before));
      before = now;
      turn += pace * passed;
      pace *= Math.exp(-passed / 650);
      draw();
      if (Math.abs(pace) > 0.015) frame = requestAnimationFrame(move); else settle();
    };
    frame = requestAnimationFrame(move);
  };

  const angle = (e: PointerEvent): number => {
    const m = (wheel as unknown as SVGSVGElement).getScreenCTM()!;
    return Math.atan2(e.clientY - m.f, e.clientX - m.e) * 180 / Math.PI;
  };
  let held: { id: number; x: number; y: number; angle: number; moved: boolean; target: Element; trace: [number, number][] } | null = null;
  wheel.addEventListener("pointerdown", (event) => {
    const e = event as PointerEvent;
    if (held || e.button) return;
    stop();
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, angle: angle(e), moved: false, target: e.target as Element, trace: [[e.timeStamp, turn]] };
    wheel.setPointerCapture(e.pointerId);
  });
  wheel.addEventListener("pointermove", (event) => {
    const e = event as PointerEvent;
    if (held?.id !== e.pointerId) return;
    if (!held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) < TAP) return;
    const now = angle(e);
    turn += held.moved ? ((now - held.angle + 540) % 360) - 180 : 0;
    held.moved = true;
    held.angle = now;
    held.trace = [...held.trace.filter(([t]) => e.timeStamp - t < 90), [e.timeStamp, turn]];
    draw();
  });
  const release = (event: Event): void => {
    const e = event as PointerEvent, was = held;
    if (was?.id !== e.pointerId) return;
    held = null;
    if (was.moved) { const trace = was.trace.filter(([t]) => e.timeStamp - t < 90), first = trace[0], last = trace.at(-1); return coast(first && last && last[0] > first[0] ? (last[1] - first[1]) / (last[0] - first[0]) : 0); }
    const tapped = words.find((w) => w.el.contains(was.target));
    if (tapped && e.type === "pointerup") { ring = tapped.ring; glide(turnTo(ring, tapped.word, turn)); } else settle();
  };
  wheel.addEventListener("pointerup", release);
  wheel.addEventListener("pointercancel", release);
  let resting = 0;
  wheel.addEventListener("wheel", (event) => {
    const e = event as WheelEvent;
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    stop();
    turn -= (e.deltaY || e.deltaX) * (e.deltaMode ? 3 : 0.08);
    draw();
    clearTimeout(resting);
    resting = window.setTimeout(() => { if (dialog.isConnected && !held) settle(); }, 160);
  }, { passive: false });
  wheel.addEventListener("keydown", (event) => {
    const e = event as KeyboardEvent, by = { ArrowUp: -1, ArrowDown: 1, PageUp: -8 / RINGS[ring].span, PageDown: 8 / RINGS[ring].span }[e.key];
    if (by) glide(turnTo(ring, wordOf(ring) + by, turn - by * RINGS[ring].span * STEP));
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { ring = Math.min(2, Math.max(0, ring + (e.key === "ArrowLeft" ? -1 : 1))); settle(); draw(); }
    else if (e.key === "Enter") use.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  dialog.addEventListener("close", () => { stop(); turn = turnTo(ring, wordOf(ring), turn); dialog.remove(); });
  parent.append(dialog);
  draw();
  dialog.showModal();
  wheel.focus({ preventScroll: true });
}
