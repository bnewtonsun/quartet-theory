/** Everything that is said to Claude, and what it costs. */
import Anthropic from "@anthropic-ai/sdk";
import type { Picture } from "./picture.ts";

/** Dollars per million tokens. https://platform.claude.com/docs/en/about-claude/pricing */
const PRICES = {
  "claude-opus-5-6": { input: 4, output: 20, write: 5, read: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, write: 2.5, read: 0.1 },
};
export type Model = keyof typeof PRICES;
export type Effort = "low" | "medium" | "high" | "xhigh";
export const MODEL: Model = "claude-opus-5-6";

/** A problem in words for the person. */
export class CheckProblem extends Error { override readonly name = "CheckProblem"; }
const BAD_KEY = "Claude did not accept this API key. Check that all of it was copied, and that it has not been deleted.";

const FORM = `Each singer's notes are written like this: "q Bb4 Keep- | e. C5~ the | s r".
- The length comes first: w whole, h half, q quarter, e eighth, s sixteenth, t thirty-second. "." is a dot and "3" is a triplet, as in "e3". "?" is a length that does not exist as one note.
- Then the pitch with its octave, or r for a rest. Write pitches where they are printed, as on ordinary treble and bass clefs, and ignore a small 8 at a clef. Middle C is C4. Include the sharp or flat that is in force, also when it comes from the key signature or from earlier in the measure, or through a tie from the measure before.
- "~" means that the note is tied: a curve joins it to the next note of the same singer on the same pitch. A curve between two different pitches is a slur, which is left out.
- Then the syllable printed for this note, if there is one, with "-" when the word goes on. Words that are printed once for several singers are listed with only one of them.
- Rows of words that are numbered "1.", "2." and so on are verses, which the same singer sings one after the other. All of them stand at that singer's note, with "/" between them and the first verse first, as in "q Bb4 An-/Shep-". A note that has a syllable only in the second verse is written "/Shep-". Where all verses share the words, as in a refrain, they are written once. A second verse never belongs to another singer. The next line of music goes on with the same number of verses without printing the numbers again.
- Headings such as "REFRAIN:", credits and verse numbers are not syllables.`;

const LAYOUT = `The music is for four singers on two staves. On the upper staff, treble clef, are the tenor (T) with stems up and the lead (L) with stems down. On the lower staff, bass clef, are the baritone (R) with stems up and the bass (B) with stems down.
- Go by the stems, not by which note is higher, because the voices cross.
- One notehead can belong to both singers on its staff. It then has two stems, or is a whole note. Two noteheads side by side at the same place in time belong to two singers.
- Rests are often printed once for both singers.`;

const SIGNS = `The signs of a measure are written like this: "segno to-coda; rit. @3; mf @1".
- Before the first ";" stand the signs for the order of singing, or "none": repeat-start and repeat-end for repeat signs, with repeat-end-3 when the part is sung three times; ending-1, ending-2 or ending-1-2 for every measure under a numbered bracket; segno for the sign; coda where the coda begins; to-coda for "To Coda", or a coda sign, at the end of the measure after which the singers leave for the coda; fine; da-capo for "D.C."; dal-segno for "D.S.".
- repeat-start, segno and coda belong to the measure that begins there. The others belong to the measure that ends there. A sign printed at a barline therefore belongs to the measure before it or after it, depending on its kind. When a song has a second segno sign and no "D.S.", the second one is dal-segno in the measure that ends there.
- Then come the printed marks for the speed and the loudness, such as rit., accel., a tempo, freely, slower, swing, "= 92", p, mf, f, sfz, cresc. and dim., each with "@" and the quarter note above which it begins, counted from 1. A wedge (hairpin) is written as two marks: "crescendo hairpin" or "diminuendo hairpin" where it begins, and "hairpin ends" where it ends. Section names, such as "Chorus", are left out.`;

