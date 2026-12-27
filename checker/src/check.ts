/** The check itself: which measures to look at, two looks at each difference, and the corrections that follow. */
import { corrections, Names, signCorrections, ties, type Verdict } from "./changes.ts";
import { CheckProblem, Claude, type Difference, guess, MODEL, type OddWord, type OtherSigns, type Question, type Settings, SHARED_WORDS, stopper, withHint } from "./claude.ts";
import { DOUBT, type Edit, isApplied, isPerson, type Reading } from "./contract.ts";
import { type Region, regions } from "./layout.ts";
import { lengthOf, type Printed, readLine, sameWord, writeLine } from "./line.ts";
import { cut, type NewCanvas, PAGE_WIDTH, pictureTokens } from "./picture.ts";
import { Corrected, inQuarters, type Measure, QUARTER, readScore, type Score } from "./score.ts";
import { otherMarks, readSigns, type Signs, signsText, writeSigns } from "./signs.ts";

export interface Song {
  /** The score exactly as the reader wrote it. */
  xml: string;
  reading: Reading;
  /** Every correction so far, by a person or an AI. */
  edits: Edit[];
  /** The word that each note has in the app's own recording, by note id, if the song has been sung. */
  sung?: Record<string, string>;
  /** Draws a page of the original file, this many pixels wide. Pages count from 1. */
  page(number: number, width: number): Promise<HTMLCanvasElement>;
}

/** "doubtful" looks only at measures with a note that the reader doubts and nobody has settled, or that do not add up. A list names measures by their ids. */
export type Scope = "doubtful" | "all" | { measures: string[] };

export interface Progress { done: number; total: number; dollars: number }

export interface Report {
  version: 1;
  model: string;
  scope: Scope;
  /** Dollars, from the tokens that Claude counted. */
  dollars: number;
  checked: string[];
  /** Measures that should have been looked at and were not. */
  unchecked: string[];
  /** Things the person should know that are not corrections. */
  remarks: { measureId?: string; message: string }[];
  /** What Claude says about the person's hint. */
  answers?: { measureId?: string; message: string }[];
  /** The recording is out of date in what the hint is about, so the song has to be sung again to hear it right. */
  singAgain?: boolean;
  /** The changes of this check, each by its `group`, or by its `id` if it has none. */
  changed?: string[];
  /** Why the check ended early, if it did. */
  stopped?: string;
}

export interface Result { edits: Edit[]; report: Report }

export interface Options extends Settings {
  scope: Scope;
  /** No new request is sent once the cost so far, with a generous guess for the requests under way, passes this. */
  maxDollars: number;
  /** What the person thinks is wrong, or wants Claude to look at, in their own words. */
  hint?: string;
  onProgress?: (p: Progress) => void;
  /** For use outside a browser. */
  newCanvas?: NewCanvas;
}

const AT_ONCE = 4;
/**
 * The tokens Claude writes per request, thinking included, and how many pictures need a second look. In the one real check so far, about 400
 * tokens were written per request and 3 of 10 pictures needed a second look. That page had no wrong notes, so these are a little higher.
 */
const WRITTEN = { look: 700, choose: 500 }, SECOND_LOOKS = 0.4, INSTRUCTIONS = 1900;
/** For the look at the words alone: the instructions, and what Claude writes. A guess, until a real check has measured it. */
const WORDS = { instructions: 900, written: 300 }, WORDS_WRITTEN_PER_LETTER = 0.25;
/** How much an AI's word counts in the corrections. These are fixed grades, not measured chances. */
const SURE = 0.95, SPLIT = 0.4, SAME = 0.9;

interface Plan { song: Song; score: Score; now: Corrected; regions: Region[]; missing: string[]; names: Map<string, string> }

function doubtful(song: Song, score: Score, now: Corrected): Set<string> {
  const out = new Set<string>(), settled = new Set(song.edits.filter((e) => isApplied(e) && isPerson(e) && e.field !== "lyric").map((e) => e.noteId));
  const add = (noteIds: string[]): void => { for (const id of noteIds) { const n = now.notes.get(id); if (n && !settled.has(id)) out.add(n.measure); } };
  for (const issue of song.reading.issues) {
    if (issue.noteIds.length) add(issue.noteIds);
    else if (issue.measureId && !song.edits.some((e) => e.op === "insert" && isApplied(e) && e.at?.measureId === issue.measureId)) out.add(issue.measureId);
  }
  for (const [id, n] of Object.entries(song.reading.notes)) if (Math.min(n.confidence.pitch, n.confidence.rhythm, n.confidence.voice) < DOUBT) add([id]);
  return new Set(score.measures.filter((m) => out.has(m.id) || song.reading.voices.some((v) => now.misfit(m, v.id)?.kind === "long")).map((m) => m.id));
}

