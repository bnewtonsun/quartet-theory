/** A basic spell check: finds sung words that no word list knows, because they are often misread on the page. */
import type { Edit } from "./contract.ts";
import { decisions, isApplied, isPerson } from "./edits.ts";
import { decide } from "./review.ts";
import type { Note, Score } from "./score.ts";

/** Known words in lower case. `common` holds the everyday ones, which are suggested first. */
export interface WordList { common: Set<string>; all: Set<string> }

/** One place where a word is sung: a note for each of its syllables. */
interface Sung { notes: Note[]; verse: number; texts: string[]; plain: string }

/** A word that may be misread, with every place that has it. */
export interface WordDoubt {
  key: string;
  /** The word as it is printed now, or a few examples of signs that were taken for words. */
  word: string;
  places: Sung[];
  /** Likely words, the best first. What another singer has at the same moment comes before all others. */
  suggestions: string[];
  /** Notes and stems that were read as letters, so there is no word at all. */
  signs: boolean;
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const EDGE = /^[^\p{L}']+|(?<=\p{L}'?)[^\p{L}'][^\p{L}]*$|^[^\p{L}]+$/gu;
/** What the notes of a music font look like as text. A lone w, j or x is a whole note, a flag or a notehead. */
const SIGNS = /[œ˙Ó]|^[wjx]+$/i;
/** Sounds without a meaning, such as doo, bah, mmm or ding. */
const SOUND = /^(?:(?:[bdhjlnpstvwyz]|sh|ch|wh|bl|pl)?(?:o{2,}[ho]*|a+h+|o+h+|u+h+|u+m+|m+|a|ow|ee+|i+ng|o+ng|oh?)[ptmnw]?)+$/;
const PARTS = new Set(["ding", "dong", "jing", "jinga", "doot", "dat", "dot", "dm", "bm", "hm", "hmm", "zm", "dn", "shh", "psst", "ba", "da", "la", "na", "pa", "ra", "ta", "ya", "wa", "ha", "dee", "fa", "sol", "ti", "bom", "bum", "dum", "deedle", "doodle", "diddle", "ling", "ting", "ring", "tick", "tock", "clickety", "clack"]);
/** Words of songs that a list of ordinary words leaves out: old spellings, church words, and names. Lists of names are long, so only frequent ones are here. */
const SONG = new Set(`a i o an'
'tis 'twas 'twill 'twere 'til 'till 'cause 'em 'bout 'round 'neath 'mid 'mongst 'fore 'gainst 'way can't won't shan't ain't y'all d'you c'mon o'clock ma'am ol' o' an' lil' li'l
ain gonna wanna gotta gimme lemme kinda sorta dunno goin comin nothin somethin thru tho altho ev'ry ne'er e'er o'er whene'er where'er whate'er howe'er
auld lang syne alleluia hallelujah halleluia hosanna gloria excelsis deo noel emmanuel emanuel immanuel amen adeste fideles tidings gladsome lullaby lullay yuletide holy hark evermore
barbershop bari chord chords quartet tenor baritone medley glee giddyap giddyup yippee yahoo hooray hurrah hurray heigh ho hey yeah yea whoa wow okay girly comfy yore spake pitter patter hickory dickory snowman reprise vibrato staccato ragtime razzmatazz lovey dovey sweetie honeybunch babe darlin
god lord jesus christ mary joseph moses noah satan bethlehem jerusalem israel zion jordan david gabriel galilee nazareth peter john paul christmas easter xmas santa claus rudolph frosty kris kringle nick
monday tuesday wednesday thursday friday saturday sunday january february april june july august september october november december
america american dixie dixieland alabama alabamy california carolina caroline chicago dakota dallas florida georgia hawaii indiana kansas kentucky louisiana louis louisville manhattan broadway brooklyn coney maine maryland memphis michigan minnesota mississippi missouri montana nashville nebraska nevada orleans ohio oklahoma oregon pennsylvania philadelphia san francisco susquehanna swanee suwannee tennessee texas utah vermont virginia virginny washington wisconsin wyoming york yankee boston england ireland irish scotland london dover paris france italy spain spanish french german english dutch dublin killarney tipperary piccadilly leicester shannon galway donegal kerry
adeline aura lee annie bill billy bob bonnie casey charlie clementine daisy dan danny dinah ed eileen eliza lize emily frank fred george georgie harrigan harry harvey ida jack jane jean jeannie jenny jim jimmy joe johnny josephine kate katie kathleen kelly lida lily liza lou lucy maggie mandy maria marie mike molly nancy ned nell nellie nelly pat patrick rosie sal sally sam sue susanna susannah susie tom tommy tucker uncle will willie`.split(/\s+/));
/** A word that ends or begins with one of these has probably lost a space, as in "theway". Others may be put together, as in "lovelight". */
const SMALL = new Set("the and that this with for you your from are was will have not but what when his her she him they them our its into can all who how why then than there did had has like make come know take over".split(" "));

export const plainWord = (text: string): string => text.normalize("NFC").replace(/[’‘`´]/g, "'").toLowerCase().replace(EDGE, "");

/** Every way to fill in what an apostrophe leaves out, as in "heav'nly", "ne'er" or "list'nin'". */
function filled(word: string): string[] {
  const at = word.indexOf("'");
  if (at < 0) return [word];
  const rest = filled(word.slice(at + 1)), first = word.slice(0, at);
  return ["", "e", "v", "i", "o", "a", "g", "f", "d", "h", "u", "l", "be"].flatMap((x) => rest.map((r) => first + x + r));
}

export function isKnown(word: string, list: WordList): boolean {
  const has = (w: string): boolean => list.all.has(w) || SONG.has(w);
  const w = word.replace(/^'+(?=.*')|(?<=')'+$/g, "");
  if (!w || has(w) || has(w.replace(/^'|'$/g, "")) || PARTS.has(w) || SOUND.test(w)) return true;
  const short = /^(.+?)(?:'(?:s|m|d|ll|ve|re)|n't|s')$/.exec(w);
  if (short && isKnown(short[1], list)) return true;
  const clipped = /^(.*[aeiou]([bdgklmnprt]))in'$/.exec(w); // "stopin'" is short for "stopping"
  if (clipped && has(`${clipped[1]}${clipped[2]}ing`)) return true;
  if (w.includes("'")) return w.split("'").length < 5 && filled(w).some(has);
  if (/[^\p{L}]/u.test(w)) return w.includes("-") && w.split("-").every((p) => isKnown(p, list));
  const [, base, end] = /^(.{3,}?)(s|es|ed|er|est|ing|in|ly)$/.exec(w) ?? [];
  if (base && (has(base) || /ed|ing?/.test(end) && has(`${base}e`)) || /in$/.test(w) && has(`${w}g`) || /^un/.test(w) && has(w.slice(2)) || /^a.{3,}ing$/.test(w) && has(w.slice(1))) return true;
  for (let i = 3; i <= w.length - 3; i++) {
    const a = w.slice(0, i), b = w.slice(i);
    if (list.common.has(a) && list.common.has(b) && !SMALL.has(a) && !SMALL.has(b)) return true;
  }
  return false;
}

/** The known words that differ in one letter, or in two that changed places. Everyday words come first. */
function near(word: string, list: WordList): string[] {
  const out = new Set<string>(), left: string[] = [];
  for (let i = 1; i < word.length; i++) if (SONG.has(`${word.slice(0, i)}'${word.slice(i)}`)) left.push(`${word.slice(0, i)}'${word.slice(i)}`);
  const bare = word.normalize("NFD").replace(/\p{M}/gu, ""); // a speck over a letter looks like an accent
  if (bare !== word && isKnown(bare, list)) left.push(bare);
  if (word.length < 4) return left; // nearly every short piece is one letter away from many words
  for (let i = 0; i <= word.length; i++) {
    const a = word.slice(0, i), b = word.slice(i);
    if (b) out.add(a + b.slice(1));
    if (b.length > 1) out.add(a + b[1] + b[0] + b.slice(2));
    for (const c of LETTERS) { out.add(a + c + b); if (b) out.add(a + c + b.slice(1)); }
  }
  out.delete(word);
  return [...left, ...[...out].filter((w) => w.length > 2 && list.common.has(w)).sort((a, b) => Math.abs(a.length - word.length) - Math.abs(b.length - word.length))];
}

const oneLetterOff = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0, j = 0;
  while (i < a.length && a[i] === b[i]) i++;
  while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
};

/** The words of every singer and verse, put together from their syllables. */
function wordsOf(score: Score): Sung[][] {
  const lines: Sung[][] = [];
  for (const { id } of score.voices) {
    const line = score.notes.filter((n) => n.voice === id && n.pitch).sort((a, b) => a.start - b.start);
    const verses = Math.max(0, ...line.map((n) => n.lyrics.length));
    for (let verse = 1; verse <= verses; verse++) {
      const out: Sung[] = [];
      let going = false;
      for (const n of line) {
        const l = n.lyrics[verse - 1];
        if (!l || l.text === "_") continue;
        if (!going || l.syllabic === "single" || l.syllabic === "begin") out.push({ notes: [], verse, texts: [], plain: "" });
        const last = out.at(-1)!;
        last.notes.push(n);
        last.texts.push(l.text);
        going = l.syllabic === "begin" || l.syllabic === "middle";
      }
      for (const w of out) w.plain = plainWord(w.texts.join("").replace(/(?<=\p{L})[-–—]+(?=\p{L}|$)/gu, ""));
      lines.push(out);
    }
  }
  return lines;
}

/** Puts a new word on the notes of the old one. One changed letter stays in its syllable. Null when it is not clear which syllable changes. */
function respelled(place: Sung, word: string): string[] | null {
  const cores = place.texts.map((t) => /^([^\p{L}]*)(.*?)([^\p{L}]*)$/u.exec(t)!.slice(1)), old = cores.map((c) => c[1]).join("");
  if (old.length !== place.plain.length) return null;
  let i = 0, j = 0;
  while (i < word.length && old[i]?.toLowerCase() === word[i]) i++;
  while (j < Math.min(old.length, word.length) - i && old.at(-1 - j)!.toLowerCase() === word.at(-1 - j)) j++;
  let at = 0;
  const [from, to] = [i, old.length - j], fresh = word.slice(i, word.length - j);
  const cased = (s: string): string => (i === 0 && /^\p{Lu}/u.test(old) ? s.slice(0, 1).toUpperCase() + s.slice(1) : s);
  let done = false;
  const out = cores.map(([before, core, behind]) => {
    const [a, b] = [at, at + core.length];
    at = b;
    if (done || from < a || to > b) return before + core + behind;
    done = true;
    return before + (core.slice(0, from - a) + cased(fresh) + core.slice(to - a)) + behind;
  });
  return done ? out : null;
}

/** Lists the words that look misread. Words that a person wrote or kept are never doubted. */
export function doubtfulWords(score: Score, edits: Edit[], list: WordList): WordDoubt[] {
  const lines = wordsOf(score), byStart = Map.groupBy(lines.flat(), (w) => `${w.verse}/${w.notes[0].start}`), found = new Map<string, Sung[]>();
  const answered = (w: Sung): boolean => w.notes.some((n) => decisions(edits, n.id).some((e) => e.field === "lyric" && (e.verse ?? 1) === w.verse));
  /** The first syllables of every longer word. */
  const beginnings = new Set(lines.flat().filter((w) => isKnown(w.plain, list)).flatMap((w) => w.texts.slice(1).map((_, k) => plainWord(w.texts.slice(0, k + 1).join("")))));
  /** "d" beside "dm" is a beat of the bass, too short for its hum. */
  const beat = (line: Sung[], i: number): boolean => /^[bd]$/.test(line[i].plain) && [line[i - 1], line[i + 1]].some((o) => o && new RegExp(`^${line[i].plain}m+$`).test(o.plain));
  /** Arrangers break a word off to begin another, as in "mel- where's the mel- o- dy". When two singers do so together, it was not misread. */
  const brokenOff = (w: Sung): boolean => byStart.get(`${w.verse}/${w.notes[0].start}`)!.some((o) => o.plain === w.plain && o.notes[0].voice !== w.notes[0].voice)
    && w.texts.some((_, k) => k > 0 && beginnings.has(plainWord(w.texts.slice(0, k).join(""))) && isKnown(plainWord(w.texts.slice(k).join("")), list));
  for (const line of lines) line.forEach((w, i) => {
    const sign = SIGNS.test(w.texts.join(""));
    if (!w.plain && !sign || answered(w)) return;
    if (!sign) {
      // Without its hyphen a word falls into two. It is sung right all the same.
      const beside = [[line[i - 1], w], [w, line[i + 1]], [line[i - 1], w, line[i + 1]]].some((all) => all.every(Boolean) && list.all.has(all.map((x) => x.plain).join("")));
      if (isKnown(w.plain, list) || beside || beat(line, i) || brokenOff(w)) return;
    }
    const key = sign ? "signs" : w.plain;
    found.set(key, [...(found.get(key) ?? []), w]);
  });
  return [...found].map(([key, places]): WordDoubt => {
    if (key === "signs") return { key, word: [...new Set(places.map((p) => p.texts.join("")))].slice(0, 4).join(", "), places, suggestions: [], signs: true };
    const others = places.flatMap((p) => byStart.get(`${p.verse}/${p.notes[0].start}`)!.map((o) => o.plain)).filter((o) => oneLetterOff(o, key) && isKnown(o, list));
    const suggestions = [...new Set([...others, ...near(key, list)])].filter((s) => places.every((p) => respelled(p, s))).slice(0, 3);
    return { key, word: places[0].texts.join("").replace(/^[^\p{L}'’]+|[^\p{L}'’]+$/gu, ""), places, suggestions, signs: false };
  }).sort((a, b) => a.places[0].notes[0].start - b.places[0].notes[0].start);
}

/** Records a new word everywhere that the doubted one stands, or that it is right when `word` is null. An empty word takes it away. */
export function settleWord(score: Score, edits: Edit[], doubt: WordDoubt, word: string | null): Edit[] {
  return doubt.places.reduce((all, p) => {
    const texts = word === null ? p.texts : word === "" ? p.texts.map(() => "") : respelled(p, word)!;
    return p.notes.reduce((so, n, i) => (word === null || texts[i] !== p.texts[i] ? decide(score, so, n.id, { field: "lyric", value: texts[i], verse: p.verse }) : so), all);
  }, edits);
}

/** Records the syllables that a person typed for a doubted word, everywhere that it stands with the same syllables. Nothing changes when they are as before. */
export function settleSyllables(score: Score, edits: Edit[], doubt: WordDoubt, texts: string[]): Edit[] {
  const was = doubt.places[0].texts;
  if (texts.every((t, i) => t === was[i])) return edits;
  return doubt.places.filter((p) => p.texts.join("/") === was.join("/"))
    .reduce((all, p) => p.notes.reduce((so, n, i) => (texts[i] === was[i] ? so : decide(score, so, n.id, { field: "lyric", value: texts[i], verse: p.verse })), all), edits);
}

/** What a person decided about words: the same answer in all its places. */
export interface WordAnswer { was: string; now: string; kept: boolean; places: { measure: number; voice: string; noteIds: string[] }[]; edits: string[] }

/** Every word that a person changed or kept, in the order of the music. What they asked the assistant for is listed elsewhere. */
export function wordAnswers(score: Score, edits: Edit[]): WordAnswer[] {
  const mine = new Map<string, Edit[]>(), lines = new Map<string, { note: Note; edits: Edit[] }[]>(), out = new Map<string, WordAnswer>();
  for (const e of edits) if (e.field === "lyric" && e.noteId && isApplied(e) && isPerson(e) && !e.by?.through) {
    const key = `${e.noteId}/${e.verse ?? 1}`;
    mine.set(key, [...(mine.get(key) ?? []), e]);
  }
  for (const note of score.notes) for (let verse = 1; verse < 10; verse++) {
    const found = mine.get(`${note.id}/${verse}`), line = `${note.measure}/${note.voice}/${verse}`;
    if (found) lines.set(line, [...(lines.get(line) ?? []), { note, edits: found }]);
  }
  for (const line of lines.values()) for (const kept of [false, true]) {
    const some = line.filter((x) => ((x.edits[0].before ?? "") === (x.edits.at(-1)!.after ?? "")) === kept);
    if (!some.length) continue;
    const join = (of: (x: typeof some[number]) => string | undefined): string => some.map(of).filter(Boolean).join(" ");
    const was = join((x) => x.edits[0].before), now = join((x) => x.edits.at(-1)!.after), key = JSON.stringify([was, now]);
    const answer = out.get(key) ?? { was, now, kept, places: [], edits: [] };
    answer.places.push({ measure: some[0].note.measure, voice: some[0].note.voice, noteIds: some.map((x) => x.note.id) });
    answer.edits.push(...some.flatMap((x) => x.edits.map((e) => e.id)));
    out.set(key, answer);
  }
  return [...out.values()];
}