const LOOK = `You proofread sheet music that a program has read from a scanned page. You get a picture of a few measures and the program's reading of them. Find every place where the reading differs from what is printed.

${LAYOUT}

${FORM}

How to work:
- Sometimes a note below a line says that its words look odd. Then read these words on the page letter by letter. They can be printed exactly so.
- Go measure by measure and singer by singer. For each note, find its line or space on the staff, look for an accidental, and look at the notehead, stem, flags, beams and dots. Then compare that with the reading.
- The reading is mostly right, but a wrong note in it looks just as certain as a right one. Typical mistakes are a note one step off, a missed accidental or dot, a missed or invented note, a wrong length, two singers exchanged, a missed or invented tie, and a misread word.
- Report only what is printed. Never correct a note because the chord or the melody seems odd. Arrangers write unusual notes on purpose.
- Specks and faint print come from the scanner.
- Do not report a difference that is only in slurs, hyphens, capitals or punctuation, in where a word is listed, or in how a rest is divided.
- Parts of neighboring measures can show at the edges. Look only at the measures named in blue above the picture.

For every singer's measure that differs, give the whole measure for that singer as it is printed, in the same form, with the words. Its lengths must fill the measure. The program sometimes notices that its own reading of a line does not fill the measure, and says so below that line. Such a line is misread somewhere, so read its lengths afresh from the page and give the whole line. Look for triplet numbers and brackets, dots, flags and rests, and compare with singers who move together with this one. In "seen", say in one plain sentence what is printed that the reading got wrong, for someone who does not read music well. Leave out everything that matches. If all of it matches, the list is empty.

Also compare the signs of each measure, which the reading gives as "signs" after it. They change what is sung and when, and the program misses them more often than notes. Look above and below the staves, at the barlines and at the brackets over the endings.

${SIGNS}

For every measure whose signs differ from the page, add one entry to "signs" with all that is printed for that measure, in the same form, and say in "seen" in one plain sentence what the reading got wrong. Leave out measures that match, and do not list them because of a place that is only slightly off. You see only a part of the song, so a coda sign alone does not tell you whether the singers leave there or arrive: keep what the reading says about one that it has.

In "other", say in one or two sentences, with the measure, if there is something that these forms cannot hold. Otherwise leave it empty. Look for these in particular:
- A second verse that the reading gave to another singer.
- A printed measure that is missing from the reading.`;

const CHOOSE = `You settle doubts about sheet music. You get pictures of single measures, and for each picture one or more questions. Each question gives two readings, A and B, of what one singer sings in that measure. Decide which one matches the page.

${LAYOUT}

${FORM}

For each question, look at the places where A and B differ. Find the line or space of the notehead, and look for accidentals, dots, flags and beams there. Go only by what is printed, never by which one would sound better. Neither reading is more likely to be right in advance.

A question about signs gives the signs of the whole measure instead of a line of notes.

${SIGNS}

Answer A or B when the page clearly shows it. Answer "neither" when both are wrong or the print does not settle it.`;

/** How the app gives words to singers who have none of their own. */
const SHARING = `Words that are printed once for several singers are listed with only one of them, and that is complete. When the song is sung, a singer without words of their own sings those of the singer who moves in the same rhythm, usually the one on the same staff. So such a line is no mistake.`;

/** Goes along with the first look when the person has said what to look for. `around` has the words of these measures and their neighbors. */
export const withHint = (hint: string, around: string, elsewhere: string[], sung: string): string => `The person who uses the program has added this for you:
<hint>
${hint}
</hint>
It tells you where to look and what may be wrong. The person hears or sees a mistake but may name it wrongly, so look closely at these places and at what is next to them. Still report only what is printed. If the page does not show what the person says, change nothing for that reason.

${SHARING} Write shared words into such a singer's own line only if the person asks for just that, or if the singer who moves in the same rhythm has other words on the page than this singer. Then it counts as a difference, and you give the whole line with the words.
${elsewhere.length ? `\nThis check also looks at ${elsewhere.join(", ")}, in other pictures. Leave what the hint says about them to those.\n` : ""}${around ? `\nThe words of the measures around, as they were read:\n${around}\n` : ""}${sung ? `\nThe song has been sung by the app, and the person has probably listened to that recording. It can be older than the reading, and made by older rules. In these measures it has these words:\n${sung}\nIf the recording is wrong and the reading is right, there is nothing to correct in the reading.\n` : ""}
In "found", note in one or two sentences what is printed about this in these measures and how that compares with the reading${sung ? " and with the recording" : ""}. A colleague will write the answer to the person from it, once it is known what was changed, so do not say that you changed anything. Leave it empty if the hint has nothing to do with these measures.`;

/** Goes along with the second look then. It does not repeat the hint, so that this look stays independent. */
export const SHARED_WORDS = `Here, words that are printed once for several singers may be listed with each singer who sings them. If two readings differ only because one lists words where the other has none, pick the one with the words if this singer sings these words on these notes. That they are printed at another singer, or could be listed only there, does not count against it.`;