function plan(song: Song, scope: Scope): Plan {
  const score = readScore(song.xml, song.reading.voices), now = Corrected.of(score, song.edits);
  const wanted = scope === "doubtful" ? doubtful(song, score, now) : new Set(score.measures.map((m) => m.id).filter((id) => scope === "all" || scope.measures.includes(id)));
  const found = regions(score, song.reading, wanted), shown = new Set(found.flatMap((r) => r.places.map((p) => p.measure)));
  return { song, score, now, regions: found, missing: [...wanted].filter((id) => !shown.has(id)), names: new Map(score.measures.map((m) => [m.id, `m${m.number || m.id}`])) };
}

/** The words of the measures to look at and of their neighbors, one line for each singer. Empty when there are none. */
function wordsOf({ song, score, now, regions: all, names }: Plan): string {
  const wanted = new Set(all.flatMap((r) => r.places.map((x) => x.measure)));
  const near = score.measures.filter((_, i) => [i - 1, i, i + 1].some((k) => wanted.has(score.measures[k]?.id ?? "")));
  return song.reading.voices.flatMap((v) => {
    const sung = near.map((m) => [m, now.line(m.id, v.id).filter((n) => n.word)] as const).filter(([, line]) => line.length);
    return sung.length ? [`${v.id}: ${sung.map(([m, line]) => `${names.get(m.id)} ${line.map((n) => n.word.replace(/^[^/]+/, (first) => first + (n.goesOn ? "-" : ""))).join(" ")}`).join(" | ")}`] : [];
  }).join("\n\n");
}

const pictureWidth = (r: Region): number => Math.min(2200, Math.max(900, r.area[2] * PAGE_WIDTH * 1.4));

/** What a check would look at, and roughly what it would cost. Sends nothing. */
export function estimate(song: Song, scope: Scope, model = MODEL): { measures: number; dollars: number } {
  const p = plan(song, scope), all = p.regions, words = wordsOf(p);
  const dollars = all.reduce((sum, r) => {
    // A page is about 1.3 times as high as it is wide.
    const width = pictureWidth(r), tokens = pictureTokens(width, (width * r.area[3] * 1.3) / r.area[2]) + INSTRUCTIONS + 150 * r.places.length;
    return sum + guess(model, tokens, WRITTEN.look) + SECOND_LOOKS * guess(model, tokens, WRITTEN.choose);
  }, words ? guess(model, WORDS.instructions + words.length / 2.5, WORDS.written + words.length * WORDS_WRITTEN_PER_LETTER) : 0);
  return { measures: all.reduce((sum, r) => sum + r.places.length, 0), dollars };
}

/** Such as "4", "3 1/3" or "1/2". */
const beats = (ticks: number): string => {
  const whole = Math.floor(ticks / QUARTER), rest = ticks % QUARTER;
  return [whole || !rest ? String(whole) : "", rest ? inQuarters(rest) : ""].filter(Boolean).join(" ");
};

const KEYS = { sharps: "F# C# G# D# A# E# B#".split(" "), flats: "Bb Eb Ab Db Gb Cb Fb".split(" ") };
const keyName = (fifths: number): string => (fifths ? (fifths > 0 ? KEYS.sharps : KEYS.flats).slice(0, Math.abs(fifths)).join(" ") : "no sharps or flats");

interface Doubt { measure: Measure; singer: string; now: string; page: string; printed: Printed[]; seen: string }
interface SignDoubt { measure: Measure; now: string; page: string; signs: Signs; seen: string }

