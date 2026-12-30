/**
 * Every phrase that the voice has recorded. The viewer cuts a sentence into the longest of these that fit, so a new sentence
 * in the analyzer needs its phrases here. app/test/voice.test.ts finds the ones that are missing.
 */
const LETTERS = [..."ABCDEFG"];
const at = (letter) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[letter];
const NAMES = LETTERS.flatMap((l) => [["", 0], [" flat", -1], [" sharp", 1], [" double flat", -2], [" double sharp", 2]].map(([sign, by]) => ({ words: l + sign, letter: LETTERS.indexOf(l), pc: at(l) + by, plain: Math.abs(by) < 2 })));
const ROOTS = NAMES.filter((n) => n.plain);
/** Degree name: letters and half steps above the root. */
const DEGREES = {
  root: [0, 0], second: [1, 2], "flat third": [2, 3], third: [2, 4], fourth: [3, 5], "flat fifth": [4, 6], fifth: [4, 7], "raised fifth": [4, 8], sixth: [5, 9],
  "double flat seventh": [6, 9], "flat seventh": [6, 10], seventh: [6, 11], "flat ninth": [1, 1], ninth: [1, 2], "raised ninth": [1, 3], eleventh: [3, 5], thirteenth: [5, 9],
};
const CHORDS = ["minor", "seventh", "ninth", "thirteenth", "sixth", "minor sixth", "minor seventh", "major seventh", "half diminished seventh", "diminished", "diminished seventh", "augmented", "augmented seventh", "added ninth", "suspended fourth", "seventh suspended fourth", "seventh flat five",
  "suspended second", "sixth ninth", "major ninth", "minor ninth", "minor added ninth", "minor major seventh", "seventh flat nine", "seventh sharp nine"];
/** What the analyzer calls the chord that comes next. */
const NEXT = ["major chord", "barbershop seventh", "barbershop ninth", "minor sixth", "half diminished seventh", "minor chord", "major chord with an added ninth", "minor seventh", "major sixth", "diminished seventh", "major seventh", "augmented chord", "diminished chord", "augmented seventh", "seventh with a flat fifth", "thirteenth", "suspended fourth", "seventh with a suspended fourth",
  "suspended second", "major sixth with a ninth", "major ninth", "minor ninth", "minor chord with an added ninth", "minor chord with a major seventh", "seventh with a flat ninth", "seventh with a raised ninth"];
const VOICES = ["tenor", "lead", "baritone", "bass"];
const groups = [["tenor", "lead"], ["tenor", "baritone"], ["tenor", "bass"], ["lead", "baritone"], ["lead", "bass"], ["baritone", "bass"], ["tenor", "lead", "baritone"], ["tenor", "lead", "bass"], ["tenor", "baritone", "bass"], ["lead", "baritone", "bass"], VOICES];
const list = (items) => `${items.slice(0, -1).join(", ")}${items.length > 2 ? "," : ""} and ${items.at(-1)}`;

const notes = NAMES.flatMap((n) => [`${n.words}.`, `and ${n.words}.`, `${n.words} is outside the chord.`,
  ...Object.entries(DEGREES).filter(([, [letters, steps]]) => ROOTS.some((r) => (r.letter + letters) % 7 === n.letter && (((n.pc - r.pc - steps) % 12) + 12) % 12 === 0)).map(([name]) => `${n.words} is the ${name}.`)]);
const parts = VOICES.flatMap((v) => [...Object.keys(DEGREES).map((d) => `the ${v}'s ${d}`), `the ${v}'s note`]);

export const PHRASES = [...new Set([
  "No chord.", "A major.", ...VOICES.map((v) => `${v}.`), ...notes,
  ...ROOTS.flatMap((r) => CHORDS.map((c) => `${r.words} ${c}.`)),
  ...ROOTS.flatMap((r) => NEXT.map((c) => `to the ${r.words} ${c}.`)),
  ...ROOTS.flatMap((r) => ["major", "minor"].flatMap((m) => [`This is the home chord of ${r.words} ${m}.`, `It is the seventh chord that points home in ${r.words} ${m}.`])),
  "It moves,", "It pulls down a fifth,", "It leads up a half step,", "the home chord.", "It stands in for the seventh chord a tritone away and slides down a half step,",
  ...groups.map((g) => `${list(g)} sing,`), ...VOICES.map((v) => `${v} sings,`), "with no other notes, so there is no chord to name.", "which is not enough to name one chord.", "marked as no chord.",
  ...VOICES.map((v) => `The ${v} sings alone.`),
  "The notes of this chord weigh the same, so balance them evenly.", "The notes of this chord weigh the same, so balance them evenly,", "Balance the notes evenly.", "Balance the notes evenly,", "with the lead's melody clear.",
  "Keep the lead's melody clear.", "Keep the lead's melody clear,", "above the melody.",
  ...parts.flatMap((p) => [`Keep ${p},`, `Keep ${p} firm.`, `and ${p},`, `and ${p} firm.`, `${p},`, `Sing ${p},`, `Sing ${p} more lightly.`, `and ${p} more lightly.`]),
  "the roots keep falling by fifths.", "the roots keep falling by fifths,", "or slide down a half step in place of a fifth.", "Each barbershop seventh pulls toward the next chord.",
  "shares its third and seventh with,", "so it can replace it.", "The root then slides down a half step to,", "prepares,", "which resolves to the home chord,",
  "The harmony leaves,", "and circles back by fifths, ready to begin again.", "The same kind of chord moves up a half step at a time.", "The same kind of chord moves down a half step at a time.",
  "The phrase comes to rest at home.", "resolves to,", "The phrase settles from,", "to,", "the Amen ending.", "leads the ear to expect the home chord,", "but,", "arrives instead.", "The phrase pauses on,", "which leaves it waiting to go home.", "and,",
])];

/** The voice reads text by its sounds, and it has its own signs for some of them. */
const SOUNDS = [["eɪ", "A"], ["aɪ", "I"], ["oʊ", "O"], ["aʊ", "W"], ["ɔɪ", "Y"], ["dʒ", "ʤ"], ["tʃ", "ʧ"], ["ɚ", "əɹ"], ["ɜːɹ", "ɜɹ"], ["ɜː", "ɜɹ"], ["oːɹ", "ɔɹ"], ["əl", "ᵊl"], ["ɐ", "ə"], ["ᵻ", "ɪ"], ["ɾ", "T"], ["r", "ɹ"], ["ː", ""]];
export const respell = (sounds) => SOUNDS.reduce((s, [from, to]) => s.replaceAll(from, to), sounds);