const ANSWER = `A person has asked for a check of the notes and words that a program has read from sheet music for four barbershop singers (T tenor, L lead, R baritone, B bass), and has added a hint. The check is done. You get the hint, what was found on the page, what was changed, and the reading as it is now. Answer the person.

${SHARING}

- Write two to four plain sentences for someone who does not read music well. Name the singers by their part and measures by their number, as in "measure 12".
- Say first whether what the person noticed is wrong in the song, and what is printed.
- Say what was changed. Go only by the list of changes. If it is empty, say that nothing was changed, and why nothing had to be, or what is still open. Never say that something needs to be added or changed without saying that it was not done and that the person can do it with "Fix the words" or "Fix" in the Chord tab.
- Suggestions wait for the person's answer in the Check tab.
- If you get the words of a recording: the person has probably heard that. When it has other words than the reading as it is now, taking shared words into account, the recording is out of date. Then say that the song has to be sung again to hear it right, and set "singAgain" to true. Otherwise it is false.
- Say it if something could not be found out. Do not guess.`;

const WORDS = `You proofread the words of a song for four singers, which a program has read from sheet music. You get them as text, without the page. Someone will look at the page wherever you say so.

Each line gives one singer (T tenor, L lead, R baritone, B bass) and the syllables of each measure, such as "m12 mel- o- dy". A "-" at the end means that the word goes on. "/" separates verses. Words that are printed once for several singers are listed with only one of them, so a singer without words in a measure is no mistake.

Read each singer's words through as sentences, across the measures, and compare the singers and the repeats of a passage with each other.

In "doubts", list the syllables that were probably misread, and the places where a syllable is probably missing or belongs to another place. Examples are letters that look alike ("mcl" for "mel"), a word that breaks off, a word that makes no sense there while another singer or a repeat has one that does, and a piece of a word among other words. For a missing syllable, name the measure where it should stand and leave "syllable" empty.

In "spelling", list the syllables that look like plain spelling mistakes even if the page has them so, such as "der" in "won- der- der- ful" or "mooon". Give the whole syllable as it should be in "better", with the same capitals and punctuation and without the hyphen. Change as little as possible, and only when you are sure of the word that is meant. Do not list the same syllable in "doubts" too.

These are no mistakes, and you leave them out:
- Sung syllables without a meaning, such as doo, dm, bah, ding- a, wah, ooh.
- Dialect and shortened words, such as 'bout, wanna, singin', and unusual but known spellings, names, and words in other languages.
- Where a word is divided, a missing or extra hyphen, capitals, and punctuation. A word can also break off on purpose, as in "moon- oh the moon- light".
- Unusual or wrong grammar.

Most songs have few mistakes or none. Then the lists are empty. In "why", say in one short plain sentence what seems wrong.`;

const list = (properties: Record<string, unknown>): Record<string, unknown> => ({ type: "array", items: { type: "object", properties, required: Object.keys(properties), additionalProperties: false } });
const object = (properties: Record<string, unknown>): Record<string, unknown> => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const string = { type: "string" };

export interface Difference { measure: string; singer: string; seen: string; printed: string }
/** What is printed about the order of singing, the speed and the loudness in a measure that differs. */
export interface OtherSigns { measure: string; seen: string; printed: string }
export interface Choice { question: number; answer: "A" | "B" | "neither" }

const DIFFERENCES = object({ differences: list({ measure: string, singer: { type: "string", enum: ["T", "L", "R", "B"] }, seen: string, printed: string }), signs: list({ measure: string, seen: string, printed: string }), other: string });
const ANSWERED = object({ ...(DIFFERENCES.properties as Record<string, unknown>), found: string });
const REPLY = object({ answer: string, singAgain: { type: "boolean" } });
const CHOICES = object({ choices: list({ question: { type: "integer" }, answer: { type: "string", enum: ["A", "B", "neither"] } }) });

/** A syllable that looks wrong in the words alone. `better` is there when it would be misspelled even if it is printed so. */
export interface OddWord { measure: string; singer: string; syllable: string; why: string; better?: string }
const SINGER = { type: "string", enum: ["T", "L", "R", "B"] };
const ODD_WORDS = object({ doubts: list({ measure: string, singer: SINGER, syllable: string, why: string }), spelling: list({ measure: string, singer: SINGER, syllable: string, better: string, why: string }) });

export interface Question { picture: Picture; text: string }

export interface Settings { key: string; model?: Model; effort?: Effort; baseURL?: string; signal?: AbortSignal }

type Usage = { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null };