export async function check(song: Song, options: Options): Promise<Result> {
  const claude = new Claude(options), p = plan(song, options.scope), { score, now, names } = p;
  const byName = new Map(score.measures.map((m) => [names.get(m.id)!, m])), singers = song.reading.voices;
  const report: Report = { version: 1, model: claude.model, scope: options.scope, dollars: 0, checked: [], unchecked: [...p.missing], remarks: [] };
  const settled: { doubt: Doubt; verdict: Verdict }[] = [];
  /** Lines of singers, as "m2/T": those with an open question, and those whose whole line Claude has compared with the page. */
  const asked = new Set<string>(), compared = new Set<string>();
  const hint = (options.hint ?? "").replace(/<\/?hint>/gi, "").trim();
  const newNames = new Names(score.notes.keys(), song.edits), edits: Edit[] = [];
  for (const id of p.missing) report.remarks.push({ measureId: id, message: "The place of this measure on the page is not known, so Claude could not look at it." });

  const lineOf = (measure: Measure, singer: string): string | null => writeLine(now.line(measure.id, singer), measure.full, score.octaves[singer] ?? 0, (n) => now.isTied(n));
  const nameOf = (singer: string): string => singers.find((v) => v.id === singer)?.name.toLowerCase() ?? singer;
  const about = (m: Measure): string => `${names.get(m.id)}, meter ${m.meter}${m.full === null ? " (a pickup, so not full)" : ""}, key signature ${keyName(m.fifths)}`;
  const say = (m: Measure, message: string): void => { report.remarks.push({ measureId: m.id, message }); };

  /** Said below a line in the reading, so that Claude knows where to look twice. */
  function warning(m: Measure, singer: string): string {
    const off = now.misfit(m, singer);
    if (!off) return "";
    return off.kind === "long" ? `(${singer} does not fit: these notes last ${beats(off.ticks)} quarter notes, but the measure has ${beats(off.full)}. At least one length is wrong.)`
      : `(${singer} may be misread: the program found notes and rests for only ${beats(off.ticks)} of ${beats(off.full)} quarter notes, and a rest was put in where nothing was found.)`;
  }

  /** What looked wrong in the words alone, by line, as "m2/T". */
  const odd = new Map<string, OddWord[]>();
  const plain = (word: string): string => word.trim().replace(/[-–—]+$/, "").toLowerCase();
  const oddities = (m: Measure, singer: string): string => {
    const all = odd.get(`${m.id}/${singer}`) ?? [];
    return all.length ? `(${singer}: these words look odd, so read them on the page. ${all.map((w) => `${w.syllable ? `"${w.syllable}"` : "Missing"}: ${w.why}`).join(" ")})` : "";
  };

  /** Reads the words of all singers as text. A picture shows a few measures, so words across lines and pages, and repeats, are only seen here. */
  async function readWords(): Promise<OddWord[]> {
    const text = wordsOf(p);
    if (!text) return [];
    const { value } = await claude.words(text), known = (w: OddWord): boolean => byName.has(w.measure) && singers.some((v) => v.id === w.singer);
    for (const w of [...value.doubts, ...value.spelling].filter(known)) {
      const line = `${byName.get(w.measure)!.id}/${w.singer}`;
      odd.set(line, [...(odd.get(line) ?? []), w]);
    }
    return value.spelling.filter(known);
  }

  /** Suggests a better spelling for syllables that the page has as they were read. Only a person decides to depart from the page. */
  function respell(spelling: OddWord[]): void {
    for (const w of spelling) {
      const measure = byName.get(w.measure)!.id, better = (w.better ?? "").trim().replace(/[-–—]+$/, "");
      if (!better || /[\s/]/.test(better) || plain(better) === plain(w.syllable) || !report.checked.includes(measure)) continue;
      for (const note of now.line(measure, w.singer)) note.word.split("/").forEach((word, i) => {
        const edit = { op: "set" as const, noteId: note.id, field: "lyric" as const, ...(i ? { verse: i + 1 } : {}), before: word, after: better };
        if (!word || plain(word) !== plain(w.syllable) || now.isAgainstPerson(edit)) return;
        if ([...song.edits, ...edits].some((e) => e.op === "set" && e.field === "lyric" && e.noteId === note.id && (e.verse ?? 1) === i + 1 && e.after === better)) return; // asked before
        edits.push({ ...edit, id: newNames.give("c"), by: { kind: "ai", name: claude.model }, status: "proposed", confidence: SPLIT, reason: `The page has “${word}”, but that looks like a spelling mistake: ${w.why}` });
      });
    }
  }

  async function picture(region: Region): Promise<Question["picture"]> {
    return cut(await song.page(region.page, PAGE_WIDTH), region, names, pictureWidth(region), options.newCanvas);
  }

  /** What the recording has in a measure. Whole words, so a word of two syllables is there twice. */
  const recorded = (measure: string): string => singers.flatMap((v) => {
    const words = now.line(measure, v.id).map((n) => song.sung?.[n.id]).filter(Boolean);
    return words.length ? [`${names.get(measure)} ${v.id}: ${words.join(" | ")}`] : [];
  }).join("\n");
  /** What each look found out about the hint, and differences that the second look did not confirm. */
  const findings: { measure: Measure; text: string }[] = [], kept: string[] = [];

  /** First look: the reading beside the page. `left` gets every line that Claude did not simply accept. */
  async function look(region: Region, left: Set<string>): Promise<{ notes: Doubt[]; signs: SignDoubt[] }> {
    const measures = region.places.map((x) => byName.get(names.get(x.measure)!)!);
    const text = measures.map((m) => [`${about(m)}:`, `signs: ${writeSigns(now.signs.get(m.id)!)}`, ...singers.flatMap((v) => {
      const line = lineOf(m, v.id);
      return line === null ? [`${v.id}: two notes at once, leave this line out`] : [`${v.id}: ${line}`, warning(m, v.id), oddities(m, v.id)].filter(Boolean);
    })].join("\n")).join("\n\n");
    const { value } = await claude.look({ picture: await picture(region), text: `The program's reading:\n\n${text}` },
      hint && withHint(hint, wordsOf({ ...p, regions: [region] }), p.regions.filter((r) => r !== region).flatMap((r) => r.places.map((x) => names.get(x.measure)!)).slice(0, 40), measures.map((m) => recorded(m.id)).filter(Boolean).join("\n")));
    const inWords = (words: string): string => words.trim().replace(/\bm(?=\d)/g, "measure ");
    const named = (words: string): Measure => [...words.matchAll(/\bm\w+/g)].map(([name]) => byName.get(name)).find((m) => m && measures.includes(m)) ?? measures[0];
    if (value.other.trim()) say(named(value.other), inWords(value.other));
    if (value.found?.trim()) findings.push({ measure: named(value.found), text: value.found.trim() });
    const doubts = new Map<string, Doubt>();
    for (const d of value.differences) {
      left.add(`${byName.get(d.measure)?.id}/${d.singer}`);
      const doubt = understand(d, measures);
      if (doubt) doubts.set(`${doubt.measure.id}/${doubt.singer}`, doubt);
    }
    return { notes: [...doubts.values()], signs: (value.signs ?? []).map((s) => understandSigns(s, measures)).filter((s) => s !== null) };
  }

  function understandSigns(d: OtherSigns, measures: Measure[]): SignDoubt | null {
    const measure = byName.get(d.measure), seen = d.seen.trim() || "The signs here differ from the page.";
    if (!measure || !measures.includes(measure)) return null;
    const mine = now.signs.get(measure.id)!, long = Math.max(measure.full ?? 0, ...singers.flatMap((v) => now.line(measure.id, v.id).map((n) => n.start + n.length))) / QUARTER;
    const signs = readSigns(d.printed, long);
    if (!signs) { say(measure, `Claude sees other signs here, but could not write them down in a form that the app knows: ${seen}`); return null; }
    // The same coda sign can be meant as the end of one measure or the start of the next. The reading has already decided that from the whole song.
    const at = score.measures.indexOf(measure), has = (i: number, sign: string): boolean => now.signs.get(score.measures[i]?.id ?? "")?.signs.includes(sign) ?? false;
    signs.signs = signs.signs.filter((s) => mine.signs.includes(s) || !(s === "coda" && has(at - 1, "to-coda")) && !(s === "to-coda" && has(at + 1, "coda")) && !(s === "segno" && has(at - 1, "dal-segno")));
    const { gone, more } = otherMarks(mine.marks, signs.marks);
    return signsText(signs.signs) === signsText(mine.signs) && !gone.length && !more.length ? null : { measure, now: writeSigns(mine), page: writeSigns(signs), signs, seen };
  }

  function understand(d: Difference, measures: Measure[]): Doubt | null {
    const measure = byName.get(d.measure), before = measure && lineOf(measure, d.singer);
    if (!measure || !measures.includes(measure)) return null;
    const printed = readLine(d.printed, score.octaves[d.singer] ?? 0), seen = d.seen.trim() || "This differs from the page.";
    const others = singers.filter((v) => v.id !== d.singer).map((v) => now.line(measure.id, v.id).at(-1)).map((n) => (n ? n.start + n.length : 0));
    if (!printed || before === null || lengthOf(printed) !== measure.full && (measure.full !== null || !others.includes(lengthOf(printed)))) {
      say(measure, `Claude sees something else for the ${nameOf(d.singer)} here, but could not write it down as notes that fill the measure: ${seen}`);
      return null;
    }
    const sung = printed.filter((x) => x.pitch), line = now.line(measure.id, d.singer);
    const same = sung.length === line.length && sung.every((x, i) => x.start === line[i].start && x.length === line[i].length && x.pitch === line[i].pitch && sameWord(line[i].word, x.word)
      && now.isTied(line[i]) === x.tied);
    if (same) compared.add(`${measure.id}/${d.singer}`);
    return same ? null : { measure, singer: d.singer, now: before!, page: d.printed.trim(), printed, seen };
  }

  /** Second look: the measure alone, enlarged, with both readings and no hint which is whose. */
  async function settle(region: Region, { notes, signs }: { notes: Doubt[]; signs: SignDoubt[] }): Promise<Edit[]> {
    const questions: Question[] = [], order: { doubt: Doubt | SignDoubt; page: "A" | "B" }[] = [];
    for (const place of region.places) {
      const mine = [...notes, ...signs].filter((d) => d.measure.id === place.measure);
      if (!mine.length) continue;
      const left = Math.max(0, place.left - 0.045), right = Math.min(1, place.right + 0.035);
      const lines = mine.map((doubt) => {
        const page = order.length % 2 ? "B" : "A";
        order.push({ doubt, page });
        const [a, b] = page === "A" ? [doubt.page, doubt.now] : [doubt.now, doubt.page];
        return `Question ${order.length}, ${"singer" in doubt ? `${nameOf(doubt.singer)} (${doubt.singer})` : "signs of the measure"}:\nA: ${a}\nB: ${b}`;
      });
      questions.push({ picture: await picture({ ...region, area: [left, region.area[1], right - left, region.area[3]], places: [place] }), text: `${about(mine[0].measure)}.\n${lines.join("\n")}` });
    }
    if (hint) questions[0].text = `${SHARED_WORDS}\n\n${questions[0].text}`;
    const { value, model } = await claude.choose(questions);
    return order.flatMap(({ doubt, page }, i) => {
      const given = value.choices.find((c) => c.question === i + 1)?.answer ?? "neither";
      // A reading that does not fit in the measure cannot be right, whatever the answer. Then a person has to look.
      const answer = given !== page && "singer" in doubt && now.misfit(doubt.measure, doubt.singer)?.kind === "long" ? "neither" : given;
      if (answer !== page && answer !== "neither") { // on a closer look, the reading was right
        if ("singer" in doubt) compared.add(`${doubt.measure.id}/${doubt.singer}`);
        kept.push(`${names.get(doubt.measure.id)}: ${doubt.seen}`);
        return [];
      }
      const verdict: Verdict = { sure: answer === page, confidence: answer === page ? SURE : SPLIT, reason: doubt.seen, model };
      if (!("singer" in doubt)) return signCorrections(now, doubt.measure.id, doubt.signs, verdict, [...song.edits, ...edits], newNames);
      if (answer === page) compared.add(`${doubt.measure.id}/${doubt.singer}`);
      settled.push({ doubt, verdict });
      const changes = corrections(now, doubt.measure.id, doubt.singer, doubt.printed, verdict, [...song.edits, ...edits], newNames);
      if (changes.some((e) => e.status === "proposed")) asked.add(`${doubt.measure.id}/${doubt.singer}`);
      return changes;
    });
  }

  /** The singers whose lines do not fill the measure even with the corrections so far, and about whom no question is open. */
  const misfits = (m: Measure): string[] => singers.map((v) => v.id).filter((v) => {
    const off = now.misfit(m, v), line = `${m.id}/${v}`;
    return off && !asked.has(line) && !(off.kind === "short" && compared.has(line)); // Claude saw that the empty part is a printed rest
  });

  /** Asks once more, for one measure alone, about lines that still do not fill it. */
  async function again(region: Region): Promise<void> {
    for (const place of region.places) {
      const measure = score.measures.find((m) => m.id === place.measure)!, off = misfits(measure).filter((v) => lineOf(measure, v) !== null);
      if (!off.length || claude.dollars >= options.maxDollars || options.signal?.aborted) continue;
      const left = Math.max(0, place.left - 0.045), right = Math.min(1, place.right + 0.035), alone: Region = { ...region, area: [left, region.area[1], right - left, region.area[3]], places: [place] };
      const lines = singers.flatMap((v) => [`${v.id}: ${lineOf(measure, v.id) ?? "two notes at once, leave this line out"}`, off.includes(v.id) ? warning(measure, v.id) : ""]).filter(Boolean);
      const { value } = await claude.look({ picture: await picture(alone), text: `The program's reading:\n\n${about(measure)}:\n${lines.join("\n")}\n\nThis is a second try, only for ${off.join(" and ")}. Give the whole line as it is printed for ${off.length > 1 ? "each of them" : "this singer"}, even if it matches the reading. Leave out the other singers and the signs.` });
      const doubts = value.differences.filter((d) => off.includes(d.singer)).map((d) => understand(d, [measure])).filter((d) => d !== null);
      if (doubts.length) edits.push(...(await settle(alone, { notes: doubts, signs: [] })));
    }
  }

  /** Says of each doubtful note that was left alone that it matches the page. */
  function confirm(region: Region, left: Set<string>): Edit[] {
    const out: Edit[] = [];
    for (const { measure } of region.places) for (const { id: singer } of singers) {
      if (left.has(`${measure}/${singer}`)) continue;
      if (misfits(score.measures.find((m) => m.id === measure)!).includes(singer)) continue; // it cannot be right as it is
      for (const n of now.line(measure, singer)) {
        const doubt = song.reading.notes[n.id]?.confidence;
        for (const [field, value, before] of [["pitch", doubt?.pitch, n.pitch!], ["duration", doubt?.rhythm, inQuarters(n.length)], ["voice", doubt?.voice, singer]] as const) {
          if (value === undefined || value >= DOUBT || now.isAgainstPerson({ op: "set", noteId: n.id, field })) continue;
          if ([...song.edits, ...edits].some((e) => e.op === "confirm" && e.noteId === n.id && e.field === field && e.after === before && isApplied(e))) continue;
          out.push({ id: newNames.give("c"), op: "confirm", noteId: n.id, field, before, after: before, by: { kind: "ai", name: claude.model }, status: "applied", confidence: SAME, reason: "Claude compared this note with the page and saw the same." });
        }
      }
    }
    return out;
  }

  let done = 0, underway = 0, stop: CheckProblem | null = null;
  const queue = [...p.regions], most = guess(claude.model, 8000, 4000);
  const progress = (): void => options.onProgress?.({ done, total: p.regions.length, dollars: claude.dollars });
  async function work(): Promise<void> {
    for (let region = queue.shift(); region; region = queue.shift()) {
      const ids = region.places.map((x) => x.measure);
      const tight = claude.dollars + (underway + 1) * most > options.maxDollars;
      if (!stop && tight && underway) { queue.unshift(region); return; } // the others go on, one fewer at a time
      if (!stop && tight) stop = new CheckProblem(`The check stopped to stay within about $${options.maxDollars.toFixed(2)}.`);
      if (!stop && options.signal?.aborted) stop = new CheckProblem("You stopped the check.");
      if (stop) { report.unchecked.push(...ids); continue; }
      underway++;
      try {
        const left = new Set<string>(), doubts = await look(region, left), found = doubts.notes.length + doubts.signs.length ? await settle(region, doubts) : [];
        edits.push(...found);
        // The first look counts even if this one fails. What is still wrong then is said at the end.
        try { await again(region); } catch (error) { stop ??= options.signal?.aborted ? new CheckProblem("You stopped the check.") : stopper(error); }
        edits.push(...confirm(region, left));
        report.checked.push(...ids);
      } catch (error) {
        report.unchecked.push(...ids);
        if (options.signal?.aborted) stop ??= new CheckProblem("You stopped the check.");
        else {
          const problem = stopper(error);
          if (problem) stop ??= problem;
          else { report.remarks.push({ measureId: ids[0], message: `Claude could not check ${ids.length === 1 ? "this measure" : `measures ${names.get(ids[0])!.slice(1)} to ${names.get(ids.at(-1)!)!.slice(1)}`}. Checking again may help.` }); }
        }
      }
      underway--;
      done++;
      progress();
    }
  }
  progress();
  let spelling: OddWord[] = [];
  // A help for the looks at the page. Without it they go on as they are.
  if (options.maxDollars >= 2 * most) try { spelling = await readWords(); } catch (error) { stop = options.signal?.aborted ? new CheckProblem("You stopped the check.") : stopper(error); }
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  for (const { doubt, verdict } of settled) edits.push(...ties(now, doubt.measure.id, doubt.singer, doubt.printed, verdict, [...song.edits, ...edits], newNames));
  respell(spelling);
  // TypeScript cannot see that the workers set it.
  const ended = stop as CheckProblem | null;
  if (ended && !report.checked.length) throw ended;

  // Nothing that cannot be right is passed over in silence.
  for (const m of score.measures) if (report.checked.includes(m.id)) for (const v of misfits(m)) {
    const { kind, ticks, full } = now.misfit(m, v)!;
    say(m, kind === "long" ? `The ${nameOf(v)}'s notes here last ${beats(ticks)} quarter notes, but the measure has room for ${beats(full)}. Claude could not settle it, so at least one length is still wrong. Compare them with the page.`
      : `The scanner found notes and rests for only ${beats(ticks)} of the ${beats(full)} quarter notes that the ${nameOf(v)} has here, and Claude could not settle it. Compare the lengths with the page.`);
  }

  const changes = edits.filter((e) => e.op !== "confirm"), made = changes.filter(isApplied);
  if (made.length) report.changed = [...new Set(made.map((e) => e.group ?? e.id))];
  if (hint && report.checked.length) await reply();

  /** One answer to the hint for the whole check. If it cannot be had, what the looks found has to do. */
  async function reply(): Promise<void> {
    const at = new Map(score.measures.map((m, i) => [m, i]));
    findings.sort((a, b) => at.get(a.measure)! - at.get(b.measure)!);
    const noteOf = (e: Edit) => now.notes.get(e.noteId ?? "") ?? score.notes.get(e.noteId ?? ""); // a deleted note is only in the score
    const measureOf = (e: Edit): string => names.get(e.at?.measureId ?? noteOf(e)?.measure ?? "") ?? "", singerOf = (e: Edit): string => e.voice ?? noteOf(e)?.singer ?? "";
    const list = (title: string, all: string[]): string => `${title}:\n${all.length ? [...new Set(all)].map((x) => `- ${x}`).join("\n") : "- none"}`;
    const said = (e: Edit): string => `${measureOf(e)} ${singerOf(e)}: ${e.op === "set" ? `${e.field} from "${e.before ?? ""}" to "${e.after ?? ""}"` : `${e.op} a note ${e.after ?? ""}`}`;
    const looked = score.measures.filter((m) => report.checked.includes(m.id) && (typeof options.scope === "object" || findings.some((f) => f.measure === m) || made.some((e) => measureOf(e) === names.get(m.id)))).slice(0, 12);
    const text = [`<hint>\n${hint}\n</hint>`, list("Found on the page", findings.map((f) => `${names.get(f.measure.id)}: ${f.text}`)), list("Changed", made.map(said)), list("Suggested, not changed", changes.filter((e) => e.status === "proposed").map(said)),
      list("Thought to differ at first, but a closer look showed that the reading is right", kept), list("Could not be looked at", report.unchecked.map((id) => names.get(id) ?? id)),
      `The reading as it is now:\n${looked.map((m) => singers.map((v) => `${names.get(m.id)} ${v.id}: ${lineOf(m, v.id) ?? "two notes at once"}`).join("\n")).join("\n")}`,
      song.sung ? `Words in the recording:\n${looked.map((m) => recorded(m.id)).filter(Boolean).join("\n")}` : "The app has not sung this song yet."].join("\n\n");
    const inWords = (words: string): string => words.trim().replace(/\bm(?=\d)/g, "measure ");
    try {
      if (ended || claude.dollars >= options.maxDollars) throw new Error("No more requests.");
      const { value } = await claude.answer(text);
      report.answers = [{ message: inWords(value.answer) }];
      if (value.singAgain && song.sung) report.singAgain = true;
    } catch { if (findings.length) report.answers = findings.map((f) => ({ measureId: f.measure.id, message: inWords(f.text) })); }
  }

  const place = new Map(score.measures.map((m, i) => [m.id, i]));
  const byPlace = (a: string | undefined, b: string | undefined): number => (place.get(a ?? "") ?? -1) - (place.get(b ?? "") ?? -1);
  report.checked.sort(byPlace);
  report.unchecked.sort(byPlace);
  report.remarks.sort((a, b) => byPlace(a.measureId, b.measureId));
  report.dollars = Math.round(claude.dollars * 1e4) / 1e4;
  if (ended) report.stopped = ended.message;
  return { edits, report };
}