export class Claude {
  /** What the answers so far have cost. */
  dollars = 0;
  readonly model: Model;
  private readonly client: Anthropic;
  private readonly settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
    // A key with other characters cannot be sent, and the browser's own error message could repeat it.
    if (!/^[\x21-\x7e]+$/.test(settings.key)) throw new CheckProblem(BAD_KEY);
    this.model = settings.model ?? MODEL;
    // The key belongs to the person at this browser, who typed it in, so there is nobody to hide it from.
    this.client = new Anthropic({ apiKey: settings.key, baseURL: settings.baseURL, dangerouslyAllowBrowser: true, maxRetries: 4 });
  }

  /** `hint` is what `withHint` makes. */
  look(question: Question, hint = ""): Promise<{ value: { differences: Difference[]; signs?: OtherSigns[]; other: string; found?: string }; model: string }> {
    return hint ? this.ask(LOOK, ANSWERED, [{ ...question, text: `${question.text}\n\n${hint}` }]) : this.ask(LOOK, DIFFERENCES, [question]);
  }

  /** Answers the person's hint, once it is known what the check has changed. */
  answer(text: string): Promise<{ value: { answer: string; singAgain: boolean }; model: string }> { return this.ask(ANSWER, REPLY, [{ text }]); }

  choose(questions: Question[]): Promise<{ value: { choices: Choice[] }; model: string }> { return this.ask(CHOOSE, CHOICES, questions); }

  /** Reads the words alone, as text. */
  words(text: string): Promise<{ value: { doubts: OddWord[]; spelling: OddWord[] }; model: string }> { return this.ask(WORDS, ODD_WORDS, [{ text }]); }

  private async ask<T>(system: string, schema: Record<string, unknown>, questions: (Omit<Question, "picture"> & Partial<Question>)[]): Promise<{ value: T; model: string }> {
    for (let again = false; ; again = true) {
      const stream = this.client.beta.messages.stream({
        model: this.model,
        max_tokens: 32000,
        // If a safety filter turns a page down by mistake, another model answers instead.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: this.settings.effort ?? "medium", format: { type: "json_schema", schema } },
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: questions.flatMap((q) => [
          ...(q.picture ? [{ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: q.picture.data } }] : []),
          { type: "text" as const, text: q.text },
        ]) }],
      }, { signal: this.settings.signal });
      const answer = await stream.finalMessage();
      this.dollars += cost(answer.usage, answer.model, this.model);
      if (answer.stop_reason === "end_turn") {
        const text = answer.content.findLast((b) => b.type === "text")?.text ?? "";
        try { return { value: JSON.parse(text) as T, model: answer.model }; } catch { /* asked once more below */ }
      }
      if (again || answer.stop_reason === "refusal") throw new Error(`Claude gave no usable answer (${answer.stop_reason}).`);
    }
  }
}

const cost = (u: Usage, model: string, asked: Model): number => {
  const p = PRICES[model as Model] ?? PRICES[asked];
  return (u.input_tokens * p.input + u.output_tokens * p.output + (u.cache_creation_input_tokens ?? 0) * p.write + (u.cache_read_input_tokens ?? 0) * p.read) / 1e6;
};

/** Dollars for a request, before it is sent. */
export const guess = (model: Model, input: number, output: number): number => (input * PRICES[model].input + output * PRICES[model].output) / 1e6;

/** A problem that would stop every other request too, in words for the person. Null for one that may pass. */
export function stopper(error: unknown): CheckProblem | null {
  if (error instanceof CheckProblem) return error;
  if (error instanceof Anthropic.AuthenticationError) return new CheckProblem(BAD_KEY);
  if (error instanceof Anthropic.PermissionDeniedError) return new CheckProblem("This API key is not allowed to use the Claude model that the check needs.");
  if (error instanceof Anthropic.APIError && (error.status === 402 || /credit balance/i.test(error.message))) return new CheckProblem("The credit on this Claude API account is used up. Add credit in the Claude Console, then check again.");
  if (error instanceof Anthropic.RateLimitError) return new CheckProblem("This Claude API account has reached its limit for now. Wait a few minutes, then check the rest.");
  if (error instanceof Anthropic.NotFoundError || error instanceof Anthropic.BadRequestError) return new CheckProblem(`Claude refused the request: ${error.message.replace(/sk-ant-[\w-]+/g, "(key)")}`);
  if (error instanceof Anthropic.APIConnectionError) return new CheckProblem("Claude could not be reached. Check the internet connection.");
  return null;
}
