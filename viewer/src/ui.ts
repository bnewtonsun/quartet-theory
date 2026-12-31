/** The viewer's screen. It holds the open project and keeps the score, the panel and the sound in step. */
import { after } from "./clock.ts";
import "./style.css";
import GUIDE from "../../contract/barbershop-guide.json" with { type: "json" };
import { aboutSong, afterwards, type Arguments, askedFor, AssistantProblem, type Change, changesBy, explainChord, type Finding, inWords as wordsFor, listChanges, listDoubts, type OpenSong, placesOf, planChanges, planConfirm, planRewrite, planUndo, rangeIn, readMeasures, takeBack, type Version as MadeVersion, voicingInWords } from "./assistant.ts";
import { askToCheck, type CheckPages, type CheckReport, dollars, REPORT, runCheck } from "./check.ts";
import { circleSvg, nextAt } from "./circle.ts";
import { onMac } from "./computer.ts";
import { type Analysis, type Box, type Chord, type Edit, type PageText, type Progression, type Reading, sha256, type VoiceName } from "./contract.ts";
import logoUrl from "../assets/logo.svg?url";
import { barIcon, h, icon } from "./dom.ts";
import { applyEdits, decisions, openProposals, type Proposal } from "./edits.ts";
import { type FirstKey, type FirstPitch, FirstPitchTab } from "./first.ts";
import { type ConnectClaude, helpWindows, type Version, versionLine } from "./help.ts";
import { isSound, type LearningTracks, LearningTab } from "./learning.ts";
import { GAP } from "./relay.ts";
import { type BookSearch, type BookSong, type Choice, chooseSong, searchWords, takePages } from "./book.ts";
import { Adjuster, BALANCE, type ByHand, type ChordKinds, kindsView, readByHand, readRules, setLevels, settingsWindow, usualChords, writeByHand, writeRules } from "./adjust.ts";
import { type Balanced, balance, hasLevels, levelName, levelsOf, shade, shaped, strength } from "./balance.ts";
import { annotate, crowded, draw, placeLogo, type Label, type Marks, printedChords } from "./engrave.ts";
import { decideMelody, endOfWords, melodyNotes, type Passage, passageAt, passagesOf } from "./melody.ts";
import { writeMidi } from "./midi.ts";
import { type SungSection, SongMap } from "./map.ts";
import { type Sounding, soundings } from "./tension.ts";
import { askPaper, mapPdf } from "./mappdf.ts";
import { isMixedUp, linesOf, type Piece, sortOut, sortPrinted, spansOf } from "./printed.ts";
import { blank, type Melody, melodyOf, moved, PLAN, type Plan, readPlan, type SungMeasure, sungMeasures, writePlan } from "./plan.ts";
import { NOTES, NotesTab, type PartNotes, readNotes, type Spot, writeNotes } from "./notes.ts";
import { around, Pages } from "./pages.ts";
import { onlyVoices, type SomeParts } from "./parts.ts";
import { parsePages } from "./range.ts";
import { isKnown, namedSpeed, playOrder } from "./signs.ts";
import { type Place as Moment, placeAt, placesOnPages, type Stretch, timeAt, wordsAt } from "./moment.ts";
import { type Performance, perform, printedTempo } from "./performance.ts";
import { COMMON_LENGTHS, degreeName, lengthName, midiOf, parsePitch, pitchName, pretty, quarters, spokenPitch, stepBy } from "./pitch.ts";
import { type Instrument, INSTRUMENTS, Player, type Tone } from "./player.ts";
import { readBlocks, SONG_NOTES } from "./songnotes.ts";
import { EXTENSION, NeedsReader, openFiles, type Project, saveProject } from "./project.ts";
import { accept, addNote, aiChanges, alike, type Candidate, CHORD_DOUBT, chordSpan, confirmAll, decide, decideMark, decideSigns, describe, findItems, giveTo, inQuarters, type Item, lengthOf, lineIn, misfit, type Missing, nextId, orderInWords, reopen, type Task, tasks, turnDown, undo } from "./review.ts";
import { sharedWords, singTogether, togetherIn, writtenTwice } from "./shared.ts";
import { withoutWords } from "./xml.ts";
import { doubtfulWords, settleSyllables, settleWord, wordAnswers, type WordDoubt, type WordList } from "./spelling.ts";
import { excerpt, type Note, readScore, type Score } from "./score.ts";
import { openTracks, type Clip, type Course, type Track, type Tracks } from "./tracks.ts";
import { askDetails, decideDetails, type DetailsOf, keepStart, nameInXml, nameSong, notesInWords, type Spot as TempoSpot, speeds } from "./details.ts";
import { correctSignatures } from "./signature.ts";
import { chordThere, editsBack, FURTHEST, howFar, keyThere, type Shift, shiftOf, transposeProject } from "./transpose.ts";
import { Singer, type SingSongs } from "./sing.ts";
import { explanationOf, fromBelow, speakable, spokenChord, spokenMember, spokenRole, wakeVoices } from "./speech.ts";
import { hush, prepareVoice, say } from "./voice.ts";

export interface ReadingProgress { page?: number; pageCount?: number; secondsLeft?: number; search?: BookSearch }
export interface FoundNotes { score: Uint8Array; reading: Uint8Array }
/** Reads pages into notes. `type` is the content type of the file. Throws a ReaderProblem with words for the person. */
export type PageReader = (file: File, type: string, onProgress: (p: ReadingProgress) => void, signal: AbortSignal) => Promise<FoundNotes>;
/** Looks for the songs in a book. Gives null when it can't look through this file, and throws like a PageReader. */
export type SongFinder = (file: File, onProgress: (p: ReadingProgress) => void, signal: AbortSignal) => Promise<BookSong[] | null>;
export class ReaderProblem extends Error {}

/** The endings a chord name can have after its root, such as "m7", and what each is called. */
export interface ChordNames { types: { suffix: string; spoken: string }[]; known(name: string): boolean }

/** Free sheet music of the Barbershop Harmony Society. The app brings no songs of its own. */
const FREE_MUSIC = "https://www.barbershop.org/music/free-music-and-tags/free-sheet-music";

export interface Services {
  /**
   * Names the chords of a corrected score. The app connects this to the analyzer, so that the viewer does not depend on it.
   * `edits` holds chord and key names from a person. An error with an `editId` means that one of those names is unknown.
   * `read` is what the reader said about each note, so that a chord is not put in doubt when the reader is sure of it.
   * `roots` says how the root of each chord is spelled in a transposed song, so that the names move with the notes.
   * `lines` are the dashed lines on the page that lead the melody to another singer. `edits` also says where a person gave it to one.
   */
  analyze(xml: string, voices: VoiceName[], edits: Edit[], read?: Reading["notes"], roots?: (string | null)[], lines?: Reading["melodyLines"]): Promise<Analysis>;
  /** Works out the balance by what a person wants for a kind of chord. Left out, only single chords can be changed. */
  chordKinds?: ChordKinds;
  /** Reads a PDF or a picture of a page. Left out, the app only opens music that has been read already. */
  readPages?: PageReader;
  /** Finds the songs in a songbook, so that a person can open one of them. Left out, a PDF is always read as a whole. */
  findSongs?: SongFinder;
  /** Compares the notes with the original pages with the help of an AI. Left out, the viewer does not mention it. */
  checkPages?: CheckPages;
  /** The words that a spell check knows. Left out, no word is called misread. */
  wordList?(): Promise<WordList>;
  /** Has songs sung by a voice synthesizer on this computer. Left out, or without its service, the viewer does not mention it. */
  singSongs?: SingSongs;
  /** Finds and plays the learning tracks on this computer. It answers only where `singSongs` does. Left out, there is no "Learning tracks" tab. */
  learningTracks?: LearningTracks;
  /** Works out how each singer finds the first note from the key note, from an analysis that `analyze` made. Left out, there is no "First pitch" tab. */
  firstPitch?(analysis: Analysis, voices: VoiceName[], key?: FirstKey): FirstPitch | null;
  /** Finds each singer's range and the places worth knowing in the part. `held` names the notes that only go on with the one tied before them. Left out, the "Notes" tab has only a person's own notes. */
  partNotes?(analysis: Analysis, voices: VoiceName[], held: Set<string>, doubtful: Set<string>): PartNotes[];
  /** Suggests the sections of a song from its melody, in the order of singing. Left out, the song map begins with one section. */
  songForm?(measures: SungMeasure[]): SungSection[];
  /** Tells how dissonant notes sound together, from 0 to 1, or null for a voice alone. Left out, the song map has no line for the chords. */
  dissonance?(notes: number[]): number | null;
  /** Left out, chord names cannot be changed. */
  chordNames?: ChordNames;
  /** Where the wasm and standard_fonts folders of pdfjs-dist are served, ending in a slash. */
  pdfAssets: string;
  /** Saves a file. Gives false when the person decides against it. Left out, the browser downloads the file. */
  save?(name: string, data: Blob): Promise<boolean>;
  /** Lets Save write to the file that a song came from. Left out, saving a project always makes a new file. */
  songFileWindows?: SongFileWindows;
  /** Every version of the app, newest first, for the menu and the start screen. Left out, the menu has no help. */
  versions?: Version[];
  /** Which build of the app this is, for "About". */
  version?(): Promise<string | null>;
  /** Lets a person rate the app in the Store, for "About". */
  review?: { available(): Promise<boolean>; open(): Promise<void> };
  /** The licenses and credits, for "About". */
  licenses?(): Promise<string>;
  /** Finds what an arranger would look at twice, for songs that an assistant rewrote, and how far each voice goes. Left out, nothing is checked. */
  voicing?: { check(analysis: Analysis, voices: VoiceName[], usual: Record<string, [string, string]>): Finding[]; ranges(analysis: Analysis): Record<string, [string, string]> };
  /** Songs in folders on this computer, for an assistant that a person asks to work through them. Left out, it only gets the open song. */
  songFiles?: SongFiles;
  /** Lets the Claude app work on the open song through `assist`. Left out, the viewer does not mention it. */
  connectClaude?: ConnectClaude;
}

/** A song file that a person opened or saved. */
export interface SongFile {
  name: string;
  /** Whether it still is where it was. */
  there(): Promise<boolean>;
  mayWrite(): Promise<boolean>;
  /** Asks the person, if the app may not write to it yet. */
  askToWrite(): Promise<boolean>;
  write(data: Blob): Promise<void>;
}
/** `song` is the file to save to later, when it is a single song file. */
export interface ChosenFiles { files: File[]; song: SongFile | null }
/** The computer's own windows for choosing files. They give null when the person closes them. */
export interface SongFileWindows {
  open(): Promise<ChosenFiles | null>;
  dropped(items: DataTransferItemList): Promise<ChosenFiles>;
  /** Asks for a folder and a name. */
  saveAs(name: string): Promise<SongFile | null>;
}

/** Errors that are meant for the person or the assistant are named "FileProblem". */
export interface SongFiles {
  /** The music and the folders in a folder. Without one, places to start from. */
  list(folder?: string): Promise<{ path: string; folders: string[]; files: { name: string; song?: string }[] }>;
  read(path: string): Promise<{ folder: string; name: string; bytes: Uint8Array<ArrayBuffer>; sha256: string }>;
  /** Writes a song file. It replaces only a file with the hash `replaces`, and otherwise takes a free name. */
  write(folder: string, name: string, data: Uint8Array<ArrayBuffer>, replaces?: string): Promise<{ folder: string; name: string; path: string; sha256: string }>;
}
/** What an assistant gets to see: words, and pictures of the page as data URLs. */
export interface AssistantAnswer { text: string; pictures?: string[]; failed?: boolean }
export interface Viewer {
  /** `song` is the file that Save writes to from then on. */
  open(files: File[], song?: SongFile | null): Promise<void>;
  /** Uses one of the tools in contract/assistant-tools.json on the open song. `name` is the assistant's, such as "Claude". */
  assist(tool: string, args: Arguments, name: string): Promise<AssistantAnswer>;
}

/** A part of the song that repeats, in seconds. */
interface Section { start: number; end: number }

/** Everything that follows from the project and its corrections. Rebuilt after every change. */
interface Music {
  xml: string;
  /** The same music as it is drawn: words that were written for several singers stand there once. */
  inView: string;
  score: Score;
  analysis: Analysis;
  items: Item[];
  /** Words that look misread. */
  misread: WordDoubt[];
  marks: Marks;
  chordTicks: number[];
  /** Who has the melody, one stretch after another. */
  passages: Passage[];
  /** The chord that is sounding when each note begins. */
  chordOf: Map<string, Chord>;
  performance: Performance;
  /** The performance with a level for every note. */
  balanced: Balanced[];
}
/** A song as it is shown, and as it is on the page. They are the same unless the song is transposed. */
interface InKey { source: Project; view: Project; shift: Shift | null }

/** A PDF with this many pages or more is looked through for songs. A shorter one is taken for one song, so that it opens without a delay. */
const SHORTEST_BOOK = 9;
/** Stands for all singers where the words of one of them can be chosen. */
const EVERYBODY = "*";
/** With more pages than this, a PDF is hardly one song, also when no songs were found in it. */
const LONGEST_SONG = 20;
interface Loaded { name: string; bytes: Uint8Array<ArrayBuffer> }
/** Chooses a song from a book. With `any`, it knows the pages it wants, so the file is not looked through first. */
interface PickSong { (book: { name: string; songs: BookSong[]; pages: Pages; trouble: string }): Promise<Choice | null>; any?: boolean }

type Mode = "chord" | "arpeggio" | "explain";
const MODES: [Mode, string][] = [["chord", "Chord"], ["arpeggio", "One by one"], ["explain", "Explain aloud"]];
const FROM: Record<Candidate["from"], string> = { now: "As it is now", reader: "The reader's other guess", harmony: "Would make a common chord" };
const ROOTS = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B", "Cb"];

/** Remembers a switch between visits. Some browsers refuse this, and the switch then starts out on. */
const kept = (name: string): boolean => { try { return localStorage.getItem(`barbershop.${name}`) !== "off"; } catch { return true; } };
const keep = (name: string, on: boolean): void => { try { localStorage.setItem(`barbershop.${name}`, on ? "on" : "off"); } catch { /* It lasts for this visit only. */ } };

interface Place { folder: string; name?: string; sha256?: string }

/** The narrowest panel in pixels, as in the style sheet. */
const PANEL_LEAST = 320;

export function mountViewer(root: HTMLElement, services: Services): Viewer {
  const player = new Player();
  /** The song in the key that is shown. Everything on the screen, and every sound, comes from this one. */
  let project: Project | null = null;
  let music: Music | null = null;
  /** The same song in the key of the page, which is what gets saved, and how the shown one differs. */
  let source: Project | null = null, ownMusic: Music | null = null, shift: Shift | null = null;
  let pages: Pages | null = null;
  let chord: Chord | null = null;
  let noteId: string | null = null;
  let run: Progression | null = null;
  let mode: Mode = "chord";
  let tab: "chord" | "check" | "first" | "sing" | "tracks" | "notes" = "chord";
  /** The place that the "Notes" tab shows in the music, and the size of the music before it was enlarged for that. */
  let spot: Spot | null = null, sizeBefore: { was: number; now: number } | null = null;
  let itemKey: string | null = null;
  /** The missed note that is being added. */
  let adding: Missing | null = null;
  let zoom = 1;
  /** While first notes are practiced, the start of the music up to one measure fills the view. A zoom that a person chooses there replaces the fitted one. */
  let near: { reach: string; zoom: number | null; back: number } | null = null, shownZoom = 1;
  /** The notes that a practice plays now, and the one that the singer is to find. */
  let lit: { on: string[]; wanted?: string } | null = null;
  let bpm = 0;
  /** The sung tracks of the open project, and whether they are the chosen sound. */
  let fromChord = false, shownPlace = "", toBring = false;
  /** The question that the panel shows: empty for the list, null on the other tabs. */
  let shownQuestion: string | null = null, listScroll = 0;
  /** The folded parts of the to-do list that are open. */
  const unfolded = new Set<string>();
  /** The question about a word that is open on the Check tab, and what came of the questions so far. */
  let wordKey: string | null = null;
  const settledWords = new Map<string, { kept: boolean; edits: string[] }>();
  const skipped = new Set<string>();
  /** What the last button about words did, until the next one. `undo` holds the ids of its edits. */
  let said: { text: string; undo: string[] } | null = null;
  /** Words that were typed and not committed, by note and verse. They wait, whatever is opened meanwhile. */
  const drafts = new Map<string, string>();
  let tracks: Tracks | null = null, singing = false;
  /** How fast the sung tracks play, where 1 is as they were sung. */
  let sungSpeed = 1;
  /** The measures that repeat, counted from 0, and how much faster each time is, as a share. */
  let loop: { from: number; to: number } | null = null, faster = 0;
  /** Where an assistant opened or saved the song. Without `sha256` there is no song file yet. */
  let place = null as Place | null;
  /** The file that a person opened the song from or saved it to. At most one of `place` and this names a song file. */
  let songFile = null as SongFile | null, savingNow = false;
  /** The versions before each rewriting, the newest last. */
  let past: { project: Project; place: Place | null; songFile: SongFile | null; unsaved: boolean; made: Project }[] = [];
  /** The measures whose printed page an assistant has seen, and how far the reader is. */
  const seen = new Set<number>();
  let readingWords = "";
  let playing = false;
  /** The place that is lit: where the chosen chord begins, or what sounds now. */
  let moment: Moment | null = null, onPage: ((place: Moment) => Stretch | null) | null = null;
  let position = 0;
  /** The songs of the book that was looked through last, for opening another one of them. */
  let lastBook: { key: string; songs: BookSong[] | null } | null = null;
  let unsaved = false;
  let showPages = false;
  /** Whether the song map takes the place of the music. */
  let mapping = false;
  /** The simple view has only what helps a singer learn one part, `me`. `switched` says that a person has used it before, so the way back stays in sight. */
  let simple = false, me = "L", hearing: "all" | "me" | "others" = "all", switched = false;
  let showLevels = kept("showLevels"), showMelody = kept("showMelody"), hearLevels = kept("hearLevels"), followMarks = kept("followMarks");
  /** The singer whose words in one measure are being corrected, or the measure whose signs are. */
  /** `listed` says that the words were opened from the list on the Check tab. */
  let wording: { measure: number; voice: string; own?: boolean } | null = null, signing: number | null = null;
  /** The main speed that the page asks for, to notice when a correction changes it. */
  let printedBpm = 0;
  const muted = new Set<string>();
  /** The parts that are left out of the music on the screen. Files always have all of them. */
  const unseen = new Set<string>();
  /** Goes up when a newer sound or drawing replaces the one in progress. */
  let soundTurn = 0, drawTurn = 0, checkTurn = 0;

  // ---- The frame

  const picker = h("input", { type: "file", multiple: true, hidden: true, accept: ".barbershop,.zip,.musicxml,.xml,.mxl,.json,.pdf,.png,.jpg,.jpeg", onchange: () => { void open([...(picker.files ?? [])]); picker.value = ""; } });
  const title = h("h1", {}, "Quartet Theory");
  const subtitle = h("p", { class: "credits" });
  const live = h("p", { class: "visually-hidden", role: "status" });
  const notice = h("div", { class: "notice", role: "status", hidden: true });
  const pagesButton = h("button", { class: "bar-button", "aria-pressed": "false", onclick: () => { showPages = !showPages; void drawPages(); } }, "Original page");
  const help = services.versions?.length ? helpWindows({ root, simple: () => simple, versions: services.versions, build: async () => await services.version?.() ?? null, licenses: services.licenses, review: services.review,
    singingStatus: () => singer?.status ?? "", connect: services.connectClaude, save: async (name, data) => { if (services.save) return services.save(name, data); return put(name, new Uint8Array(await data.arrayBuffer()), data.type); } }) : null;
  const mapButton = h("button", { class: "bar-button full-only", id: "song-map", "aria-pressed": "false", title: "Draw the story of the song, and plan how to sing it", onclick: () => mapSong(!mapping) }, "Song map");
  const menuButton = h("button", { class: "bar-button always", id: "menu-button", popovertarget: "menu", "aria-label": "Menu", title: "Menu" }, icon("menu"));
  const detailsButton = h("button", { class: "edit-details full-only", id: "song-details", hidden: true, "aria-label": "Song details", title: "Correct the title, arranger, key, tempo or style", onclick: () => void attempt(() => correctDetails()) }, icon("edit"));
  const modeButton = h("button", { class: "bar-button", id: "view-mode", hidden: true, onclick: () => setSimple(!simple) });
  const iSing = h("select", { id: "i-sing", onchange: () => { me = iSing.value; followMe(); drawPanel(); void drawScore(); } });
  const header = h("header", { class: "top" }, h("div", { class: "names" }, h("div", { class: "heading" }, title, detailsButton), subtitle), h("div", { class: "actions" }, h("label", { class: "i-sing", for: "i-sing" }, "I sing", iSing), mapButton, pagesButton, modeButton, menuButton));

  const sheet = h("div", { class: "sheet", tabindex: 0, role: "group", "aria-label": "Score. Use the left and right arrow keys to move from note to note, and Enter to hear one." });
  let pageZoom = 1;
  const leaf = h("div", { class: "leaf" }), pageView = h("div", { class: "page-view" }, leaf), pager = h("div", { class: "row" });
  const pageSize = h("button", { class: "small", title: "Fit the page to the width", "aria-label": "Fit the original page to the width", onclick: () => zoomPage(1) }, "100%");
  const pageKey = h("p", { class: "page-key", role: "note", hidden: true });
  const facsimile = h("div", { class: "facsimile", hidden: true },
    pageKey, h("div", { class: "row pager" }, pager, h("div", { class: "row", role: "group", "aria-label": "Size of the original page" },
      h("button", { class: "small", "aria-label": "Smaller original page", onclick: () => zoomPage(pageZoom / 1.25) }, "−"), pageSize, h("button", { class: "small", "aria-label": "Larger original page", onclick: () => zoomPage(pageZoom * 1.25) }, "+"))), pageView);
  const stage = h("div", { class: "stage" }, sheet, facsimile);
  const panel = h("aside", { class: "panel", "aria-label": "Chord and notes to check" });
  const transport = h("footer", { class: "transport" });
  const welcome = h("section", { class: "welcome" });
  root.classList.add("viewer");
  // The border between the music and the panel can be dragged, or moved with the arrow keys. The style sheet keeps both sides wide enough.
  const border = h("div", { class: "border", role: "separator", tabindex: 0, "aria-orientation": "vertical", "aria-label": "Width of the panel", title: "Drag to change the width. Double-click for the usual width." });
  const work = h("main", { class: "work" }, stage, border, panel);
  function widen(to: number | null): void {
    if (to === null) work.style.removeProperty("--panel"); else work.style.setProperty("--panel", `${Math.round(to)}px`);
    sayWidth();
  }
  function sayWidth(): void {
    const now = Math.round(panel.getBoundingClientRect().width);
    if (now) for (const [k, v] of Object.entries({ now, min: PANEL_LEAST, max: Math.max(PANEL_LEAST, innerWidth - 420) })) border.setAttribute(`aria-value${k}`, String(v));
  }
  /** Remembers the width that is seen, which can be less than the one asked for. */
  function keepWidth(): void { widen(panel.getBoundingClientRect().width); try { localStorage.setItem("barbershop.panelWidth", work.style.getPropertyValue("--panel")); } catch { /* It lasts for this visit only. */ } }
  border.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); border.focus(); border.setPointerCapture(e.pointerId); });
  border.addEventListener("pointermove", (e) => { if (border.hasPointerCapture(e.pointerId)) widen(work.getBoundingClientRect().right - e.clientX - 4); });
  border.addEventListener("lostpointercapture", keepWidth);
  border.addEventListener("dblclick", () => { widen(null); try { localStorage.removeItem("barbershop.panelWidth"); } catch { /* Nothing was kept. */ } });
  border.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: 24, ArrowRight: -24, Home: -9999, End: 9999 }[e.key];
    if (!by) return;
    e.preventDefault();
    widen(panel.getBoundingClientRect().width + by);
    keepWidth();
  });
  try { const wide = parseFloat(localStorage.getItem("barbershop.panelWidth") ?? ""); if (wide) widen(wide); } catch { /* The usual width. */ }
  root.append(header, notice, welcome, work, transport, picker, live);

  /** An entry of the menu. The menu closes when it is chosen. */
  const entry = (name: string, act: () => void, about = ""): HTMLButtonElement => h("button", { onclick: () => { menu.hidePopover(); act(); } }, h("strong", {}, name), about && h("span", {}, about));
  const ORIGINALS = "Keeps all that is printed on them", CLEAN = "Redrawn, with the title and credits";
  const saveOriginals = entry("Original pages with chords (PDF)", () => void attempt(saveOriginal), ORIGINALS);
  const cleanEntry = entry("Clean new copy (PDF)", () => void attempt(saveClean), CLEAN);
  const saveEntry = entry("Save", () => void save(), "Everything, with your corrections"), saveAsEntry = entry("Save as…", () => void save(true), "In a new file");
  [saveEntry.id, saveAsEntry.id] = ["save", "save-as"];
  const exportMenu = h("details", { id: "export-menu", class: "full-only" }, h("summary", {}, h("strong", {}, "Export"), icon("down")),
    saveOriginals,
    cleanEntry,
    entry("MusicXML", () => void attempt(async () => { await put(`${nameInKey()}.musicxml`, nameInXml(music!.inView, project!.edits), "application/vnd.recordare.musicxml+xml"); }), "For notation programs"),
    entry("MIDI", () => void attempt(async () => { await put(`${nameInKey()}.mid`, writeMidi(printedTune(), music!.score.voices), "audio/midi"); }), "One track for each part"));
  const detailsEntry = entry("Song details", () => void attempt(() => correctDetails()), "Correct the title, arranger, key, tempo or style");
  const settingsEntry = entry("Settings", () => openSettings()), connectEntry = entry("Connect Claude", () => help?.connect?.open(), "Ask for changes in your own words");
  settingsEntry.hidden = !services.chordKinds;
  connectEntry.hidden = true;
  void help?.connect?.available().then((can) => { connectEntry.hidden = !can; });
  const newsEntry = help && entry("What's new", help.whatsNew), modeEntry = entry("Simple view", () => setSimple(!simple), "Learn one part, with fewer buttons");
  for (const el of [detailsEntry, settingsEntry, connectEntry, newsEntry]) el?.classList.add("full-only");
  modeEntry.id = "view-entry";
  const menu = h("div", { class: "menu", id: "menu", popover: "auto" }, entry("Open", openWindow), saveEntry, saveAsEntry, exportMenu, detailsEntry,
    h("div", { class: "part" }, modeEntry, settingsEntry, connectEntry),
    help && h("div", { class: "part" }, entry("User guide", help.guide), newsEntry, entry("About", help.about)));
  menu.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    const at = menuButton.getBoundingClientRect();
    menu.style.top = `${at.bottom + 6}px`;
    menu.style.right = `${Math.max(8, innerWidth - at.right)}px`;
    menu.style.maxHeight = `${innerHeight - at.bottom - 16}px`;
    exportMenu.hidden = saveEntry.hidden = detailsEntry.hidden = !project;
    saveAsEntry.hidden = !project || !services.songFileWindows;
    exportMenu.open = false;
    const into = songFile?.name ?? (place?.sha256 ? place.name : null);
    if (services.songFileWindows) saveEntry.lastElementChild!.textContent = into ? `Everything, in ${into}` : "Everything, in a file you name";
    saveOriginals.lastElementChild!.textContent = shift ? `These stay in the song's original key, ${keyIn(0)}` : ORIGINALS;
    cleanEntry.lastElementChild!.textContent = shift ? `Redrawn in ${keyIn()}, with the title and credits` : CLEAN;
    saveOriginals.hidden = !(project?.original && project.reading && Object.values(project.reading.notes).some((n) => n.box));
  });
  root.append(menu);

  function tell(words: string, bad = false, action?: HTMLElement): void {
    notice.hidden = !words;
    notice.classList.toggle("bad", bad);
    notice.replaceChildren(h("span", {}, words), action ?? "", words ? h("button", { "aria-label": "Close message", onclick: () => tell("") }, "Close") : "");
  }

  async function attempt(work: () => Promise<void>): Promise<void> {
    try { await work(); } catch (error) {
      console.error(error);
      const { measureId: at, cause } = error as { measureId?: string; cause?: string }, measure = at && music ? music.score.measures.findIndex((m) => m.id === at) : -1;
      tell(error instanceof ReaderProblem || (error as Error).name === "SingProblem" ? (error as Error).message : `That did not work: ${(error as Error).message}`, true,
        measure < 0 ? undefined : h("span", { class: "row" }, cause === "lengths" && claudeCanCheck(measure) && h("button", { onclick: () => { tell(""); askClaude(measure); } }, "Have Claude fix it"),
          h("button", { onclick: () => { tell(""); checkMeasure(measure); } }, cause === "lengths" ? "Fix it myself" : `Go to measure ${music!.score.measures[measure].number}`)));
    }
  }

  // ---- Opening and rebuilding

  /** Shows the window for opening files. */
  function openWindow(): void {
    const windows = services.songFileWindows;
    if (!windows) { picker.click(); return; }
    void attempt(async () => { const found = await windows.open(); if (found) await open(found.files, found.song); });
  }

  async function open(files: File[], song: SongFile | null = null): Promise<void> {
    if (!files.length || unsaved && project && !(await confirmLoss())) return;
    await attempt(async () => { if (await openNow(files)) [place, songFile] = [null, song]; });
  }

  /** Opens files whatever is open now. Gives false when the person cancels the reading. `pick` chooses the pages when a PDF is a book. */
  async function openNow(files: File[], pick: PickSong = (book) => chooseSong(root, book.name, book.songs, book.pages, book.trouble)): Promise<boolean> {
      let wasRead = false;
      const loaded = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
      const next = await openFiles(loaded).catch(async (error: unknown) => {
        if (!(error instanceof NeedsReader)) throw error;
        let pagesFile = loaded.find((f) => f.name === error.file) ?? null;
        if (!services.readPages || !pagesFile) throw new ReaderProblem("This page only opens music that has been read already. Open a saved project, or a PDF together with its score.musicxml and reading.json.");
        if (error.type === "application/pdf") pagesFile = await fromBook(pagesFile, pick);
        if (!pagesFile) return null;
        wasRead = true; // nothing keeps the result until the person saves it
        const found = await readInto(new File([pagesFile.bytes], pagesFile.name, { type: error.type }), error.type, services.readPages);
        return found && openFiles([pagesFile, { name: "score.musicxml", bytes: found.score }, { name: "reading.json", bytes: found.reading }]);
      });
      if (!next) return false;
      past = [];
      forgetWords();
      await show(next, wasRead);
      return true;
  }

  /** Puts a project on the screen. `loose` says that no file holds it yet. */
  async function show(next: Project, loose: boolean): Promise<void> {
      stopSound();
      [near, lit] = [null, null];
      [tracks, singing, sungSpeed, loop, faster] = [null, false, 1, null, 0];
      try { tracks = await openTracks(next.extras); } catch (e) { console.error(e); next.notes.push("The sung tracks in this project cannot be used. Everything else works."); }
      await player.loadTracks([]);
      paintSounds();
      const keyed = inKey(next), built = await build(keyed, true);
      hold(keyed);
      [music, ownMusic] = [built.music, built.own];
      [chord, noteId, run, itemKey, adding, position, unsaved, tab, zoom, showPages, spot, sizeBefore] = [null, null, null, null, null, 0, loose, "chord", 1, false, null, null];
      [moment, onPage] = [null, null];
      seen.clear();
      muted.clear();
      unseen.clear();
      for (const v of next.voices) player.setLevel(v.id, 1);
      if (simple) followMe();
      pages = null;
      root.classList.add("loaded");
      tell(next.notes.join(" "));
      if (next.original) try { pages = await Pages.open(next.original, services.pdfAssets); } catch (e) { console.error(e); tell("The original pages could not be shown, but the music opened."); }
      await mendCredits();
      mapSong(false);
      paint();
      songMap.opened();
      firstPitch?.opened();
      notesTab.opened();
      adjuster.opened();
      learning?.opened();
      void singer?.opened();
      await drawScore();
  }

  /** When a PDF is a songbook, gives only the pages of the song that `pick` chooses, or null when it chooses none. */
  async function fromBook(file: Loaded, pick: PickSong): Promise<Loaded | null> {
    if (!services.findSongs) return file;
    let sheets: Pages;
    try { sheets = await Pages.open(file.bytes, services.pdfAssets); } catch { return file; } // the reader says what is wrong with it
    try {
      const short = sheets.count <= LONGEST_SONG, find = services.findSongs, key = await sha256(file.bytes);
      if (sheets.count < SHORTEST_BOOK && pick.any !== true) return file;
      if (lastBook?.key !== key && pick.any !== true) {
        const found = await working(`Looking for the songs in ${file.name}`, "Opening the file.", async (told, signal) => ({ songs: await find(new File([file.bytes], file.name, { type: "application/pdf" }), told, signal) }),
          `This PDF has ${sheets.count} pages, so it ${short ? "may be" : "looks like"} a songbook. The app is making a list of the songs in it, so that you can choose one.`);
        if (!found) return null;
        lastBook = { key, songs: found.songs };
      }
      const songs = lastBook?.key === key ? lastBook.songs : null;
      if ((songs?.length ?? 0) < 2 && short && pick.any !== true) return file;
      const choice = await pick({ name: file.name, songs: songs && songs.length > 1 ? songs : [], pages: sheets, trouble: songs ? "" : `The app could not look for songs in ${file.name}.` });
      if (choice === "whole" || !choice) return choice && file;
      const { first, last } = choice, title = choice.title || songs?.find((s) => s.first === first && s.last === last)?.title;
      const name = (title ?? `${file.name.replace(/\.pdf$/i, "")}, ${first === last ? `page ${first}` : `pages ${first}-${last}`}`).replace(/\s*[\\/:*?"<>|]+\s*/g, " - ").replace(/^[ -]+|[ -]+$/g, "");
      return { name: `${name}.pdf`, bytes: await takePages(file.bytes, first, last) };
    } finally { sheets.close(); }
  }

  /** Shows how far the reader is. Gives null when the person cancels. */
  const readInto = (file: File, type: string, read: PageReader): Promise<FoundNotes | null> => working(`Reading ${file.name}`, "Sending the file to the PDF reader.", (told, signal) => read(file, type, told, signal));

  async function working<T>(title: string, start: string, work: (told: (p: ReadingProgress) => void, signal: AbortSignal) => Promise<T>, why = ""): Promise<T | null> {
    const stop = new AbortController();
    const how = h("p", { role: "status" }, start), scan = h("p", { hidden: true }, "Its pages are scanned pictures, so the app first has to recognize the text on them. In a large book, this can take a minute or more."), bar = h("progress", { "aria-label": "Pages read" });
    const dialog = h("dialog", { class: "working", "aria-labelledby": "reading-title", oncancel: () => stop.abort() }, h("h2", { id: "reading-title" }, title), why && h("p", {}, why), scan, how, bar,
      h("form", { method: "dialog" }, h("button", { class: "plain", onclick: () => stop.abort() }, "Cancel")));
    root.append(dialog);
    dialog.showModal();
    try {
      return await work(({ page, pageCount, secondsLeft, search }) => {
        const left = secondsLeft === undefined ? "" : secondsLeft < 50 ? " Less than a minute left." : ` About ${Math.round(secondsLeft / 60) || 1} ${secondsLeft < 90 ? "minute" : "minutes"} left.`;
        const words = readingWords = (search ? searchWords(search) : page && pageCount ? `Page ${page} of ${pageCount}.` : "Waiting for the reader to start.") + left;
        if (how.textContent !== words) how.textContent = words;
        if (search) { bar.max = 1; bar.value = search.done; if (search.scanned) scan.hidden = false; }
        else if (page && pageCount) { bar.max = pageCount; bar.value = page - 0.5; }
      }, stop.signal);
    } catch (error) {
      if (stop.signal.aborted) return null;
      throw error;
    } finally { dialog.remove(); }
  }

  function confirmLoss(): Promise<boolean> {
    return new Promise((resolve) => {
      const dialog = h("dialog", { "aria-labelledby": "loss" }, h("h2", { id: "loss" }, "Open another song?"), h("p", {}, "This one has not been saved since it was read or changed."),
        h("form", { method: "dialog" }, h("button", { value: "stay", class: "plain" }, "Keep working"), h("button", { value: "go", class: "strong" }, "Open without saving")));
      dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "go"); });
      root.append(dialog);
      dialog.showModal();
    });
  }

  const inKey = (p: Project): InKey => ({ source: p, view: p, shift: null, ...transposeProject(p) });
  function hold(k: InKey): void { ({ source, view: project, shift } = k); }

  /** Works out everything about a song, in the key it is transposed to and in the key of the page. `fresh` says that it was opened just now. */
  async function build({ source: p, view, shift: by }: InKey, fresh = false): Promise<{ music: Music; own: Music }> {
    if (!by) { const only = await read(p, fresh); return { music: only, own: only }; }
    // The names are found in the key of the page and move along, as the notes do. What is wrong is told once, for the shown key.
    const own = await read({ ...p, notes: [] }, fresh);
    const roots = own.analysis.chords.map((c) => c.root && /^[A-G][#b]*/.exec(chordThere(by, c.measureId, c.name))![0]);
    return { own, music: await read(view, fresh, roots) };
  }

  async function read(p: Project, fresh: boolean, roots?: (string | null)[]): Promise<Music> {
    const { xml, skipped } = applyEdits(p.xml, p.edits, p.voices);
    if (skipped.length) p.notes.push(`${skipped.length} ${skipped.length === 1 ? "correction" : "corrections"} could not be applied: ${skipped[0].why}`);
    const score = readScore(xml, p.voices), twice = writtenTwice(score, p.edits);
    // The words of one line that somebody wrote for several singers are shown once, as if they were printed that way.
    for (const n of score.notes) if (twice.has(n.id)) n.lyrics = [];
    const analysis = await nameChords(xml, p, roots), passages = passagesOf(score, analysis.melody);
    const items = findItems(score, p.reading, analysis, p.edits);
    const list = await knownWords(), misread = list ? doubtfulWords(score, p.edits, list) : [];
    const doubtful = new Set(items.filter((i) => !i.settled).flatMap((i) => i.noteIds));
    const starts = new Map(score.measures.map((m) => [m.id, m.start]));
    const chordTicks = analysis.chords.map((c) => (starts.get(c.measureId) ?? 0) + Math.round(quarters(c.offset) * score.ticksPerQuarter));
    levelsFor({ analysis, passages, chordTicks }, readByHand(p.extras[BALANCE]));
    const chordOf = new Map<string, Chord>(), degrees = new Map<string, string>();
    for (const c of analysis.chords) for (const m of c.members) if (!chordOf.has(m.noteId)) {
      chordOf.set(m.noteId, c);
      if (c.root !== null) degrees.set(m.noteId, m.degree);
    }
    const labels: Label[] = printedChords(analysis.chords).map((c) => ({ chord: c, doubtful: c.confidence < CHORD_DOUBT || c.members.some((m) => doubtful.has(m.noteId)) }));
    const reworded = new Set(p.edits.filter((e) => e.field === "lyric" && e.op === "set" && (e.status ?? "applied") === "applied" && e.noteId).map((e) => e.noteId!));
    const corrected = new Set(p.edits.filter((e) => e.field !== "lyric" && (e.op === "set" || e.op === "insert") && (e.status ?? "applied") === "applied" && e.noteId).map((e) => e.noteId!));
    const main = Math.round(printedTempo(score));
    if (!bpm || fresh || bpm === printedBpm) bpm = main;
    printedBpm = main;
    return { xml, inView: twice.size ? withoutWords(xml, twice) : xml, score, analysis, items, misread, marks: { labels, degrees, doubtful, corrected, reworded, misread: new Set(misread.flatMap((w) => w.places.flatMap((x) => x.notes.map((n) => n.id)))) }, chordTicks, chordOf, passages, ...timed(score, analysis) };
  }

  let words: Promise<WordList | null> | undefined;
  /** The words are only a help, so a song opens without them too. */
  const knownWords = (): Promise<WordList | null> => (words ??= (services.wordList?.() ?? Promise.resolve(null)).catch((error) => { console.error(error); words = undefined; return null; }));

  function timed(score: Score, analysis: Analysis): Pick<Music, "performance" | "balanced"> {
    const performance = singing && tracks ? tracks.perform(score, sungSpeed) : perform(score, bpm, followMarks);
    return { performance, balanced: balance(performance, score, analysis.chords) };
  }

  let rules = readRules();
  function levelsFor({ analysis, passages, chordTicks }: Pick<Music, "analysis" | "passages" | "chordTicks">, byHand: ByHand[]): void {
    setLevels(analysis, byHand, rules, services.chordKinds, (_, i) => passageAt(passages, chordTicks[i])?.voice);
  }
  /** What the sung tracks need so that they are heard with the balance that is wanted now. The one they were sung with is in their sound. */
  const sungChange = (): ReturnType<Tracks["toBalance"]> => {
    if (!tracks) return null;
    const { score, analysis } = music!, sung = tracks.perform(score);
    return tracks.toBalance(balance(sung, score, analysis.chords), balance(sung, score, usualChords(analysis.chords)));
  };
  /** The changes of volume for the sung tracks: to the balance of now, or to none at all. */
  const sungLevels = (): ((track: Track) => Course | undefined) => {
    if (!hearLevels) return (track) => track.even;
    const change = sungChange();
    return (track) => change?.get(track.voice);
  };

  /** For MIDI, which follows the printed music also when the sung tracks are chosen. */
  const printedTune = (): Performance => { const p = perform(music!.score, bpm, followMarks); return { ...p, notes: shaped(hearLevels ? balance(p, music!.score, music!.analysis.chords) : p.notes) }; };

  /** The notes as they are to be played now. */
  const tune = (): Balanced[] => shaped(hearLevels ? music!.balanced : music!.performance.notes);

  /** What gets drawn on the score and in the PDFs. */
  const drawn = (): Marks => ({ ...music!.marks, levels: showLevels && !simple ? levelsOf(music!.analysis.chords) : undefined, melody: showMelody && !simple ? melodyLine() : undefined, ...(simple ? { degrees: new Map() } : {}) });
  const melodyLine = (): Marks["melody"] => melodyNotes(music!.score, music!.passages).map(({ id, voice }) => ({ id, voice }));

  /** A name the analyzer does not know, such as one from a newer version, must not keep a song from opening. */
  async function nameChords(xml: string, p: Project, roots?: (string | null)[]): Promise<Analysis> {
    const left = p.edits.filter((e) => e.field === "chord-name" || e.field === "key" || e.field === "melody");
    for (;;) {
      try { return await services.analyze(xml, p.voices, left, p.reading?.notes, roots, p.reading?.melodyLines); } catch (error) {
        const at = left.findIndex((e) => e.id === (error as { editId?: string }).editId);
        if (at < 0) throw error;
        const [gone] = left.splice(at, 1);
        p.notes.push(`${(error as Error).message} That ${gone.field === "melody" ? "correction" : "name"} was left out, but it stays in the project.`);
      }
    }
  }

  /** Settles when the last change is through, so that an assistant never works on a song that is half up to date. */
  let changing: Promise<unknown> = Promise.resolve();
  function change(edits: Project["edits"]): Promise<void> {
    return inTurn(bringUpToDate(() => ({ edits: shift ? editsBack(source!, project!, shift, edits) : edits })));
  }
  function inTurn(work: Promise<void>): Promise<void> {
    changing = work.catch(() => {});
    return work;
  }

  /** Applies new corrections, or another key, and brings everything up to date. The chords are analyzed again. */
  async function bringUpToDate(what: () => Pick<Project, "edits"> | Pick<Project, "transpose">): Promise<void> {
    if (!source || !music) return;
    stopSound();
    const next: Project = { ...source, ...what(), notes: [] };
    const tick = chord ? music.chordTicks[music.analysis.chords.indexOf(chord)] : 0;
    const before: InKey = { source, view: project!, shift }, keyed = inKey(next);
    hold(keyed);
    let built;
    try { built = await build(keyed); } catch (e) { if (source === next) hold(before); throw e; }
    if (source !== next) return; // another change came meanwhile, and it holds this one too
    [music, ownMusic] = [built.music, built.own];
    onPage = null;
    unsaved = true;
    adding = null;
    run = null;
    chord = chord && music.analysis.chords[chordAt(tick)];
    moment = chord && placeAt(music.performance, timeOf(chord));
    if (next.notes.length) tell(next.notes.join(" "), true);
    else await tellIfOld();
    void singer?.corrected();
    paint();
    await drawScore();
  }

  // ---- The details of the song

  /** Lets a person correct the title, arranger, key, tempo and style. They are those of the page, also when the song is transposed. */
  async function correctDetails(spot?: TempoSpot): Promise<void> {
    if (!source || !ownMusic) return;
    const p = source, { score, analysis } = ownMusic, was = p.edits, named = speeds(score).length > 0;
    const about: DetailsOf = { xml: p.xml, edits: was, score, analysis, texts: credits(), bpm: named ? printedTempo(score) : bpm };
    const written = new TextDecoder().decode(p.extras[SONG_NOTES]);
    let usual: Instrument | null = null;
    const quiet = (): void => { stopSound(); if (usual) player.instrument = usual; usual = null; };
    const want = await askDetails(root, about, { spot, notes: written, listen: {
      stop: quiet,
      async loop(next, onTime) {
        quiet();
        usual = player.instrument;
        player.instrument = "piano"; // it begins its notes clearly, so the rhythm is easy to hear
        await attempt(async () => { for (let onward = false; ; onward = true) { const { tones, length } = next(); if (!(await player.play(tones, { until: length, onTime, onward, early: 0.15 }))) return; } });
      },
      async song(details, measure) {
        quiet();
        await attempt(async () => {
          const { edits } = decideDetails(about, details), heard = perform(readScore(applyEdits(p.xml, edits, p.voices).xml, p.voices), details.start || about.bpm), from = heard.spans.findIndex((x) => x.measure === measure);
          await player.play(heard.notes, { from: heard.spans[from].start, until: heard.spans[Math.min(heard.spans.length, from + 4) - 1].end });
        });
      },
    }, transposed: shift ? `These are the keys of the original page. You see the song in ${keyIn()}, and it stays that far from the page.` : "" });
    if (!want || source !== p) return;
    if (want.notes !== written) {
      const { [SONG_NOTES]: _, ...others } = p.extras;
      keepExtras(want.notes ? { ...others, [SONG_NOTES]: new TextEncoder().encode(want.notes) } : others);
      unsaved = true;
    }
    const { edits, tempo, style } = decideDetails(about, want);
    if (edits === was || edits.length === was.length && edits.every((e, i) => e === was[i])) return;
    await recordDetails(edits, tempo, style);
    const notes = notesInWords(correctSignatures(p.xml, edits).changed, correctSignatures(p.xml, was).changed, score);
    if (!notes) return;
    // The app can't know a sign that seemed to say nothing under the old signature, so the person has to look.
    tell(`${notes} If the page has a sign such as ♮ before one of them, click that note and choose Fix.`, false, h("button", { onclick: () => { tell(""); void attempt(() => recordDetails(was, tempo, style)); } }, "Undo"));
  }

  /** `tempo` and `style` say what the edits are about, because playing and singing then have to follow the marks. */
  async function recordDetails(edits: Project["edits"], tempo: boolean, style: boolean): Promise<void> {
    if (tempo || style) { followMarks = true; keep("followMarks", true); }
    if (tempo) {
      bpm = printedBpm; // the new speed counts, and not one that was chosen on the slider before
      const { tempo: _, speed: __, ...rest } = vocalSettings();
      if (project!.extras[SETTINGS]) keepExtras({ ...project!.extras, [SETTINGS]: new TextEncoder().encode(`${JSON.stringify(rest, null, 1)}\n`) });
    }
    await inTurn(bringUpToDate(() => ({ edits })));
  }

  // ---- Transposing

  let shifts = { xml: "", edits: [] as Project["edits"], by: new Map<number, Shift>() };
  /** A key of the song's beginning: the one that is shown, or the one this many half steps from the page. */
  function keyIn(semitones = source?.transpose ?? 0): string {
    const key = ownMusic?.analysis.keys[0];
    if (!key) return semitones ? `the key ${howFar(semitones)}` : "its original key";
    const name = `${key.tonic} ${key.mode}`, { xml, edits } = source!;
    if (!semitones) return pretty(name);
    if (shifts.xml !== xml || shifts.edits !== edits) shifts = { xml, edits, by: new Map() };
    if (!shifts.by.has(semitones)) shifts.by.set(semitones, shiftOf(correctSignatures(xml, edits).xml, semitones));
    return pretty(keyThere(shifts.by.get(semitones)!, key.measureId, name));
  }
  /** The name for a file that holds the shown key, in letters that every computer allows. */
  const nameInKey = (): string => (shift ? `${project!.name} in ${keyIn().replaceAll("♭", "b").replaceAll("♯", "#")}` : project!.name);
  /** The title for what is sung or made in the shown key. The original key has none, so that both can stand side by side. */
  const titleInKey = (): string => { const name = title.textContent || project!.name; return shift ? `${name} (${keyIn().replaceAll("♭", "b").replaceAll("♯", "#")})` : name; };

  let goal: number | null = null;
  /** Moves the whole song. Presses that come while it is being worked out are done together afterwards. */
  async function transposeTo(semitones: number): Promise<void> {
    if (!source) return;
    const working = goal !== null;
    goal = Math.min(FURTHEST, Math.max(-FURTHEST, semitones));
    paintKey();
    if (working) return;
    const on = playing;
    try {
      while (goal !== (source.transpose ?? 0)) {
        const to: number = goal, was: number = source.transpose ?? 0;
        await changing;
        await inTurn(bringUpToDate(() => ({ transpose: to || undefined })));
        firstPitch?.moved(to - was);
      }
    } finally { goal = null; paintKey(); }
    // The singing cannot move along, so another sound takes over until the song is sung again.
    const elsewhere = sungIn();
    paintSounds();
    if (singing && elsewhere) {
      await choose(player.instrument);
      paintSounds();
      tell(`The song is in ${keyIn()} now. The sung tracks were sung in ${elsewhere}, so you hear ${instrument.selectedOptions[0]?.textContent?.toLowerCase() ?? "another sound"} instead. Sing the song again to hear it sung in ${keyIn()}.`);
    }
    learning?.moved();
    live.textContent = `The song is in ${keyIn()}.`;
    if (on && !playing) void togglePlay();
  }

  /** The key of the sung tracks, when it is not the one that is shown. */
  function sungIn(): string | null {
    const above = tracks && music ? tracks.above(music.score) : 0;
    return above ? keyIn((source!.transpose ?? 0) + above) : null;
  }

  function chordAt(tick: number): number {
    const ticks = music!.chordTicks;
    let i = ticks.findLastIndex((t) => t <= tick + 0.5);
    if (i < 0) i = 0;
    return i;
  }

  // ---- The score

  /** The music with the parts that a person wants to see. */
  let some: SomeParts & { of: string } | null = null;
  function partsInView(): SomeParts {
    const { inView: xml, score } = music!;
    if (!unseen.size) return { xml, lent: new Map() };
    const shown = new Set(score.voices.map((v) => v.id).filter((v) => !unseen.has(v))), of = `${[...shown].join()} ${xml}`;
    if (some?.of !== of) some = { of, ...onlyVoices(xml, score, shown) };
    return some;
  }
  /** Brings back the parts of these notes when none of them is in view, so that nobody is asked about a note that is hidden. */
  function reveal(ids: string[]): void {
    const voices = new Set(music!.score.notes.filter((n) => ids.includes(n.id)).map((n) => n.voice));
    if (!voices.size || [...voices].some((v) => !unseen.has(v))) return;
    for (const v of voices) unseen.delete(v);
    paintSeen();
    void drawScore(true);
  }

  /** Draws the music anew, for example in another size, and keeps the place. `bring` shows what is highlighted even if it was out of view. `under` is the mouse, and the measure there stays where it is. */
  async function drawScore(bring = false, under?: { x: number; y: number }): Promise<void> {
    if (!music) return;
    toBring ||= bring;
    const inView = (el: Element | null | undefined): boolean => { const at = el?.getBoundingClientRect(), view = sheet.getBoundingClientRect(); return at !== undefined && at.bottom > view.top && at.top < view.bottom; };
    const highlighted = (): Element | null => sheet.querySelector(".asking") ?? sheet.querySelector(".band");
    const away = (m: Element): number => { const b = m.getBoundingClientRect(); return Math.hypot(Math.max(b.left - under!.x, 0, under!.x - b.right), Math.max(b.top - under!.y, 0, under!.y - b.bottom)); };
    const seen = [...sheet.querySelectorAll("g.measure")].filter(inView);
    const wanted = !under && (toBring || inView(highlighted())), top = under ? seen.sort((a, b) => away(a) - away(b))[0] : seen[0], from = top && top.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
    const mine = ++drawTurn, width = Math.max(340, sheet.clientWidth - 24), { xml, lent } = partsInView();
    const place = async (size: number): Promise<boolean> => {
      // The logo leaves when the music needs the room: in larger sizes, in a narrow view, and beside a single staff.
      const logo = !near && size < 1.01 && width >= 640 && new Set(music!.score.voices.filter((v) => !unseen.has(v.id)).map((v) => v.part)).size > 1;
      // A line that is too full gives its last measure to the next one, which can then be too full itself.
      for (let lines: number[] | null = [], left = 12; lines; left--) {
        const svg = await draw(xml, { width, scale: 42 * size, labels: music!.marks.labels, logo, lines });
        if (mine !== drawTurn) return false;
        sheet.innerHTML = svg;
        lines = near || !left ? null : crowded(sheet);
      }
      if (logo) placeLogo(sheet, logoUrl);
      shownZoom = size;
      return true;
    };
    if (near && near.zoom === null) { if (!(await fitStart(near.reach, place))) return; }
    else if (!(await place(near?.zoom ?? zoom))) return;
    if (near) sheet.scrollTop = 0;
    const marks = drawn(), withLent = (ids?: Set<string>): Set<string> => new Set([...ids ?? []].flatMap((id) => [id, ...(lent.has(id) ? [lent.get(id)!] : [])]));
    annotate(sheet.querySelector("svg")!, { ...marks, misread: withLent(marks.misread), reworded: withLent(marks.reworded) });
    if (simple) for (const n of music.score.notes) if (n.voice === me) sheet.querySelector(`[id="${n.id}"]`)?.classList.add("my-part");
    highlight(false);
    markLoop();
    followQuestion(false);
    if (near) return;
    toBring = false;
    const target = wanted ? highlighted() : null, again = top && sheet.querySelector(`[id="${top.id}"]`);
    if (target) {
      const at = target.getBoundingClientRect(), view = sheet.getBoundingClientRect();
      if (at.top < view.top + 10 || at.bottom > view.bottom - 10) sheet.scrollBy({ top: at.top - view.top - Math.max(40, (view.height - at.height) / 2), behavior: "instant" });
    } else if (again) sheet.scrollBy({ top: again.getBoundingClientRect().top - sheet.getBoundingClientRect().top - from!, behavior: "instant" });
  }

  /** Draws the music as large as it can be while the measures from the start to `reach` stay in view, on one line where they fit. */
  async function fitStart(reach: string, place: (size: number) => Promise<boolean>): Promise<boolean> {
    const { measures, notes } = music!.score, to = Math.max(measureOf(reach), measures[0]?.pickup ? 1 : 0);
    const last = notes.findLast((n) => n.measure <= to && n.measure >= 0 && !unseen.has(n.voice))?.id;
    const room = matchMedia("(max-width: 900px)").matches ? innerHeight * 0.56 : sheet.clientHeight;
    const look = (): { line: DOMRect; end: DOMRect; one: boolean } | null => {
      const line = sheet.querySelector("g.system"), end = sheet.querySelector(`[id="${last}"]`)?.closest("g.measure");
      return line && end ? { line: line.getBoundingClientRect(), end: end.getBoundingClientRect(), one: line.contains(end) } : null;
    };
    if (!(await place(1))) return false;
    const plain = look();
    if (!plain) return true;
    if (!plain.one) {
      const size = Math.max(0.6, room / (plain.end.bottom - plain.line.top + 60));
      return size >= 1 || place(size);
    }
    let size = Math.min(2.4, sheet.clientWidth / (plain.end.right - plain.line.left), room / (plain.line.height + 60));
    for (; size > 1.05; size /= 1.12) {
      if (!(await place(size))) return false;
      const now = look();
      if (now?.one && now.line.height + 40 <= room) return true;
    }
    return place(1);
  }

  /** Moves the view to the start of the music for the "First pitch" tab, and back to where it was afterwards. */
  function comeNear(): void {
    const reach = tab === "first" ? firstPitch?.reach() ?? null : null;
    if (reach === (near?.reach ?? null)) return;
    if (reach !== null) {
      near = { reach, zoom: null, back: near?.back ?? sheet.scrollTop };
      void drawScore();
      return;
    }
    const { back } = near!;
    near = null;
    firstPitch?.stop();
    void drawScore().then(() => { if (!near) sheet.scrollTop = back; });
  }

  const measureOf = (id: string): number => music!.score.measures.findIndex((m) => m.id === id);

  /** Lights the current chord: its notes, and a band from its name down to the bass. */
  function highlight(scroll: boolean): void {
    sheet.querySelectorAll(".on, .picked").forEach((el) => el.classList.remove("on", "picked"));
    sheet.querySelector(".band")?.remove();
    lightWords();
    if (lit) {
      const find = (id?: string): Element | null => (id ? sheet.querySelector(`[id="${id}"]`) : null), on = lit.on.map(find);
      on.forEach((g) => g?.classList.add("on"));
      find(lit.wanted)?.classList.add("picked");
      const one = on[0] ?? find(lit.wanted), at = one?.getBoundingClientRect(), view = sheet.getBoundingClientRect();
      if (at && (at.top < view.top || at.bottom > view.bottom)) sheet.scrollBy({ top: at.top - view.top - 80 });
      return;
    }
    if (!chord) return;
    const drawing = sheet.querySelector<SVGSVGElement>("svg.definition-scale");
    const heads = chord.members.map((m) => sheet.querySelector<SVGGElement>(`[id="${m.noteId}"]`)).filter((x) => x !== null);
    if (!drawing || !heads.length) return;
    for (const g of heads) g.classList.add("on");
    if (noteId) sheet.querySelector(`[id="${noteId}"]`)?.classList.add("picked");
    const starting = heads.filter((g) => music!.chordOf.get(g.id) === chord);
    const spots = (starting.length ? starting : heads).map((g) => g.querySelector<SVGGElement>(".notehead")!.getBBox());
    const system = heads[0].closest<SVGGElement>("g.system")!.getBBox();
    // A held chord with no new note is marked where it begins to differ, just after the notes still sounding.
    const left = Math.min(...spots.map((b) => b.x)) - 110, right = Math.max(...spots.map((b) => b.x + b.width)) + 230;
    const band = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [k, v] of Object.entries({ class: "band", x: left, y: system.y - 60, width: right - left, height: system.height + 120, rx: 60 })) band.setAttribute(k, String(v));
    drawing.querySelector("g.page-margin, g")!.prepend(band);
    if (scroll) {
      const at = band.getBoundingClientRect(), view = sheet.getBoundingClientRect();
      if (at.top < view.top + 10 || at.bottom > view.bottom - 10) sheet.scrollBy({ top: at.top - view.top - 40, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  }

  /** Lights the words that are sung at the moment. */
  function lightWords(): void {
    sheet.querySelectorAll(".sung").forEach((el) => el.classList.remove("sung"));
    if (!moment || !chord || lit) return;
    const { lent } = partsInView();
    for (const w of wordsAt(music!.score, moment)) sheet.querySelector(`[id="${lent.get(w.noteId) ?? w.noteId}"]`)?.querySelectorAll("g.verse")[w.line]?.classList.add("sung");
  }

  function select(next: Chord | null, note: string | null = null, scroll = true): void {
    if (next === chord && note === noteId) return;
    if (next?.measureId !== chord?.measureId) signing = null;
    [wording, said] = [null, null];
    chord = next;
    noteId = note;
    moment = next && placeAt(music!.performance, timeOf(next));
    highlight(scroll);
    if (tab === "chord") drawPanel();
    if (showPages) void drawPages();
  }

  /** Leaves no chord chosen. */
  function unselect(): void {
    if (!chord) return;
    stopSound();
    run = null;
    select(null, null, false);
  }

  /** The note closest to a click, so that nobody has to hit a small notehead exactly. */
  function nearest(x: number, y: number): Element | null {
    let best: Element | null = null, distance = 24;
    for (const head of sheet.querySelectorAll("g.notehead")) {
      const b = head.getBoundingClientRect(), d = Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y);
      if (d < distance) { best = head.closest("g.note"); distance = d; }
    }
    return best;
  }

  sheet.addEventListener("click", (event) => {
    if (!music) return;
    const target = event.target as Element;
    const name = target.closest("g.harm"), note = name ? null : target.closest(".notehead, .syl")?.closest("g.note") ?? nearest(event.clientX, event.clientY);
    const picked = note ? music.chordOf.get(note.id) : music.analysis.chords.find((c) => c.id === name?.getAttribute("data-chord"));
    if (!picked) { unselect(); return; }
    run = null;
    if (tab === "check") tab = "chord";
    const syllable = name ? null : target.closest("g.syl")?.closest("g.note"), owner = syllable && [...partsInView().lent].find(([, at]) => at === syllable.id)?.[0];
    const sung = syllable && music.score.notes.find((n) => n.id === (owner ?? syllable.id));
    if (sung && tab === "chord" && !simple) {
      stopSound();
      chord = null;
      select(picked, sung.id, false);
      wording = { measure: sung.measure, voice: sung.voice };
      drawPanel();
      panel.querySelector<HTMLInputElement>(`[id="words-${sung.id}-1"]`)?.select();
      return;
    }
    chord = null;
    select(picked, note?.id ?? null, false);
    drawPanel();
    position = timeOf(picked);
    paintTransport();
    void sound(picked, mode, note?.id);
  });

  sheet.addEventListener("keydown", (event) => {
    if (!music) return;
    if (event.key === "Enter" && chord) { event.preventDefault(); void sound(chord, mode); }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { firstPitch?.stop(); stopSound(); if (!(event.target as HTMLElement).closest("dialog")) unselect(); return; }
    const el = event.target as HTMLElement;
    if (event.key === " " && music && !el.closest("button, input, textarea, select, dialog, [role=button], summary")) { event.preventDefault(); void togglePlay(); }
  });

  // The left and right arrow keys go from note to note, whatever was clicked last. They keep their own meaning where one types or
  // chooses something, and on tabs that were reached with the keyboard.
  let byKeyboard = false;
  document.addEventListener("pointerdown", () => { byKeyboard = false; }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab") byKeyboard = true;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !music) return;
    const el = event.target as HTMLElement;
    if (el !== slider && el.closest("input, textarea, select, dialog, [popover], [contenteditable], [role=separator], [role=slider]") || byKeyboard && el.closest("[role=tab]")) return;
    event.preventDefault();
    event.stopPropagation();
    step(event.key === "ArrowRight" ? 1 : -1);
  }, true);

  // ---- Sound

  const tonesOf = (c: Chord): Tone[] => c.members.map((m) => ({ voice: m.voice, midi: midiOf(parsePitch(m.printed)), start: 0, length: 2.2, level: hearLevels ? m.level : undefined })).sort((a, b) => a.midi - b.midi);

  function stopSound(): void {
    soundTurn++;
    learning?.pause();
    player.stop();
    hush();
    if (playing) { playing = false; paintTransport(); }
    panel.querySelectorAll(".saying").forEach((el) => el.classList.remove("saying"));
  }

  /** What each singer sings while this chord lasts, from low to high. */
  function clipsOf(c: Chord): Clip[] {
    // A single chord is heard as it was sung, also when the song plays at another speed.
    const { performance, analysis } = music!, now = timeOf(c), next = analysis.chords[analysis.chords.indexOf(c) + 1];
    const later = next ? timeOf(next, now) : 0, end = later > now ? later : performance.spans.find((s) => s.end > now + 0.01)?.end ?? performance.duration;
    const at = now * sungSpeed, to = end * sungSpeed;
    return fromBelow(c).map((m) => { const s = tracks!.syllable(m.noteId, at + 0.12); return { voice: m.voice, from: s ? Math.max(s.from, at - 0.12) : 0, to: s ? Math.min(s.to, Math.max(to, at + 0.35)) : 0 }; });
  }

  async function sound(c: Chord, how: Mode, note?: string): Promise<void> {
    stopSound();
    const mine = soundTurn, tones = tonesOf(c), step = 0.45;
    const clips = singing ? clipsOf(c) : null, change = clips ? sungLevels() : undefined, together = clips?.length ? Math.min(...clips.filter((x) => x.to).map((x) => x.from)) : 0;
    const chorus = (after = 0): (Clip & { after: number })[] => clips!.map((x) => ({ ...x, after: after + Math.max(0, x.from - together) }));
    await attempt(async () => {
      if (clips && how === "chord") {
        const one = note && tracks!.syllable(note, position * sungSpeed + 0.12);
        if (note && !one) tell("This note is not in the sung tracks.");
        else await player.playClips(one ? [one] : chorus(), change);
        return;
      }
      if (clips && how === "arpeggio") {
        let after = 0;
        const turns = clips.map((x) => { const mineAt = after; after += x.to - x.from + (x.to ? 0.1 : 0); return { ...x, after: mineAt }; });
        await player.playClips([...turns, ...chorus(after + 0.15)], change);
        return;
      }
      if (how === "chord") { await player.play(tones); return; }
      if (how === "arpeggio") { await player.play(tones.map((t, i) => ({ ...t, start: i * step, length: (tones.length - i) * step + 1.6 }))); return; }
      const going = (): boolean => mine === soundTurn;
      prepareVoice(explanationOf(c, nameOf));
      await say(`${spokenChord(c)}.`);
      for (const [i, m] of fromBelow(c).entries()) {
        if (!going()) return;
        const row = panel.querySelector(`tr[data-voice="${m.voice}"]`);
        row?.classList.add("saying");
        await say(spokenMember(m, nameOf(m.voice)));
        if (going()) await (clips ? player.playClips([clips[i]], (track) => track.even) : player.play([{ ...tones[i], length: 1, level: 0 }]));
        row?.classList.remove("saying");
      }
      if (going()) await (clips ? player.playClips(chorus(), change) : player.play(tones));
      if (going() && spokenRole(c)) await say(spokenRole(c));
      if (going() && c.balance) await say(speakable(c.balance));
    });
  }

  const nameOf = (voice: string): string => music!.score.voices.find((v) => v.id === voice)?.name ?? voice;

  function timeOf(c: Chord, near = position): number {
    const { performance, chordTicks, analysis } = music!;
    const tick = chordTicks[analysis.chords.indexOf(c)], measure = measureOf(c.measureId);
    // In a repeated section, stay in the time through that is playing now.
    const spans = performance.spans.map((s, i) => ({ ...s, i })).filter((s) => s.measure === measure);
    const span = spans.findLast((s) => s.start <= near + 0.001) ?? spans[0];
    return span ? performance.timeIn(span.i, tick) : 0;
  }

  function follow(seconds: number): void {
    const { performance, analysis } = music!;
    position = seconds;
    const at = placeAt(performance, seconds), now = analysis.chords[chordAt(at.tick)];
    if (now && now !== chord && now.measureId === music!.score.measures[at.measure].id) select(now);
    moment = at;
    lightWords();
    if (showPages && pages) markMoment();
    slider.value = String(seconds);
    clock.textContent = time(seconds);
  }

  async function togglePlay(): Promise<void> {
    if (!music) return;
    if (playing) { stopSound(); return; }
    stopSound();
    run = null;
    if (position >= music.performance.duration - 0.05) position = 0;
    playing = true;
    paintTransport();
    const mine = soundTurn;
    await attempt(async () => {
      for (let at = position, onward = false; ; onward = true) {
        const part = section(at), until = part?.end ?? music!.performance.duration;
        if (part && (at < part.start || at > part.end - 0.05)) at = part.start;
        if (part && singing && faster) player.warm(part.start * tempoNow() / nextTempo(), sungSpeed * nextTempo() / tempoNow());
        // With a loop this is over a moment before the end, so that the next time joins without a gap.
        if (!(await playOnce(at, until, part, { onward, early: part ? Math.min(1.2, (until - at) / 2) : 0 }))) return;
        if (!part || !loop) { position = 0; return; }
        if (faster && nextTempo() !== tempoNow()) setTempo(nextTempo());
        at = section()?.start ?? 0;
      }
    });
    if (mine === soundTurn) { playing = false; paintTransport(); }
  }

  /** Goes to the next or the last place where a part that is heard begins a note, in the order of singing. While it plays, it goes on from there. */
  function step(by: 1 | -1): void {
    const { performance, score, analysis } = music!, part = section(), heard = score.voices.filter((v) => !muted.has(v.id)).map((v) => v.id);
    const starts = [...new Set(score.notes.filter((n) => n.pitch && !n.tieStop && (!heard.length || heard.includes(n.voice))).map((n) => n.start))].sort((a, b) => a - b);
    const places = performance.spans.flatMap((s, i) => starts.filter((t) => t >= s.startTick && t < s.endTick).map((tick) => ({ tick, at: performance.timeIn(i, tick) }))).filter(({ at }) => !part || at > part.start - 0.01 && at < part.end - 0.01);
    // While it plays, a note has always just begun, so going back means the one before it.
    const to = by > 0 ? places.find(({ at }) => at > position + (chord ? 0.02 : -0.02)) : places.findLast(({ at }) => at < position - (playing ? 0.35 : 0.02));
    if (!to) return;
    const on = playing;
    stopSound();
    run = null;
    follow(to.at);
    if (on) { void togglePlay(); return; }
    const now = analysis.chords[chordAt(to.tick)];
    select(now);
    live.textContent = `Measure ${score.measures[measureOf(now.measureId)].number}, ${spokenChord(now)}.`;
    void sound(now, "chord");
  }

  /** Plays some measures as they sound in the song. */
  async function hearMeasures(from: number, to: number): Promise<void> {
    stopSound();
    run = null;
    const { spans } = music!.performance, first = spans.findIndex((s) => s.measure === from), last = spans.findIndex((s, i) => i >= first && s.measure === to);
    if (first < 0) return;
    const until = spans[last < 0 ? first : last].end;
    position = spans[first].start;
    playing = true;
    paintTransport();
    const mine = soundTurn;
    await attempt(async () => { await playOnce(position, until, { start: position, end: until }); });
    if (mine === soundTurn) { playing = false; paintTransport(); }
  }

  function playOnce(from: number, until: number, part: Section | null, joins: { onward?: boolean; early?: number } = {}): Promise<boolean> {
    // The end of the measures is already the first note after them. And the tempo can change while the last beat still sounds.
    const whole = music!.performance.duration, onTime = (seconds: number): void => follow((part ? Math.min(seconds, until - 0.01) : seconds) * music!.performance.duration / whole);
    if (!singing) return player.play(tune(), { from, until, onTime, ...joins });
    // The first consonant of a word comes before the beat, so each singer enters and ends a little earlier than the measure.
    const entry = (voice: string, at: number): number => tracks!.entry(voice, at * sungSpeed) / sungSpeed;
    const edges = part ? (voice: string): [number, number] => [from === part.start ? entry(voice, from) : from, until < music!.performance.duration - 0.01 ? entry(voice, until) : until + 0.6] : undefined;
    return player.playTracks({ from, until, speed: sungSpeed, edges, change: sungLevels(), onTime, ...joins }).catch((error: unknown) => {
      console.error(error);
      throw new ReaderProblem("The sung tracks could not be played at this tempo. At the tempo they were sung in, they still work.");
    });
  }

  /** The seconds of the repeated measures. Where the song sings them more than once, the time through that is playing now counts. */
  function section(at = position): Section | null {
    if (!loop) return null;
    const { spans } = music!.performance, starts = spans.flatMap((s, i) => (s.measure === loop!.from ? [i] : []));
    const first = starts.findLast((i) => spans[i].start <= at + 0.001) ?? starts[0];
    if (first === undefined) return null;
    const last = spans.findIndex((s, i) => i >= first && s.measure === loop!.to);
    return { start: spans[first].start, end: spans[last < 0 ? first : last].end };
  }

  /** The tempo that the song has by itself: as it was sung, or as it is printed. */
  const fullTempo = (): number => (singing ? Math.round(music!.performance.bpm / sungSpeed) : printedBpm);
  const tempoNow = (): number => (singing ? Math.round(music!.performance.bpm) : bpm);

  /** Sets the main speed in beats a minute, and stays at the same place in the song. */
  function setTempo(to: number): void {
    const part = position / music!.performance.duration;
    if (singing) sungSpeed = to === fullTempo() ? 1 : to / fullTempo(); else bpm = to;
    Object.assign(music!, timed(music!.score, music!.analysis));
    position = part * music!.performance.duration;
    paintTransport();
  }
  /** The tempo of the next time through a loop that gets faster. */
  const nextTempo = (): number => { const full = fullTempo(), now = tempoNow(); return now < full ? Math.min(full, now + Math.max(1, Math.round(full * faster))) : now; };

  /** Plays a named run of chords by itself, then says what it is. */
  async function playRun(p: Progression): Promise<void> {
    stopSound();
    run = p;
    const mine = soundTurn;
    const list = p.chordIds.map((id) => music!.analysis.chords.find((c) => c.id === id)!).filter(Boolean);
    const beat = Math.max(0.7, (60 / bpm) * 1.5);
    const tones = list.flatMap((c, i) => tonesOf(c).map((t) => ({ ...t, start: i * beat, length: i === list.length - 1 ? beat * 1.8 : beat * 0.96 })));
    chord = null;
    select(list[0]);
    await attempt(async () => {
      const done = await player.play(tones, { onTime: (s) => { const c = list[Math.min(list.length - 1, Math.floor(s / beat))]; if (c !== chord) select(c); } });
      if (done && mine === soundTurn) await say(speakable(p.explanation));
    });
  }

  // ---- Transport

  const slider = h("input", { type: "range", id: "position", min: 0, step: 0.01, "aria-label": "Position in the song", oninput: () => { if (playing) { const at = Number(slider.value); stopSound(); follow(at); } else follow(Number(slider.value)); } });
  const clock = h("span", { class: "clock" });
  const total = h("span", { class: "clock" });
  const playButton = h("button", { class: "play", onclick: () => void togglePlay() });
  const tempo = h("input", { type: "range", id: "tempo", min: 20, max: 240, step: 1, oninput: () => {
    if (playing) { stopSound(); goOn = true; }
    setTempo(Number(tempo.value));
  }, onchange: () => { if (goOn && !playing) void togglePlay(); goOn = false; } });
  /** The song was playing when a hand took hold of the tempo, so it goes on afterwards. */
  let goOn = false;
  const tempoValue = h("output", { for: "tempo" });
  const instrument = h("select", { id: "instrument", onchange: () => void attempt(() => choose(instrument.value)) });
  /** The sung tracks are offered only for a project that has them. */
  function paintSounds(): void {
    const sounds: [string, string][] = [...INSTRUMENTS.map(([id, name]): [string, string] => [id, name]), ...(tracks ? [["tracks", sungIn() ? `Sung tracks (${sungIn()})` : "Sung tracks"] as [string, string]] : [])];
    instrument.replaceChildren(...sounds.map(([id, name]) => h("option", { value: id }, name)));
    instrument.value = singing ? "tracks" : player.instrument;
  }
  paintSounds();

  /** Corrected notes keep their old sound in the tracks until the song is sung again. */
  async function tellIfOld(): Promise<void> {
    if (singing && sungIn()) { tell(`These tracks were sung in ${sungIn()}, and the music is in ${keyIn()}. Sing the song again to hear it sung in ${keyIn()}.`); return; }
    if (singing && tracks!.scoreSha256 !== (await sha256(music!.xml))) tell("These tracks were sung before the last corrections, so some notes may sound different from the page.");
  }

  async function choose(name: string): Promise<void> {
    const on = playing;
    stopSound();
    const sing = name === "tracks" && tracks !== null, mine = soundTurn;
    if (sing) {
      try { await player.loadTracks(tracks!.tracks); } catch (e) { console.error(e); paintSounds(); throw new ReaderProblem("The sung tracks could not be opened. The other sounds still work."); }
      if (mine !== soundTurn) { paintSounds(); return; }
    } else player.instrument = name as Instrument;
    if (sing !== singing) {
      const part = position / music!.performance.duration;
      singing = sing;
      try { Object.assign(music!, timed(music!.score, music!.analysis)); } catch (e) { singing = false; Object.assign(music!, timed(music!.score, music!.analysis)); paintSounds(); throw e; }
      // The tracks have a tempo of their own, so the same chord is at another time.
      position = chord ? timeOf(chord, part * music!.performance.duration) : part * music!.performance.duration;
      mix();
      await tellIfOld();
    }
    paintTransport();
    if (on) void togglePlay();
  }
  const loopButton = h("button", { id: "loop", title: "Repeat a few measures", onclick: () => {
    if (loop) loop = null;
    else { const at = placeAt(music!.performance, position).measure; loop = { from: at, to: Math.min(music!.score.measures.length - 1, at + 3) }; }
    loopChanged();
  } }, "Loop");
  const pick = (which: "from" | "to", label: string): HTMLSelectElement => h("select", { id: `loop-${which}`, "aria-label": label, onchange: (event: Event) => {
    const at = Number((event.target as HTMLSelectElement).value);
    loop = which === "from" ? { from: at, to: Math.max(at, loop!.to) } : { from: Math.min(at, loop!.from), to: at };
    loopChanged();
  } });
  const loopFrom = pick("from", "First measure to repeat"), loopTo = pick("to", "Last measure to repeat");
  const loopSpeed = h("select", { id: "loop-speed", "aria-label": "Speed of each time", onchange: () => { faster = Number(loopSpeed.value); } },
    ...[[0, "same tempo"], [0.05, "5% faster each time"], [0.1, "10% faster each time"]].map(([by, text]) => h("option", { value: by }, String(text))));
  const loopParts = h("div", { class: "loop-parts" }, h("i"), "Measures", loopFrom, "to", loopTo, loopSpeed);
  const looping = h("div", { class: "field loop", role: "group", "aria-label": "Repeat measures" }, loopButton, loopParts);
  /** The choices open upward from the button and lie over the music, so nothing else moves. */
  function placeLoop(): void {
    if (!loop || looping.parentElement!.hidden) return;
    // The place of the field and not of its button, which moves for a moment when the tab opens.
    const all = transport.getBoundingClientRect(), button = looping.getBoundingClientRect(), { offsetWidth: wide, offsetHeight: tall } = loopParts;
    const at = button.left - all.left, middle = at + button.width / 2, left = Math.max(8, Math.min(all.width - 8 - wide, middle - wide / 2)), top = -tall - 6;
    loopParts.style.left = `${left}px`;
    loopParts.style.top = `${top}px`;
    // The piece that joins the two, unless the button is pushed out of sight.
    (loopParts.firstElementChild as HTMLElement).style.cssText = middle > left && middle < left + wide ? `left:${at - left}px;width:${button.width}px;height:${button.top - all.top + 8}px` : "display:none";
  }
  /** While it plays, the new measures begin at once. */
  function loopChanged(): void {
    const on = playing;
    if (on) stopSound();
    const part = section();
    if (part && (position < part.start || position >= part.end)) follow(part.start);
    paintTransport();
    if (on) void togglePlay();
  }
  function paintLoop(): void {
    const { measures } = music!.score;
    if (loop && loop.to >= measures.length) loop = null;
    loopButton.setAttribute("aria-pressed", String(loop !== null));
    loopParts.hidden = !loop;
    rewind.setAttribute("aria-label", loop ? "Back to the start of the loop" : "Back to the start");
    for (const list of [loopFrom, loopTo]) list.replaceChildren(...measures.map((m, i) => h("option", { value: i }, String(m.number))));
    if (loop) [loopFrom.value, loopTo.value, loopSpeed.value] = [String(loop.from), String(loop.to), String(faster)];
    markLoop();
  }
  /** Shades the repeated measures in the music. */
  function markLoop(): void {
    sheet.querySelectorAll(".looped").forEach((el) => el.remove());
    if (!loop) return;
    for (const m of music!.score.measures.slice(loop.from, loop.to + 1)) {
      const drawn = sheet.querySelector<SVGGElement>(`g.measure[id="${m.id}"]`), staves = [...drawn?.querySelectorAll<SVGGElement>(":scope > g.staff") ?? []].map((g) => g.querySelector<SVGGElement>(":scope > path")!.getBBox());
      if (!drawn || !staves.length) continue;
      const shade = document.createElementNS("http://www.w3.org/2000/svg", "rect"), top = Math.min(...staves.map((b) => b.y)) - 250;
      for (const [k, v] of Object.entries({ class: "looped", x: staves[0].x, y: top, width: staves[0].width, height: Math.max(...staves.map((b) => b.y + b.height)) + 250 - top + 720 })) shade.setAttribute(k, String(v));
      drawn.prepend(shade);
    }
  }
  const parts = h("div", { class: "parts", role: "group", "aria-label": "Parts you hear" });
  const partsSeen = h("div", { class: "parts", role: "group", "aria-label": "Parts you see" });
  const seeLevels = h("button", { title: "Color the notes by how loud each one should be", onclick: () => { showLevels = !showLevels; keep("showLevels", showLevels); paintLevels(); void drawScore(); if (tab === "chord") drawPanel(); } }, "Balance");
  const playLevels = h("button", { title: "Play each note as loud as it should be", onclick: () => { const on = playing; stopSound(); hearLevels = !hearLevels; keep("hearLevels", hearLevels); paintLevels(); if (on) void togglePlay(); } }, "Balance");
  const seeBalance = h("div", { class: "parts" }, seeLevels), hearBalance = h("div", { class: "parts" }, playLevels,
    services.chordKinds && h("button", { id: "adjust-kinds", title: "Set how loud each note is in every type of chord", "aria-label": "Adjust the balance of chord types", onclick: () => openSettings("balance") }, "Adjust"));
  const seeMelody = h("button", { title: "Draw a line through the melody", onclick: () => { showMelody = !showMelody; keep("showMelody", showMelody); paintLevels(); void drawScore(); } }, "Melody");
  const melodyField = h("div", { class: "parts" }, seeMelody);
  const marksButton = h("button", { title: "Follow printed marks such as rit., a tempo and mf", onclick: () => {
    const on = playing, part = position / music!.performance.duration;
    stopSound();
    followMarks = !followMarks;
    keep("followMarks", followMarks);
    void singer?.corrected();
    Object.assign(music!, timed(music!.score, music!.analysis));
    position = chord ? timeOf(chord, part * music!.performance.duration) : part * music!.performance.duration;
    paintTransport();
    if (on) void togglePlay();
  } }, "Follow");
  const marksField = h("div", { class: "levels field", role: "group", "aria-label": "Printed tempo and loudness marks" }, h("span", {}, "Marks"), h("div", { class: "parts" }, marksButton));
  function paintLevels(): void {
    seeBalance.hidden = hearBalance.hidden = !music || !hasLevels(music.analysis.chords);
    melodyField.hidden = !music?.passages.length;
    seeMelody.setAttribute("aria-pressed", String(showMelody));
    marksField.hidden = !music || singing || !music.score.measures.some((m) => m.marks.some((x) => isKnown(x.text)));
    marksButton.setAttribute("aria-pressed", String(followMarks));
    seeLevels.setAttribute("aria-pressed", String(showLevels));
    playLevels.setAttribute("aria-pressed", String(hearLevels));
  }
  function resize(factor: number): void {
    if (near) near.zoom = Math.min(3, Math.max(0.5, (near.zoom ?? shownZoom) * factor)); else zoom = Math.min(2.2, Math.max(0.5, zoom * factor));
  }
  const zoomBy = (factor: number) => () => { resize(factor); void drawScore(); };
  /** Changes the size of the music with the wheel. Turns that come while it is being drawn are drawn together afterwards. */
  let wheeled: { x: number; y: number } | null = null, redrawing = false;
  async function zoomMusic(factor: number, under: { x: number; y: number }): Promise<void> {
    resize(factor);
    wheeled = under;
    if (redrawing) return;
    redrawing = true;
    try { while (wheeled) { const at = wheeled; wheeled = null; await drawScore(false, at); } } finally { redrawing = false; }
  }
  // Ctrl with the wheel, and pinching on a touchpad, which arrives in the same way, would enlarge the whole window.
  // It changes the size of the music or of the original page instead, whichever is under the mouse, and does nothing elsewhere.
  addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !(onMac && event.metaKey)) return;
    event.preventDefault();
    const over = event.target as Node, by = event.deltaY;
    if (!music || !by) return;
    // One notch of a wheel is about 100, and quick turns can arrive as one. Pinching comes in many small steps.
    const factor = Math.abs(by) < 50 ? Math.exp(-by / 100) : 1.15 ** Math.min(8, Math.max(-8, -by / 100));
    if (pageView.contains(over)) zoomPage(pageZoom * factor, event.clientX, event.clientY);
    else if (sheet.contains(over)) void zoomMusic(factor, { x: event.clientX, y: event.clientY });
  }, { passive: false, capture: true });
  const lower = h("button", { "aria-label": "Down a half step", title: "Down a half step", onclick: () => void attempt(() => transposeTo((goal ?? source?.transpose ?? 0) - 1)) }, "−");
  const higher = h("button", { "aria-label": "Up a half step", title: "Up a half step", onclick: () => void attempt(() => transposeTo((goal ?? source?.transpose ?? 0) + 1)) }, "+");
  const keyShown = h("output", { id: "transposed" }), keyBackButton = h("button", { id: "original-key", title: "Back to the original key", "aria-label": "Original key", onclick: () => void attempt(() => transposeTo(0)) }, icon("back"), h("span", {}, "Original key"));
  const transposing = h("div", { class: "field transpose", role: "group", "aria-label": "Transpose" }, h("span", {}, "Transpose"), h("div", { class: "parts" }, lower, keyShown, higher), keyBackButton);
  function paintKey(): void {
    if (!source) return;
    const by = goal ?? source.transpose ?? 0;
    keyShown.replaceChildren(h("b", {}, keyIn(by)), by ? h("small", {}, `${by > 0 ? "up" : "down"} ${Math.abs(by)}`) : "");
    keyShown.title = by ? `${howFar(by).replace(/^./, (x) => x.toUpperCase())} from the original key, ${keyIn(0)}` : "The song's original key";
    lower.disabled = by <= -FURTHEST;
    higher.disabled = by >= FURTHEST;
    keyBackButton.hidden = !by;
  }
  const rewind = h("button", { id: "rewind", onclick: () => {
    stopSound();
    const part = section();
    follow(part?.start ?? 0);
    if (!part) sheet.scrollTo({ top: 0 });
    paintTransport();
  } }, icon("start"));
  const before = h("button", { class: "step", id: "note-before", "aria-label": "Note before", title: "Note before (left arrow key)", onclick: () => step(-1) }, icon("before"));
  const next = h("button", { class: "step", id: "note-after", "aria-label": "Next note", title: "Next note (right arrow key)", onclick: () => step(1) }, icon("after"));
  const progress = h("div", { class: "where" }, clock, slider, total);
  const zoomField = h("div", { class: "zoom", role: "group", "aria-label": "Size of the music" }, h("span", {}, "Zoom"), h("button", { "aria-label": "Smaller music", onclick: zoomBy(1 / 1.15) }, "−"), h("button", { "aria-label": "Larger music", onclick: zoomBy(1.15) }, "+"));
  const tempoField = h("label", { class: "field", for: "tempo" }, "Tempo", tempo, tempoValue);
  // One row of buttons at a time, so that the bar keeps its height.
  const rows = {
    view: h("div", {}, melodyField, partsSeen, seeBalance, zoomField),
    hear: h("div", {}, parts, hearBalance, h("label", { class: "field", for: "instrument" }, "Sound", instrument)),
    control: h("div", {}, tempoField, marksField, looping, transposing),
  };
  type Row = keyof typeof rows;
  const ROWS: [Row, string, string][] = [["view", "View", "What you see in the music"], ["hear", "Hear", "What you hear"], ["control", "Control", "Tempo, loop and key"]];
  const barTabs = h("div", { class: "bar-tabs", role: "tablist", "aria-label": "Controls" }, ...ROWS.map(([id, name, about]) => h("button", { role: "tab", id: `bar-${id}`, title: about, "aria-controls": `bar-${id}-row`, onclick: () => openRow(id), onkeydown: ((event: KeyboardEvent) => {
    const at = ROWS.findIndex((r) => r[0] === id), to = { ArrowRight: at + 1, ArrowLeft: at + ROWS.length - 1, Home: 0, End: ROWS.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    openRow(ROWS[to % ROWS.length][0]);
    document.getElementById(`bar-${ROWS[to % ROWS.length][0]}`)!.focus();
  }) as EventListener }, barIcon(id), name)), h("i", {}));
  /** The only row of the simple view. It borrows the tempo, the loop and the zoom from the others. */
  const hearingField = h("div", { class: "parts one-of", role: "group", "aria-label": "Whom you hear" }), simpleRow = h("div", { class: "mixer", id: "bar-simple", role: "group", "aria-label": "Controls", hidden: true }, h("div", { class: "field" }, "Hear", hearingField));
  function layShelf(): void {
    barTabs.hidden = simple;
    simpleRow.hidden = !simple;
    if (simple) { simpleRow.append(tempoField, looping, zoomField); for (const row of Object.values(rows)) row.hidden = true; return; }
    rows.view.append(zoomField);
    rows.control.replaceChildren(tempoField, marksField, looping, transposing);
    openRow(ROWS[opened][0]);
  }
  const shelf = h("div", { class: "shelf" }, barTabs, ...Object.values(rows), simpleRow);
  let opened = -1;
  function openRow(row: Row): void {
    const at = ROWS.findIndex(([id]) => id === row);
    if (opened >= 0 && at !== opened) {  // Nothing moves when the app starts.
      shelf.classList.add("moving");
      shelf.style.setProperty("--from", at > opened ? "1" : "-1");
    }
    opened = at;
    shelf.style.setProperty("--at", String(at));
    for (const [id] of ROWS) {
      const button = barTabs.querySelector(`#bar-${id}`)!;
      button.setAttribute("aria-selected", String(id === row));
      button.setAttribute("tabindex", id === row ? "0" : "-1");
      rows[id].hidden = id !== row;
    }
    try { localStorage.setItem("barbershop.barRow", row); } catch { /* It lasts for this visit only. */ }
    if (music) placeLoop();
  }
  for (const [id] of ROWS) for (const [k, v] of Object.entries({ class: "mixer", role: "tabpanel", id: `bar-${id}-row`, "aria-labelledby": `bar-${id}` })) rows[id].setAttribute(k, v);
  let firstRow: string | null = null;
  try { firstRow = localStorage.getItem("barbershop.barRow"); } catch { /* The first one. */ }
  openRow(ROWS.find(([id]) => id === firstRow)?.[0] ?? "view");
  transport.append(shelf, h("div", { class: "bar-top" }, h("div", { class: "keys" }, rewind, before, playButton, next), progress));
  const sizes = new ResizeObserver(placeLoop);
  for (const el of [transport, transposing, marksField]) sizes.observe(el);
  for (const row of [rows.control, simpleRow]) row.addEventListener("scroll", placeLoop);
  const time = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  function paintTransport(): void {
    if (!music) return;
    playButton.replaceChildren(icon(playing ? "pause" : "play"));
    playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    slider.max = String(music.performance.duration);
    slider.value = String(position);
    clock.textContent = time(position);
    total.textContent = time(music.performance.duration);
    const speed = tempoNow(), full = fullTempo();
    tempo.value = String(speed);
    tempo.title = singing ? `The song was sung at ${full}` : "";
    tempoValue.textContent = `${speed}`;
    paintLoop();
    paintLevels();
    paintKey();
    placeLoop();
    const toggles = (off: Set<string>, does: (name: string) => string, done: () => void): HTMLElement[] => music!.score.voices.map((v) => h("button", {
      "aria-pressed": String(!off.has(v.id)), title: does(v.name),
      onclick: () => { if (off.has(v.id)) off.delete(v.id); else off.add(v.id); done(); },
      ondblclick: () => { off.clear(); for (const o of music!.score.voices) if (o.id !== v.id) off.add(o.id); done(); },
    }, v.name));
    parts.replaceChildren(...toggles(muted, (name) => `Turn ${name} on or off. Double-click to hear it alone.`, mix));
    partsSeen.replaceChildren(...toggles(unseen, (name) => `Show or hide ${name}. Double-click to see it alone.`, () => { paintSeen(); void drawScore(); }));
    paintSeen();
  }
  function mix(): void {
    for (const v of music!.score.voices) player.setLevel(v.id, muted.has(v.id) ? 0 : 1);
    [...parts.children].forEach((b, i) => b.setAttribute("aria-pressed", String(!muted.has(music!.score.voices[i].id))));
  }
  /** One part always stays in view. */
  function paintSeen(): void {
    const { voices } = music!.score;
    [...partsSeen.children].forEach((b, i) => {
      const on = !unseen.has(voices[i].id);
      b.setAttribute("aria-pressed", String(on));
      b.toggleAttribute("disabled", on && unseen.size === voices.length - 1);
    });
  }

  // ---- The simple view

  /** Shows less, for a singer who wants to learn one part, or everything again. Nothing in the song changes. */
  function setSimple(on: boolean): void {
    if (on === simple) return;
    if (on) {
      mapSong(false);
      if (tab === "check" || tab === "sing") tab = "chord";
      [itemKey, adding, wording, signing, wordKey, fromChord] = [null, null, null, null, null, false];
      me = firstPitch?.singer ?? me;
    }
    simple = on;
    switched = true;
    keep("full", !on);
    hearing = "all";
    muted.clear();
    unseen.clear();
    root.classList.toggle("simple", on);
    layShelf();
    paintMode();
    if (!on) for (const t of [firstPitch, notesTab, learning]) t?.simplify(null);
    if (!music) return;
    mix();
    if (on) followMe();
    paintTransport();
    drawPanel();
    void drawScore(true);
  }
  function paintMode(): void {
    const [name, about] = simple ? ["Show everything", "All tools: checking, song map, export and more"] : ["Simple view", "Learn one part, with fewer buttons"];
    modeButton.textContent = name;
    modeButton.title = about;
    modeButton.hidden = !simple && !switched;
    modeEntry.replaceChildren(h("strong", {}, name), h("span", {}, about));
    for (const box of viewChoice.querySelectorAll("input")) box.checked = (box.value === "simple") === simple;
  }
  /** Makes the tabs, the choice at the top and the sound follow the part that the singer chose. */
  function followMe(): void {
    const { voices } = music!.score;
    if (!voices.some((v) => v.id === me)) me = voices[0].id;
    iSing.replaceChildren(...voices.map((v) => h("option", { value: v.id, selected: v.id === me }, v.name)));
    for (const t of [firstPitch, notesTab, learning]) t?.simplify(me);
    hear(hearing);
  }
  function hear(whom: typeof hearing): void {
    hearing = whom;
    muted.clear();
    for (const v of music!.score.voices) if (whom === "me" ? v.id !== me : whom === "others" && v.id === me) muted.add(v.id);
    for (const v of music!.score.voices) player.setLevel(v.id, muted.has(v.id) ? 0 : 1);
    const ways: [typeof hearing, string, string][] = [["all", music!.score.voices.length === 4 ? "All four" : "All", "Hear every part"], ["me", "Only me", "Hear your part alone"], ["others", "All but me", "Hear the others, and sing your part yourself"]];
    if (!hearingField.childElementCount) hearingField.append(...ways.map(([id]) => h("button", { id: `hear-${id}`, onclick: () => hear(id) })));
    ways.forEach(([id, name, about], i) => {
      const button = hearingField.children[i] as HTMLButtonElement;
      [button.textContent, button.title] = [name, about];
      button.setAttribute("aria-pressed", String(id === whom));
    });
  }

  // ---- The panel

  function paint(): void {
    if (!project || !music) return;
    const texts = credits();
    const text = (role: string): string => texts.find((t) => t.role === role)?.text ?? "";
    const heading = text("title") || project.name;
    title.textContent = heading;
    document.title = `${heading} · Quartet Theory`;
    const key = music.analysis.keys[0];
    subtitle.textContent = [text("arranger"), key ? `${pretty(key.tonic)} ${key.mode}${key.matchesPrinted ? "" : " (not what the key signature says)"}` : "", shift ? `transposed ${howFar(shift.semitones)} from ${keyIn(0)}` : ""].filter(Boolean).join(", ");
    pagesButton.hidden = !pages;
    detailsButton.hidden = false;
    paintTransport();
    drawPanel();
    if (mapping) songMap.draw();
    void drawPages();
  }

  /** Older readers gave the credits of many PDFs with their lines mixed up. The PDF is in the song file, so they can be put right without reading it again. */
  async function mendCredits(): Promise<void> {
    const reading = source?.reading, sheets = pages;
    if (!reading || !sheets || !isMixedUp(reading) || !reading.text.some((t) => t.page)) return;
    try {
      const found = new Map<number, Piece[]>();
      for (const n of new Set(reading.text.map((t) => t.page ?? 0))) if (n > 0 && n <= sheets.count) found.set(n, linesOf(await sheets.pieces(n), await sheets.shape(n)));
      reading.text = [...sortOut(reading.text, found, spansOf(reading)), ...reading.text.filter((t) => !t.page)];
      if (project?.reading && project.reading !== reading) project.reading.text = reading.text;
    } catch (e) { console.error(e); }
  }

  /** The words around the music: from the reader, or from the score itself when it was not read from a page. */
  function credits(): PageText[] {
    const { edits } = project!;
    if (project!.reading) return nameSong(project!.reading.text, edits);
    const doc = new DOMParser().parseFromString(project!.xml, "text/xml");
    const all = (selector: string, role?: string): PageText[] => [...doc.querySelectorAll(selector)].map((t) => ({ role: role ?? t.getAttribute("type") ?? "other", text: t.textContent?.trim() ?? "", confidence: 1 })).filter((t) => t.text);
    return nameSong([...all("work > work-title, movement-title", "title").slice(0, 1), ...all("identification > creator"), ...all("identification > rights", "copyright")], edits);
  }

  const openTasks = (): Task[] => tasks(music!.items, music!.score);

  /** Outlines the place in the music that a question or a note is about, on every line of music that it touches. */
  function showPlace(ids: string[], measure: number, scroll: boolean): void {
    sheet.querySelectorAll(".asking").forEach((el) => el.remove());
    if (!music || measure < 0) return;
    if (scroll) reveal(ids);
    const inMeasure = music.score.notes.filter((n) => n.measure === measure).map((n) => n.id);
    const find = (list: string[]): SVGGElement[] => list.map((id) => sheet.querySelector<SVGGElement>(`[id="${id}"] .notehead`)).filter((x) => x !== null);
    const heads = find(ids).length ? find(ids) : find(inMeasure), systems = new Map<Element, SVGGElement[]>();
    for (const g of heads) { const layer = g.closest("g.system"); if (layer) systems.set(layer, [...(systems.get(layer) ?? []), g]); }
    let first: SVGRectElement | null = null;
    for (const [layer, mine] of systems) {
      const staves = new Set(mine.map((g) => g.closest<SVGGElement>("g.staff")).filter((x) => x !== null));
      if (!staves.size) continue;
      const spots = mine.map((g) => g.getBBox()), lines = [...staves].flatMap((x) => [...x.querySelectorAll<SVGGElement>(":scope > path")]).map((g) => g.getBBox());
      const left = Math.min(...spots.map((b) => b.x)) - 190, right = Math.max(...spots.map((b) => b.x + b.width)) + 190;
      const top = Math.min(...spots.map((b) => b.y), ...lines.map((b) => b.y)) - 330, bottom = Math.max(...spots.map((b) => b.y + b.height), ...lines.map((b) => b.y + b.height)) + 330;
      const frame = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      for (const [k, v] of Object.entries({ class: "asking", x: left, y: top, width: right - left, height: bottom - top, rx: 90 })) frame.setAttribute(k, String(v));
      layer.prepend(frame);
      first ??= frame;
    }
    if (!scroll || !first) return;
    const at = first.getBoundingClientRect(), view = sheet.getBoundingClientRect();
    if (at.top < view.top + 10 || at.bottom > view.bottom - 10) sheet.scrollBy({ top: at.top - view.top - 80, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  /** Follows the question that is open in the panel. */
  function followQuestion(scroll = true): void {
    if (tab === "notes") {
      const { score } = music!, from = spot ? measureOf(spot.from) : -1, to = spot ? measureOf(spot.to) : -1;
      const ids = !spot ? [] : spot.noteIds.length ? spot.noteIds : score.notes.filter((n) => n.voice === spot!.voice && n.measure >= from && n.measure <= to).map((n) => n.id);
      const place = `notes/${spot?.key}`;
      showPlace(ids, from, scroll && place !== shownPlace);
      shownPlace = place;
      return;
    }
    const task = tab === "check" && !adding ? openTasks().find((t) => t.key === itemKey) : undefined, item = tab === "check" && !adding ? currentItem() : null;
    const word = tab === "check" && !adding && !task && !item ? music!.misread.find((d) => d.key === wordKey) : undefined;
    const ids = word ? word.places.flatMap((p) => p.notes.map((n) => n.id)) : task ? task.items.flatMap((i) => i.noteIds) : item?.noteIds ?? [], measure = word ? word.places[0].notes[0].measure : tab === "check" && adding ? adding.measure : task?.items[0].measure ?? item?.measure ?? -1;
    const place = `${measure}/${ids.join()}`;
    showPlace(ids, measure, scroll && place !== shownPlace);
    shownPlace = place;
  }

  /** The tabs that there are now. The open one changes when it is no longer among them. */
  function tabStrip(): HTMLElement {
    const left = openTasks().length + music!.misread.length;
    /** The word under the picture, and the whole name. */
    const names: [typeof tab, string, string][] = [["chord", "Chord", "Chord: how it is built"], ...(simple ? [] : [["check", "Check", left ? `Check notes and words: ${left} to look at` : "Check notes and words"] as [typeof tab, string, string]])];
    if (firstPitch) names.push(["first", "First pitch", "First pitch: find your first note"]);
    if (singer?.shown && !simple) names.push(["sing", "Sing", "Sing with Synthesizer V"]);
    if (learning && singer?.available) names.push(["tracks", "Tracks", "Learning tracks"]);
    names.push(["notes", simple ? "My part" : "Notes", `${simple ? "My part" : "Notes"}: your range, landmarks and your own notes`]);
    if (!names.some(([id]) => id === tab)) tab = "chord";
    return h("div", { class: "tabs", role: "tablist" }, ...names.map(([id, words, whole]) =>
      h("button", { role: "tab", id: `tab-${id}`, title: whole, "aria-label": whole, "aria-selected": String(tab === id), "aria-controls": "panel-body", tabindex: tab === id ? 0 : -1,
        onclick: () => { tab = id; if (id === "check" && itemKey && !fromChord && chord) select(null); drawPanel(); }, onkeydown: ((e: KeyboardEvent) => { if (/Arrow(Left|Right)/.test(e.key)) { tab = names[(names.findIndex(([x]) => x === tab) + (e.key === "ArrowRight" ? 1 : names.length - 1)) % names.length][0]; drawPanel(); panel.querySelector<HTMLElement>("[aria-selected=true]")?.focus(); } }) as EventListener },
        h("span", { class: "tab-icon" }, icon(id), id === "check" && left > 0 && h("span", { class: "badge" }, left > 99 ? "99+" : `${left}`)), h("span", {}, words))));
  }

  function drawPanel(): void {
    if (!music) return;
    if (simple && (tab === "check" || tab === "sing")) { setSimple(false); return; } // a message or a button led to something that the simple view lacks
    if (mapping) { panel.dataset.tab = "map"; if (songMap.panel.parentElement !== panel) panel.replaceChildren(songMap.panel); return; }
    if (itemKey || adding) wordKey = null;
    const tabs = tabStrip();
    const scroll = panel.querySelector(".body")?.scrollTop ?? 0, same = panel.dataset.tab === tab;
    // Each question starts at the top, where the page and the note as it is now are shown. The list stays where it was left.
    const question = tab === "check" ? (adding ? "adding" : wordKey ? `word/${wordKey}` : itemKey ?? "") : null, asked = same && question !== shownQuestion;
    if (!same) listScroll = 0;
    else if (shownQuestion === "") listScroll = scroll;
    shownQuestion = question;
    const body = h("div", { class: "body", role: "tabpanel", id: "panel-body", "aria-labelledby": `tab-${tab}` });
    panel.dataset.tab = tab;
    body.append(...(tab === "chord" ? chordView() : tab === "sing" ? singer!.view() : tab === "first" ? firstPitch!.view() : tab === "tracks" ? learning!.view() : tab === "notes" ? notesTab.view() : checkView()));
    const doubts = simple ? openTasks().length + music.misread.length : 0;
    panel.replaceChildren(tabs, body, ...(doubts ? [h("p", { class: "to-check" }, `${doubts} ${doubts === 1 ? "place" : "places"} may be misread. `, h("button", { class: "link", onclick: () => { tab = "check"; setSimple(false); } }, "Look at them"))] : []));
    if (tab !== "notes" && (spot || sizeBefore)) { spot = null; notesTab.left(); void usualSize(); }
    if (asked) body.scrollTop = question === "" ? listScroll : 0;
    else if (same) body.scrollTop = scroll;
    else if (tab === "tracks") void learning!.look();
    comeNear();
    followQuestion();
  }

  /** Brings the music up to date after a person set a balance. */
  function rebalance(): void {
    if (music) {
      const byHand = readByHand(source!.extras[BALANCE]);
      for (const m of new Set([music, ownMusic!])) { levelsFor(m, byHand); m.balanced = balance(m.performance, m.score, m.analysis.chords); }
      if (showLevels) { clearTimeout(coloring); coloring = setTimeout(() => void drawScore(), 250); }
    }
    void singer?.corrected();
    // A change that nobody can hear would look like a fault.
    if (!hearLevels) { hearLevels = true; keep("hearLevels", true); paintLevels(); live.textContent = "Balance under Hear is on now, so that you hear the change."; }
  }
  const adjuster = new Adjuster({
    chords: () => music!.analysis.chords, kinds: services.chordKinds, nameOf: (voice) => nameOf(voice),
    byHand: () => readByHand(source!.extras[BALANCE]),
    keep(byHand) {
      stopSound();
      const { [BALANCE]: _, ...others } = source!.extras;
      keepExtras(byHand.length ? { ...others, [BALANCE]: writeByHand(byHand) } : others);
      unsaved = true;
      rebalance();
    },
    hear: (c) => void sound(c, "chord"),
    redraw: () => drawPanel(),
    toKinds: (quality) => openSettings("balance", quality),
    sungOtherwise: () => sungChange() !== null,
  });
  /** The window with all settings. `quality` is the kind of chord to begin with. */
  function openSettings(first?: string, quality = chord?.quality): void {
    const kinds = services.chordKinds;
    settingsWindow(root, [
      ...(singer?.available ? [{ id: "singing", name: "Singing and tracks", view: () => singer!.settings() }] : []),
      ...(kinds ? [{ id: "balance", name: "Balance", view: () => [kindsView({
        kinds, rules: () => rules, count: (id) => music?.analysis.chords.filter((c) => c.quality === id).length ?? 0,
        keep(next) { stopSound(); rules = next; writeRules(rules); rebalance(); if (tab === "chord") drawPanel(); },
        hear(notes) { stopSound(); void attempt(async () => { await player.play(notes.map(({ midi, level }) => ({ voice: "example", midi, level, start: 0, length: 2.2 }))); }); },
      }, quality)] }] : []),
    ], first);
  }
  let coloring: ReturnType<typeof setTimeout> | undefined;
  const toAdjuster = (): void => { if (adjuster.open) document.getElementById("adjust")?.scrollIntoView({ block: "nearest" }); };

  function chordView(): Node[] {
    const { analysis, score, marks } = music!;
    const circle = h("div", { class: "circle" });
    const list = run?.chordIds.map((id) => analysis.chords.find((c) => c.id === id)!).filter(Boolean) ?? null;
    circle.innerHTML = circleSvg(analysis, chord, list);
    const goTo = (event: Event): void => {
      const p = (event.target as Element).closest(".node.used")?.getAttribute("data-place");
      const next = p ? nextAt(analysis, chord, Number(p)) : undefined;
      if (!next) return;
      run = null;
      select(next);
      position = timeOf(next);
      paintTransport();
      void sound(next, "chord");
      panel.querySelector<SVGElement>(`[data-place="${p}"]`)?.focus();
    };
    circle.addEventListener("click", goTo);
    circle.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goTo(e); } });

    const how = h("div", { class: "modes", role: "group", "aria-label": "Hear this chord" }, ...MODES.map(([id, words]) => h("button", { "aria-pressed": String(mode === id), onclick: () => {
      mode = id;
      panel.querySelectorAll(".modes button").forEach((b, i) => b.setAttribute("aria-pressed", String(MODES[i][0] === mode)));
      if (chord) void sound(chord, mode);
    } }, words)));

    if (wording) return wordsView(wording);
    const out: Node[] = simple ? [how] : [circle, how];
    if (!chord) out.push(h("p", { class: "hint" }, "Click any note to hear its chord and see how it is built."));
    else {
      const c = chord;
      const rows = c.members.map((m) => h("tr", { "data-voice": m.voice, class: (simple ? m.voice === me : m.noteId === noteId) ? "picked" : undefined },
        h("th", { scope: "row" }, nameOf(m.voice)),
        h("td", { class: "pitch" }, pretty(m.spelled.slice(0, -1)), m.spelled !== m.printed ? h("small", {}, ` printed ${pretty(m.printed.slice(0, -1))}`) : ""),
        h("td", { class: "number" }, m.degree === "non-chord" ? "×" : pretty(m.degree)),
        h("td", {}, m.degree === "non-chord" ? "outside the chord" : degreeName(m.degree)),
        showLevels && !simple && m.level !== undefined && h("td", { class: "level" }, h("span", { class: "meter", "aria-hidden": "true" }, h("i", { style: `width:${15 + 85 * strength(m.level)}%;background:${shade(m.level)}` })), h("small", {}, levelName(m.level))),
        !simple && h("td", {}, h("button", { class: marks.doubtful.has(m.noteId) ? "small unsure" : "small", "aria-label": `Check the ${nameOf(m.voice)} note`, onclick: () => check(m.noteId) }, marks.doubtful.has(m.noteId) ? "Check" : "Fix"))));
      const silent = score.voices.filter((v) => !c.members.some((m) => m.voice === v.id)).map((v) => h("tr", { class: simple && v.id === me ? "picked" : undefined }, h("th", { scope: "row" }, v.name), h("td", { colspan: showLevels && !simple && hasLevels([c]) ? 4 : 3, class: "hint" }, "no note here"),
        !simple && h("td", {}, h("button", { class: "small", "aria-label": `Add a ${v.name} note`, onclick: () => startAdding(measureOf(c.measureId), v.id, quarters(c.offset)) }, "Add"))));
      const sure = Math.round(c.confidence * 100), shaky = c.members.some((m) => marks.doubtful.has(m.noteId));
      out.push(
        h("p", { class: "place" }, `Measure ${score.measures[measureOf(c.measureId)]?.number ?? ""}`, c.function && !simple ? h("span", {}, `Role in the key: ${c.function.replace(/(?<!su)b/g, "♭").replace(/#/g, "♯")}`) : "", h("button", { class: "small", onclick: unselect }, "Unselect")),
        h("table", { class: "members" }, h("caption", { class: "visually-hidden" }, "Who sings what"), h("tbody", {}, ...rows, ...silent)),
        h("p", { class: "explanation" }, pretty2(c.explanation)));
      if (simple) {
        if (c.root !== null && (shaky || sure < CHORD_DOUBT * 100)) out.push(h("p", { class: "doubt" }, shaky ? "A note here is doubtful, so this name may change." : `This name is a best guess, ${sure}% sure.`));
        return out;
      }
      const here = measureOf(c.measureId), singer = score.notes.find((n) => n.id === noteId)?.voice ?? score.voices.find((v) => v.id === "L")?.id ?? score.voices[0].id;
      out.push(h("div", { class: "row" }, h("button", { class: "small", onclick: () => { wording = { measure: here, voice: singer }; drawPanel(); } }, "Fix the words"),
        h("button", { class: "small", "aria-expanded": String(signing === here), onclick: () => { signing = signing === here ? null : here; drawPanel(); toSigns(); } }, "Repeats, tempo and loudness")));
      if (signing === here) out.push(...signsView(here));
      out.push(...melodyView(c));
      if (c.root !== null && (sure < CHORD_DOUBT * 100 || shaky || c.alternatives.length)) out.push(h("div", { class: sure < CHORD_DOUBT * 100 || shaky ? "doubt" : "other" },
        h("p", {}, shaky ? "A note here is doubtful, so this name may change." : sure < CHORD_DOUBT * 100 ? `This name is a best guess, ${sure}% sure.` : c.fromCorrection ? "You named this chord. The app would have said:" : "This name fits best here. It could also be heard as:"),
        c.alternatives.length > 0 && h("ul", {}, ...c.alternatives.map((a) => h("li", {}, h("strong", {}, pretty(a.name)), ` ${Math.round(a.confidence * 100)}%. ${a.reason}`)))));
    }
    if (simple) return out;
    if (chord && services.chordNames) out.push(...nameEditor(chord, services.chordNames));
    if (chord && hasLevels([chord])) {
      const c = chord, why = c.balanceFrom ? adjuster.whose(c) : showLevels && c.balance ? pretty2(c.balance) : "";
      if (why) out.push(h("p", { class: "explanation", id: "balance-why" }, h("strong", {}, "Balance: "), why));
      out.push(h("div", { class: "row" }, h("button", { class: "small", id: "adjust-balance", "aria-expanded": String(adjuster.open), onclick: () => { adjuster.open = !adjuster.open; drawPanel(); toAdjuster(); } }, "Adjust the balance")));
      if (adjuster.open) out.push(...adjuster.view(c));
    }
    const runs = analysis.progressions ?? [];
    if (runs.length) out.push(h("h2", {}, "Chord runs in this song"), h("ul", { class: "runs" }, ...runs.map((p) => {
      const first = analysis.chords.find((c) => c.id === p.chordIds[0]);
      const names = p.chordIds.map((id) => analysis.chords.find((c) => c.id === id)?.name ?? "").filter((n, i, all) => n && n !== all[i - 1]);
      return h("li", {}, h("button", { "aria-pressed": String(run === p), onclick: () => void playRun(p) }, icon("play"),
        h("span", {}, h("strong", {}, names.map(pretty).join("  ")), h("small", {}, `${pretty2(p.name)}, measure ${first ? score.measures[measureOf(first.measureId)]?.number : ""}`))), run === p && h("p", {}, pretty2(p.explanation)));
    })));
    return out;
  }

  function forgetWords(): void { [wordKey, said] = [null, null]; settledWords.clear(); skipped.clear(); drafts.clear(); }

  /** Records words, and keeps in mind what that did. Says whether anything changed. */
  async function commitWords(edits: Project["edits"], text: string): Promise<boolean> {
    const before = new Set(project!.edits.map((e) => e.id)), added = edits.filter((e) => !before.has(e.id)).map((e) => e.id);
    if (added.length) await change(edits);
    said = { text: added.length ? text : "Nothing was changed, because the words are the same as before.", undo: added };
    return added.length > 0;
  }
  const takeBackWords = (ids: string[], text: string): void => void attempt(async () => {
    const gone = new Set(ids), at = wording;
    await change(project!.edits.map((e) => (gone.has(e.id) ? { ...e, status: "undone" as const } : e)));
    [wording, said] = [at, { text, undo: [] }];
    drawPanel();
  });

  /** What just happened, and the way back. */
  const saidView = (): Node[] => (said ? [h("div", { class: "said", role: "status" }, h("p", {}, said.text), said.undo.length > 0 && h("button", { class: "small", type: "button", onclick: () => takeBackWords(said!.undo, "Undone. The words are as they were before.") }, "Undo this"))] : []);

  /** Words that were typed and left behind. `here` holds the notes whose words are open now. */
  function draftsView(here: Set<string>): Node[] {
    const { score } = music!, left = [...drafts].flatMap(([key, value]) => {
      const [id, verse] = key.split("/"), note = score.notes.find((n) => n.id === id);
      return note && !here.has(id) ? [{ key, note, value, verse: Number(verse) }] : [];
    });
    if (!left.length) return [];
    const places = [...new Set(left.map((d) => `measure ${score.measures[d.note.measure].number}, ${nameOf(d.note.voice).toLowerCase()}`))].join("; ");
    const drop = (): void => { for (const d of left) drafts.delete(d.key); };
    return [h("div", { class: "doubt", id: "drafts" }, h("p", {}, `You typed words that are not committed yet: ${places}.`), h("div", { class: "row" },
      h("button", { class: "small", type: "button", onclick: () => void attempt(async () => {
        const at = wording;
        await commitWords(left.reduce((all, d) => decide(score, all, d.note.id, { field: "lyric", value: d.value, verse: d.verse }), project!.edits), `Committed the words you typed in ${places}.`);
        drop();
        wording = at;
        drawPanel();
      }) }, "Commit them"),
      h("button", { class: "small", type: "button", onclick: () => { drop(); said = { text: `Threw away the words you typed in ${places}. Nothing was changed.`, undo: [] }; drawPanel(); } }, "Throw them away")))];
  }

  /** The buttons that choose whose words are open. */
  const whoseWords = (measure: number, voice: string): HTMLElement => h("div", { class: "row whose", role: "group", "aria-label": "Whose words" }, ...[...music!.score.voices, { id: EVERYBODY, name: "All together" }].map((v) => h("button", { class: "small", "aria-pressed": String(v.id === voice), onclick: () => { wording = { measure, voice: v.id }; drawPanel(); } }, v.name)));

  const versesIn = (measure: number, line: Note[]): number => Math.min(9, Math.max(1, ...line.map((n) => n.lyrics.length), playOrder(music!.score.measures.map((m) => m.signs)).filter((m) => m === measure).length));

  /** One line of words for all singers of a measure. */
  function wordsForAll(measure: number): Node[] {
    const { score } = music!, m = score.measures[measure], here = score.notes.filter((n) => n.measure === measure && n.pitch), verses = versesIn(measure, here), rows = togetherIn(score, measure, verses);
    const go = (by: number): void => { said = null; wording = { measure: measure + by, voice: EVERYBODY }; drawPanel(); };
    const beatOf = (start: number): string => `Beat ${Number(((start - m.start) / score.ticksPerQuarter + 1).toFixed(2))}`;
    const fields = rows.map((row) => row.words.map((word, i) => {
      const key = `${row.notes[0].id}/${i + 1}`, input = h("input", { type: "text", value: drafts.get(key) ?? word, autocomplete: "off", spellcheck: "false", oninput: () => { if (input.value.trim() === word) drafts.delete(key); else drafts.set(key, input.value.trim()); }, "aria-label": `Word on ${beatOf(row.start).toLowerCase()}${verses > 1 ? `, verse ${i + 1}` : ""}` });
      return input;
    }));
    const commit = (): void => void attempt(async () => {
      const at = wording, edits = singTogether(score, project!.edits, rows.map((row, k) => ({ ...row, words: fields[k].map((f) => f.value.trim()) })));
      if (!(await commitWords(edits, `Committed: all singers sing one line of words in measure ${m.number} now.`))) said!.text = `Nothing was changed in measure ${m.number}, because all singers sing these words already.`;
      for (const row of rows) row.words.forEach((_, i) => drafts.delete(`${row.notes[0].id}/${i + 1}`));
      wording = at;
      drawPanel();
    });
    const lines = rows.map((row, k) => h("tr", {}, h("th", { scope: "row" }, beatOf(row.start)), ...fields[k].map((field, i) => {
      const others = row.notes.map((n) => [nameOf(n.voice), n.lyrics[i]?.text ?? ""]).filter(([, word]) => word && word !== row.words[i]);
      return h("td", {}, field, ...others.map(([name, word]) => h("small", { class: "theirs" }, `${name} now: ${word}`)));
    })));
    const place = printed(measure, here.map((n) => n.id));
    return [h("p", { class: "place" }, `Words in measure ${m.number}`, h("button", { class: "small", onclick: () => { [wording, said] = [null, null]; drawPanel(); } }, "Close")), ...saidView(), ...draftsView(new Set(rows.map((row) => row.notes[0].id))), whoseWords(measure, EVERYBODY),
      h("p", { class: "hint" }, "One line of words for everybody. Words that a singer has of their own in this measure are taken out."), ...(place ? [place] : []),
      rows.length ? h("form", { onsubmit: ((e: Event) => { e.preventDefault(); commit(); }) as EventListener },
        h("table", { class: "members words" }, verses > 1 && h("thead", {}, h("tr", {}, h("td", {}), ...Array.from({ length: verses }, (_, i) => h("th", { scope: "col" }, `Verse ${i + 1}`)))), h("tbody", {}, ...lines)),
        h("p", { class: "hint" }, "One syllable for each beat where somebody begins a note. Leave it empty where the syllable before it is held."),
        h("div", { class: "row" }, h("button", { class: "strong" }, `Commit these words for all in measure ${m.number}`))) : h("p", { class: "hint" }, "Nobody has notes here."),
      h("div", { class: "row" }, h("button", { class: "small", disabled: measure === 0, onclick: () => go(-1) }, "Measure before"), h("button", { class: "small", disabled: measure === score.measures.length - 1, onclick: () => go(1) }, "Next measure"))];
  }

  /** All the words of one singer in a measure, to be corrected in one go. */
  function wordsView({ measure, voice, own }: NonNullable<typeof wording>): Node[] {
    if (voice === EVERYBODY) return wordsForAll(measure);
    const { score } = music!, line = score.notes.filter((n) => n.measure === measure && n.voice === voice && n.pitch);
    const verses = versesIn(measure, line);
    const go = (by: number): void => { if (score.measures[measure + by]) { wording = { measure: measure + by, voice }; drawPanel(); } };
    const number = score.measures[measure].number, after = score.measures[measure + 1]?.number, who = nameOf(voice).toLowerCase();
    const fields: { id: string; verse: number; was: string; input: HTMLInputElement }[] = [];
    const others = score.voices.filter((v) => v.id !== voice).map((v) => ({ name: v.name, notes: score.notes.filter((n) => n.measure === measure && n.voice === v.id && n.pitch) })).filter((o) => o.notes.some((n) => n.lyrics.some((l) => l?.text)));
    const theirs = (o: typeof others[number], start: number, verse: number): string => o.notes.find((n) => n.start === start)?.lyrics[verse]?.text ?? "";
    const copy = (o: typeof others[number]): void => {
      for (const f of fields) { const start = line.find((n) => n.id === f.id)!.start; f.input.value = theirs(o, start, f.verse - 1); f.input.dispatchEvent(new Event("input")); }
      live.textContent = `The words of the ${o.name.toLowerCase()} are filled in. Commit them to keep them.`;
      fields[0]?.input.focus();
    };
    const rows = line.map((n) => h("tr", {}, h("th", { scope: "row" }, pretty(pitchName(n.pitch!)), h("small", {}, ` ${lengthName(lengthOf(score, n))}`)), ...Array.from({ length: verses }, (_, i) => {
      const was = n.lyrics[i]?.text ?? "", input = h("input", { id: `words-${n.id}-${i + 1}`, type: "text", value: drafts.get(`${n.id}/${i + 1}`) ?? was, autocomplete: "off", spellcheck: "false", oninput: () => { const key = `${n.id}/${i + 1}`; if (input.value.trim() === was) drafts.delete(key); else drafts.set(key, input.value.trim()); }, "aria-label": `Word on ${spokenPitch(pitchName(n.pitch!))}${verses > 1 ? `, verse ${i + 1}` : ""}` });
      fields.push({ id: n.id, verse: i + 1, was, input });
      const heard = was || n.tieStop ? [] : others.map((o) => [o.name, theirs(o, n.start, i)]).filter(([, word]) => word);
      return h("td", {}, input, ...heard.map(([name, word]) => h("small", { class: "theirs" }, `${name}: ${word}`)));
    })));
    const save = (then: () => void): void => void attempt(async () => {
      const changed = fields.filter((f) => f.input.value.trim() !== f.was), at = { measure, voice };
      const edits = changed.reduce((all, f) => decide(score, all, f.id, { field: "lyric", value: f.input.value.trim(), verse: f.verse }), project!.edits);
      if (!(await commitWords(edits, `Committed: ${changed.length} ${changed.length === 1 ? "word or syllable" : "words or syllables"} changed for the ${who} in measure ${number}.`))) said!.text = `Nothing was changed for the ${who} in measure ${number}, because the words are the same as before.`;
      else if (sharedWords(music!.score, measure, voice)) said!.text = `Committed: the ${who} has no words of their own in measure ${number} now. Where the words are the same for several singers, they are shown once.`;
      for (const f of fields) drafts.delete(`${f.id}/${f.verse}`);
      wording = at;
      then();
    });
    const place = printed(measure, line.map((n) => n.id)), shared = sharedWords(score, measure, voice);
    return [h("p", { class: "place" }, `Words in measure ${score.measures[measure].number}`, h("button", { class: "small", onclick: () => { [wording, said] = [null, null]; drawPanel(); } }, "Close")), ...saidView(), ...draftsView(new Set(line.map((n) => n.id))),
      whoseWords(measure, voice),
      h("p", { class: "hint" }, "Words that are printed once count for every singer who has none of their own. You don't have to copy them."),
      ...(place ? [place] : []),
      shared && !own ? h("div", { class: "shared" }, h("p", {}, `The ${nameOf(voice).toLowerCase()} sings the words of the ${nameOf(shared.voice).toLowerCase()} here: “${shared.words}”. There is nothing to do.`),
        h("button", { class: "small", type: "button", onclick: () => { wording = { ...wording!, own: true }; drawPanel(); } }, `Give the ${nameOf(voice).toLowerCase()} words of their own`)) :
      line.length ? h("form", { onsubmit: ((e: Event) => { e.preventDefault(); save(() => drawPanel()); }) as EventListener },
        h("table", { class: "members words" }, verses > 1 && h("thead", {}, h("tr", {}, h("td", {}), ...Array.from({ length: verses }, (_, i) => h("th", { scope: "col" }, `Verse ${i + 1}`)))), h("tbody", {}, ...rows)),
        h("p", { class: "hint" }, "One syllable for each note. An empty note goes on with the syllable before it, or takes the word that is printed for the others. Type _ to hold the syllable before it in any case."),
        others.length > 0 && h("div", { class: "row" }, h("span", {}, "Same words as"), ...others.map((o) => h("button", { class: "small", type: "button", onclick: () => copy(o) }, o.name))),
        h("div", { class: "row" }, h("button", { class: "strong" }, `Commit measure ${number} and stay here`), after !== undefined && h("button", { class: "plain", type: "button", onclick: () => save(() => go(1)) }, `Commit measure ${number} and open ${after}`))) : h("p", { class: "hint" }, "This singer has no notes here."),
      h("div", { class: "row" }, h("button", { class: "small", disabled: measure === 0, onclick: () => { said = null; go(-1); } }, "Measure before"), h("button", { class: "small", disabled: measure === score.measures.length - 1, onclick: () => { said = null; go(1); } }, "Next measure"))];
  }

  /** Brings the signs into view, just under the circle that stays at the top. Moves only the panel and not the page. */
  function toSigns(): void {
    const body = panel.querySelector(".body")!, signs = body.querySelector(".signs"), circle = body.querySelector(".circle");
    if (signs) body.scrollTop += signs.getBoundingClientRect().top - Math.max(body.getBoundingClientRect().top, circle && getComputedStyle(circle).position === "sticky" ? body.getBoundingClientRect().top + circle.getBoundingClientRect().height - 14 : 0) - 8;
  }

  /** The signs for the order of singing in a measure, and its marks for tempo and loudness. */
  function signsView(measure: number): Node[] {
    const { score } = music!, m = score.measures[measure], has = (sign: string): boolean => m.signs.includes(sign);
    const box = (sign: string, words: string): HTMLInputElement & { words: string; sign: string } => Object.assign(h("input", { type: "checkbox", id: `sign-${sign}`, checked: has(sign), onchange: () => show() }), { sign, words });
    const first = [box("repeat-start", "A repeat begins here ( 𝄆 )"), box("segno", "The sign stands here ( 𝄋 )"), box("coda", "The coda begins here ( 𝄌 )")];
    const last = [box("to-coda", "From here to the coda"), box("fine", "Fine: the song ends here"), box("da-capo", "D.C.: back to the beginning"), box("dal-segno", "D.S.: back to the sign")];
    const end = m.signs.find((s) => s.startsWith("repeat-end")), times = h("select", { id: "sign-times", onchange: () => show() }, h("option", { value: "" }, "No"), ...[2, 3, 4, 5].map((n) => h("option", { value: n, selected: end !== undefined && Number(end.split("-")[2] ?? 2) === n }, `Yes, sung ${n} times`)));
    const ending = h("input", { type: "text", id: "sign-ending", inputmode: "numeric", placeholder: "none", value: m.signs.find((s) => s.startsWith("ending"))?.split("-").slice(1).join(", ") ?? "", oninput: () => show() });
    const chosen = (): string[] => {
      const numbers = ending.value.match(/[1-9]/g);
      return [...[...first, ...last].filter((b) => b.checked).map((b) => b.sign), ...(numbers ? [`ending-${numbers.join("-")}`] : []), ...(times.value ? [times.value === "2" ? "repeat-end" : `repeat-end-${times.value}`] : [])];
    };
    const result = h("p", { class: "sum", role: "status" });
    const show = (): void => { result.textContent = `The song is then sung in this order: measures ${orderInWords(score, score.measures.map((x, i) => (i === measure ? chosen() : x.signs)))}.`; };
    const list = (title: string, all: typeof first): HTMLElement => h("fieldset", {}, h("legend", {}, title), ...all.map((b) => h("label", { for: b.id }, b, ` ${b.words}`)));
    show();
    const marks = m.marks.filter((x) => isKnown(x.text)), beats = Math.max(1, Math.round(m.length / score.ticksPerQuarter));
    const beat = h("select", { id: "mark-beat" }, ...Array.from({ length: beats }, (_, i) => h("option", { value: i }, `beat ${i + 1}`))), kind = h("input", { id: "mark-text", type: "text", list: "mark-list", placeholder: "rit., a tempo, mf, = 92", autocomplete: "off" });
    const record = (edits: Project["edits"]): void => void attempt(async () => { await change(edits); signing = measure; drawPanel(); });
    return [h("section", { class: "signs" },
      h("h3", {}, `Order of singing, measure ${m.number}`), list("At its start", first), list("At its end", last),
      h("label", { class: "field", for: "sign-times" }, "Repeat ends here", times), h("label", { class: "field", for: "sign-ending" }, "Ending number", ending), result,
      h("button", { class: "strong", onclick: () => record(decideSigns(score, project!.edits, measure, chosen())) }, "Commit this order"),
      h("h3", {}, "Tempo and loudness"),
      marks.length ? h("ul", { class: "marks" }, ...marks.map((x) => h("li", {}, h("strong", {}, x.text), ` on beat ${Number((x.at + 1).toFixed(2))} `, h("button", { class: "small", "aria-label": `Remove ${x.text}`, onclick: () => record(decideMark(score, project!.edits, measure, x.at, x.text, "")) }, "Remove")))) : h("p", { class: "hint" }, "No marks in this measure."),
      h("button", { class: "small", id: "tempo-from-here", onclick: () => void attempt(() => correctDetails({ measure, at: chord && measureOf(chord.measureId) === measure ? quarters(chord.offset) : 0 })) }, "Change the tempo from here on"),
      h("datalist", { id: "mark-list" }, ...["rit.", "molto rit.", "accel.", "a tempo", "freely", "slower", "faster", "Slowly", "Moderately", "Brightly", "Swing", "Swing 60%", "straight", "pp", "p", "mp", "mf", "f", "ff", "sfz", "cresc.", "dim.", "crescendo hairpin", "diminuendo hairpin", "hairpin ends"].map((x) => h("option", { value: x }))),
      h("form", { class: "row", onsubmit: ((e: Event) => {
        e.preventDefault();
        const words = kind.value.trim();
        if (!isKnown(words)) { tell(words ? `The app does not know what "${words}" does. Try one from the list, or a speed such as = 92.` : "Type a mark, such as rit. or mf.", true); return; }
        // A speed in the middle of a song that names none before it must not change the beginning.
        const kept = namedSpeed(words, m.cut) === undefined ? project!.edits : keepStart(score, project!.edits, measure, bpm);
        record(decideMark(score, kept, measure, Number(beat.value), "", words));
      }) as EventListener }, h("label", { class: "field", for: "mark-text" }, "Add", kind), h("label", { class: "visually-hidden", for: "mark-beat" }, "On beat"), beat, h("button", { class: "plain" }, "Add this mark")))];
  }

  /** The moments around this one that share its name, since the name is printed once for all of them. */
  function heldAs(c: Chord): { first: Chord; duration: string; edit: Edit | undefined } {
    return { ...chordSpan(music!.score, music!.analysis, music!.analysis.chords.indexOf(c)), edit: project!.edits.find((e) => e.id === c.fromCorrection) };
  }

  /** Who has the melody at a chord, why the app thinks so, and a way to give it to somebody else. */
  function melodyView(c: Chord): Node[] {
    const { score, analysis, passages, chordTicks } = music!, from = chordTicks[analysis.chords.indexOf(c)], here = passageAt(passages, from);
    if (!here) return [];
    const { turn } = here, by = turn.fromCorrection ? project!.edits.find((e) => e.id === turn.fromCorrection) : undefined, numberAt = (tick: number): string => score.measures.findLast((m) => m.start <= tick)?.number ?? "";
    const why = { usual: "The lead usually has it, and nothing here says otherwise.", printed: "A dotted line on the page says so.", heard: "The app takes this from the notes and the words.", person: "You said so." }[turn.source];
    const m = score.measures[measureOf(c.measureId)], last = score.measures.at(-1)!, whole = here.turn.source === "heard" || here.turn.source === "printed";
    const reach = h("select", { id: "melody-reach" },
      whole && h("option", { value: "passage" }, `Measures ${numberAt(here.from)} to ${numberAt(here.to - 1)}`),
      h("option", { value: "words" }, "From here to the end of the words"), h("option", { value: "measure" }, `Measure ${m.number} only`), h("option", { value: "song" }, "From here to the end of the song"));
    const give = (voice: string): void => {
      const [start, end] = reach.value === "passage" ? [here.from, here.to] : reach.value === "measure" ? [m.start, m.start + m.length] : [from, reach.value === "song" ? last.start + last.length : endOfWords(score, voice, from)];
      void attempt(() => change(decideMelody(score, project!.edits, start, end, voice, here.voice)));
    };
    return [h("p", { class: "explanation" }, h("strong", {}, "Melody: "), `${nameOf(here.voice).toLowerCase()}. ${why}`),
      h("details", { class: "naming giving" }, h("summary", {}, "Give the melody to another part"),
        by && h("button", { class: "plain", onclick: () => void attempt(() => change(project!.edits.map((e) => (e === by ? { ...e, status: "undone" as const } : e)))) }, "Go back to what the app found"),
        h("label", { class: "field", for: "melody-reach" }, "Where", reach),
        h("div", { class: "row" }, ...score.voices.filter((v) => v.id !== here.voice).map((v) => h("button", { class: "plain", onclick: () => give(v.id) }, v.name))))];
  }

  function nameEditor(c: Chord, names: ChordNames): Node[] {
    const { first, duration, edit } = heldAs(c);
    const use = (name: string): void => {
      if (name === c.name) return;
      const edits = project!.edits;
      void attempt(() => change([...edits, { id: nextId(edits), op: "set", field: "chord-name", at: { measureId: first.measureId, offset: first.offset }, duration, before: c.name, after: name, by: { kind: "person" } }]));
    };
    const start = ROOTS.includes(c.root ?? "") ? c.root! : "C", ending = c.root ? c.name.slice(c.root.length) : "";
    const rootPick = h("select", { id: "chord-root", "aria-label": "Root" }, ...ROOTS.map((r) => h("option", { value: r, selected: r === start }, pretty(r))));
    const typePick = h("select", { id: "chord-type", "aria-label": "Kind of chord" }, ...names.types.map((t) => h("option", { value: t.suffix, selected: t.suffix === ending }, t.suffix ? `${pretty(`C${t.suffix}`).slice(1)} (${t.spoken})` : t.spoken)));
    const others = c.alternatives.filter((a) => names.known(a.name));
    return [h("details", { class: "naming" }, h("summary", {}, edit ? "You named this chord" : "Change this name"),
      edit && h("button", { class: "plain", onclick: () => void attempt(() => change(project!.edits.map((e) => (e === edit ? { ...e, status: "undone" as const } : e)))) }, "Go back to the name the app found"),
      others.length > 0 && h("div", { class: "row" }, ...others.map((a) => h("button", { class: "plain", onclick: () => use(a.name) }, pretty(a.name)))),
      h("div", { class: "row field" }, rootPick, typePick, h("button", { class: "strong", onclick: () => use(rootPick.value + typePick.value) }, "Use this name")))];
  }

  /** Flat and sharp signs inside a sentence. */
  const pretty2 = (sentence: string): string => sentence.replace(/\b[A-G](?:#|b)[\w#]*(?![\w#])/g, pretty);

  // ---- Checking notes

  function check(id: string, myself = false): void {
    stopSound();
    const known = music!.items.find((i) => i.noteIds.includes(id) && !(myself && i.proposals));
    if (!myself) fromChord = tab === "chord";
    itemKey = known?.key ?? id;
    adding = null;
    mapSong(false);
    tab = "check";
    noteId = id;
    drawPanel();
  }

  /** Lines that don't fill their measure, or have too much in it, and that nobody has looked at yet. */
  const wrongLengths = (): Item[] => music!.items.filter((i) => i.kind === "length" && !i.settled && i.measure !== null);

  /** Claude compares with the page, so there has to be one. It is told which notes do not add up. */
  const claudeCanCheck = (measure: number): boolean => Boolean(services.checkPages && pages && project!.reading) && !music!.score.measures[measure].pickup;
  const askClaude = (measure: number): void => void attempt(() => checkWithAi(music!.score.measures[measure].number));

  /** Opens the question about the lengths in a measure or, without one, the first note there. */
  function checkMeasure(measure: number): void {
    const { score } = music!, wrong = wrongLengths().find((i) => i.measure === measure), first = score.notes.find((n) => n.measure === measure && n.pitch);
    if (!first) return;
    fromChord = false;
    check(first.id, true);
    if (wrong) { itemKey = wrong.key; drawPanel(); }
  }

  function currentItem(): Item | null {
    const known = music!.items.find((i) => i.key === itemKey);
    if (known) return known;
    const n = itemKey ? music!.score.notes.find((x) => x.id === itemKey) : undefined;
    return n ? { key: n.id, kind: "note", measure: n.measure, noteIds: [n.id], reasons: [], candidates: n.pitch ? [{ field: "pitch", value: pitchName(n.pitch), from: "now" }] : [], settled: decisions(project!.edits, n.id).length > 0 } : null;
  }

  const where = (i: Item): string => {
    const m = i.measure === null ? "" : `Measure ${music!.score.measures[i.measure].number}`;
    const voices = [...new Set(i.noteIds.map((id) => nameOf(music!.score.notes.find((n) => n.id === id)?.voice ?? "")))];
    return [m, voices.join(", ").toLowerCase()].filter(Boolean).join(", ") || "Whole song";
  };

  const measureWith = (edits: Edit[]): number => { const id = edits.find((e) => e.at)?.at?.measureId; return id ? measureOf(id) : music!.score.notes.find((n) => edits.some((e) => e.noteId === n.id))?.measure ?? -1; };
  const whereIs = (edits: Edit[]): string => {
    const m = measureWith(edits);
    return m < 0 ? "" : `Measure ${music!.score.measures[m].number}`;
  };

  /** The printed measure, for comparison, with rings around these notes. */
  function printed(measure: number | null, noteIds: string[]): Node | null {
    const mine = checkTurn, reading = project!.reading;
    const spots = noteIds.map((id) => reading?.notes[id]).filter((n) => n?.box && n.page);
    const inMeasure = measure === null ? [] : music!.score.notes.filter((n) => n.measure === measure).map((n) => reading?.notes[n.id]);
    const page = spots[0]?.page ?? inMeasure.find((n) => n?.page)?.page;
    if (!pages || !page) return null;
    const holder = h("figure", { class: "printed" }, h("figcaption", {}, shift ? `On the page, in the original key, ${keyIn(0)}` : "On the page"));
    const boxes = inMeasure.filter((n) => n?.page === page && n.box).map((n) => n!.box as Box);
    if (boxes.length) void pages.crop(page, around(boxes), spots.map((n) => n!.box as Box)).then((canvas) => {
      if (mine !== checkTurn) return;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", spots.length ? "The printed measure, with a ring around the note in question" : "The printed measure");
      holder.append(canvas);
    }, console.error);
    return holder;
  }

  // ---- Adding a missed note

  /** How many ticks a singer can fill in a measure. */
  const roomIn = (measure: number): number => { const m = music!.score.measures[measure]; return m.pickup ? m.length : Math.max(m.length, m.expected); };

  /** Where a new note could start for this singer, in quarter notes: every half beat that is not inside another note. */
  function openings(measure: number, voice: string, also: number): number[] {
    const { score } = music!, unit = score.ticksPerQuarter, line = lineIn(score, measure, voice), from = score.measures[measure].start;
    const all = [also, ...Array.from({ length: Math.ceil((roomIn(measure) / unit) * 2) }, (_, i) => i / 2)];
    return [...new Set(all)].sort((a, b) => a - b).filter((q) => !line.some((n) => n.start - from < q * unit - 0.01 && n.start - from + n.length > q * unit + 0.01));
  }

  function startAdding(measure: number, voice?: string, at?: number): void {
    stopSound();
    const { score } = music!, unit = score.ticksPerQuarter, from = score.measures[measure].start, room = roomIn(measure);
    // Without a singer, take the one with the most empty room.
    const filled = (v: string): number => lineIn(score, measure, v).reduce((sum, n) => sum + n.length, 0);
    voice ??= [...score.voices].sort((a, b) => filled(a.id) - filled(b.id))[0].id;
    const line = lineIn(score, measure, voice), free = openings(measure, voice, at ?? 0);
    const gapAt = (q: number): number => (Math.min(room, ...line.map((n) => n.start - from).filter((s) => s >= q * unit - 0.01)) / unit) - q;
    const start = at !== undefined && free.includes(at) ? at : free.find((q) => gapAt(q) > 0) ?? free.at(-1) ?? 0;
    const length = COMMON_LENGTHS.find((l) => quarters(l) <= gapAt(start) + 1e-6) ?? "1";
    const theirs = score.notes.filter((n) => n.voice === voice && n.pitch), here = from + start * unit;
    const near = theirs.findLast((n) => n.start <= here) ?? theirs[0];
    adding = { measure, voice, at: inQuarters(score, Math.round(start * unit)), length, pitch: near?.pitch ?? parsePitch("C4"), word: "" };
    mapSong(false);
    tab = "check";
    drawPanel();
  }

  function addView(n: Missing): Node[] {
    const { score } = music!, mine = ++checkTurn;
    const redo = (next: Partial<Missing>): void => { adding = { ...n, ...next }; drawPanel(); };
    const { edits, noteId: added } = addNote(score, project!.edits, n);
    const result = applyEdits(project!.xml, edits, project!.voices);
    const after = readScore(result.xml, project!.voices), unit = after.ticksPerQuarter;
    const over = Math.max(0, ...lineIn(after, n.measure, n.voice).map((x) => x.start + x.length - after.measures[n.measure].start)) / unit - roomIn(n.measure) / score.ticksPerQuarter;
    const problem = result.skipped.find((s) => s.edit.noteId === added)?.why ?? (over > 1e-6 ? `The measure would be ${Number(over.toFixed(2))} ${over > 1 ? "beats" : "beat"} too long. Choose a shorter note, or shorten the ones beside it first.` : "");
    const picture = h("div", { class: "snippet" });
    if (!problem) void snippet(edits, n.measure, [added]).then((svg) => { if (mine === checkTurn) picture.replaceChildren(svg); }, console.error);
    const pick = (id: string, words: string, value: string, options: [string, string][], use: (v: string) => void): HTMLElement => {
      const el = h("select", { id, onchange: () => { use(el.value); panel.querySelector<HTMLElement>(`#${id}`)?.focus(); } }, ...options.map(([v, name]) => h("option", { value: v, selected: v === value }, name)));
      return h("label", { class: "field", for: id }, words, el);
    };
    const beat = (q: number): string => `Beat ${Math.floor(q) + 1}${q % 1 === 0 ? "" : q % 1 === 0.5 ? " and a half" : ` plus ${Number((q % 1).toFixed(2))}`}`;
    const starts = openings(n.measure, n.voice, quarters(n.at));
    const step = (words: string, next: () => Missing["pitch"], label?: string): HTMLElement => h("button", { class: "plain", "aria-label": label, onclick: () => { const p = next(); if (Math.abs(p.alter) <= 2) redo({ pitch: p }); } }, words);
    const fifths = score.measures[n.measure].fifths;
    const word = h("input", { id: "new-word", type: "text", value: n.word, autocomplete: "off", oninput: () => { n.word = word.value.trim(); } });
    return [
      h("button", { class: "small", onclick: () => { adding = null; stopSound(); drawPanel(); } }, "Back"),
      ...inOriginal(), h("h2", {}, `Add a note to measure ${score.measures[n.measure].number}`),
      ...[printed(n.measure, [])].filter((x) => x !== null),
      h("article", { class: "card" }, h("h3", {}, `${pretty(pitchName(n.pitch))}, ${lengthName(n.length)}`), problem ? h("p", { class: "sum", role: "status" }, problem) : picture,
        h("div", { class: "row" }, h("button", { class: "plain", disabled: problem !== "", onclick: () => void hearMeasure(edits, n.measure) }, icon("play"), "Hear it"),
          h("button", { class: "strong", disabled: problem !== "", onclick: () => void attempt(async () => { await change(addNote(score, project!.edits, n).edits); itemKey = null; drawPanel(); }) }, "Add this note"))),
      h("div", { class: "other-note" },
        h("div", { class: "row" }, step("Higher", () => stepBy(n.pitch, 1, fifths)), step("Lower", () => stepBy(n.pitch, -1, fifths)), step("♯", () => ({ ...n.pitch, alter: n.pitch.alter + 1 }), "Raise by a half step"), step("♭", () => ({ ...n.pitch, alter: n.pitch.alter - 1 }), "Lower by a half step")),
        pick("new-voice", "Singer", n.voice, score.voices.map((v) => [v.id, v.name]), (v) => { const word_ = n.word; startAdding(n.measure, v, quarters(n.at)); adding!.word = word_; drawPanel(); }),
        pick("new-start", "Starts on", n.at, starts.map((q) => [inQuarters(score, Math.round(q * score.ticksPerQuarter)), beat(q)]), (v) => redo({ at: v })),
        pick("new-length", "Length", n.length, COMMON_LENGTHS.map((l) => [l, lengthName(l)]), (v) => redo({ length: v })),
        h("label", { class: "field", for: "new-word" }, "Word", word)),
    ];
  }

  /** Edits in words, with the singer named once. */
  function inWords(edits: Edit[]): string {
    const all = [...new Set(edits.map((e) => describe(e, music!.score, nameOf)))], who = all[0]?.split(": ")[0];
    if (all.length === 1 && edits.length > 1) return `${all[0]} (${edits.length} notes)`;
    return all.length > 1 && all.every((w) => w.startsWith(`${who}: `)) ? `${who}: ${all.map((w) => w.slice(who.length + 2)).join(", ")}` : all.join(", ");
  }

  /** A to-do list. It stays the same whatever is chosen in the music. */
  function checkView(): Node[] {
    if (adding) return addView(adding);
    const doubted = music!.misread.find((d) => d.key === wordKey);
    if (doubted) return wordQuestion(doubted);
    const several = openTasks().find((t) => t.key === itemKey && t.items.length > 1);
    if (several) return severalView(several);
    const item = currentItem();
    if (item) return itemView(item);

    const open = openTasks(), asked = open.filter((t) => t.items[0].proposals), waiting = open.filter((t) => !t.items[0].proposals);
    const go = (key: string) => (): void => { itemKey = key; fromChord = false; if (chord) select(null); drawPanel(); panel.querySelector(".body")!.scrollTop = 0; };
    // Several notes of one measure can be settled, so each is named.
    const noteOf = (i: Item): string => { const n = i.noteIds.length === 1 ? music!.score.notes.find((x) => x.id === i.noteIds[0]) : undefined; return n?.pitch ? `, ${pretty(pitchName(n.pitch))}` : ""; };
    const row = (t: Task): HTMLElement => {
      const [first] = t.items, count = t.items.length;
      const what = first.proposals ? inWords(first.proposals.flatMap((p) => p.edits)).replace(/^\w+: /, "") : "", why = count > 1 ? `The reader is unsure of ${count} notes here.` : first.reasons[0] ?? "";
      return h("li", {}, h("button", { class: "item task", onclick: go(t.key) }, h("i", { class: "ring-mark", "aria-hidden": "true" }), h("span", { class: "what" }, h("strong", {}, where(first)), what && h("b", {}, pretty2(what)), h("span", {}, pretty2(why))), h("em", {}, "Answer")));
    };
    const line = (i: Item): HTMLElement => h("li", {}, h("button", { class: "item", onclick: go(i.key) }, h("strong", {}, where(i), noteOf(i)), h("span", {}, pretty2(i.reasons[0] ?? ""))));
    const fold = (key: string, title: string, ...inside: (Node | false)[]): HTMLElement => {
      const el = h("details", { class: "fold", open: unfolded.has(key), ontoggle: () => { if (el.open) unfolded.add(key); else unfolded.delete(key); } }, h("summary", {}, title), ...inside);
      return el;
    };

    const { misread } = music!;
    const out: Node[] = [...inOriginal(), h("h2", { class: "tally" }, open.length + misread.length ? `${open.length + misread.length} ${open.length + misread.length === 1 ? "question" : "questions"} for you` : "Nothing needs your answer")];
    if (open.length) out.push(h("p", { class: "hint" }, "The doubtful notes have an orange ring in the music. Open a question to compare the notes with the printed page. You can leave any for later."));
    else out.push(h("p", { class: "hint" }, project!.reading ? "Every doubtful note is settled. That does not prove that every note is right." : "There is no list of doubtful notes for this file."));
    out.push(...saidView(), ...wordsSoFar(misread), ...draftsView(new Set()));
    const answers = report()?.answers ?? [];
    if (answers.length) out.push(h("section", { class: "asked" }, h("h3", {}, "Claude about your hint"), h("ul", { class: "items" }, ...answers.map((a) => {
      const m = a.measureId ? measureOf(a.measureId) : -1;
      return h("li", { class: "remark" }, m >= 0 && h("strong", {}, `Near measure ${music!.score.measures[m].number}`), h("p", {}, a.message));
    })), report()?.singAgain && singer?.shown && h("button", { class: "small", onclick: () => { tab = "sing"; drawPanel(); } }, "Go to Sing")));
    const recent = new Set(report()?.changed), byAi = aiChanges(project!.edits), justNow = byAi.filter((p) => recent.has(p.name)), before = byAi.filter((p) => !recent.has(p.name));
    const changed = (all: Proposal[]): (Node | false)[] => {
      const words = all.filter((p) => p.edits.every((e) => e.field === "lyric")), notes = all.filter((p) => !words.includes(p));
      const list = (title: string, some: Proposal[]): (Node | false)[] => [some.length > 0 && h("h4", {}, `${title} (${some.length})`), some.length > 0 && h("ul", { class: "items" }, ...alike(some, music!.score).map((ps) => {
        const edits = ps.flatMap((p) => p.edits), ids = [...new Set(edits.flatMap((e) => (e.noteId ? [e.noteId] : [])))];
        return h("li", { class: "ai" }, h("div", {}, h("strong", {}, whereIs(edits)), h("p", {}, pretty2(inWords(edits))), edits[0].reason && h("small", {}, edits[0].reason)),
          h("div", { class: "acts" }, h("button", { class: "small", onclick: () => showPlace(ids, measureWith(edits), true) }, "Show"),
            h("button", { class: "small", onclick: () => void attempt(() => change(project!.edits.map((x) => (edits.includes(x) ? { ...x, status: "undone" as const } : x)))) }, "Undo")));
      }))];
      return [h("p", { class: "hint" }, "You don't have to do anything here. Claude was sure of these. Changed notes have a dashed blue ring in the music, and changed words are blue."), ...list("Notes", notes), ...list("Words", words)];
    };
    if (justNow.length) out.push(fold("recent", `Changed by the last check (${justNow.length})`, ...changed(justNow)));
    if (asked.length) out.push(h("section", { class: "asked" }, h("h3", {}, `Suggested by Claude (${asked.length})`), h("p", { class: "hint" }, "Claude was not sure, so nothing changes until you answer."), h("ul", { class: "items" }, ...asked.map(row))));
    if (misread.length) out.push(misreadView(misread));
    const answered = wordAnswers(music!.score, project!.edits);
    if (waiting.length) out.push(h("section", { class: "unsure" }, h("h3", {}, `Doubtful since the page was read (${waiting.length})`), h("ul", { class: "items" }, ...waiting.map(row))));

    const notices = music!.items.filter((i) => i.kind === "notice" && !i.settled), done = music!.items.filter((i) => i.settled), remarks = report()?.remarks ?? [];
    if (before.length) out.push(fold("changed", `${justNow.length ? "Changed by Claude before" : "Changed by Claude"} (${before.length})`, ...changed(before)));
    const version = versionOf(project!);
    if (version) out.push(fold("version", `How this version was made (${version.changes.length})`, h("p", { class: "hint" }, `Made from “${version.madeFrom.title}”, which is unchanged in its own file.`), h("ul", { class: "items" }, ...version.changes.map((c, i) => h("li", { class: "ai" }, h("div", {}, h("strong", {}, c.reason), h("p", {}, c.steps.join("; "))),
      i === version.changes.length - 1 && past.length > 0 && h("div", { class: "acts" }, h("button", { class: "small", onclick: () => void attempt(stepBack) }, "Undo")))))));
    const onRequest = changesBy(project!.edits).filter((c) => c.standing);
    if (onRequest.length) out.push(fold("requested", `Changed because you asked Claude (${onRequest.length})`, h("ul", { class: "items" }, ...onRequest.toReversed().map((c) => {
      const ids = c.edits.flatMap((e) => (e.noteId ? [e.noteId] : []));
      return h("li", { class: "ai" }, h("div", {}, h("strong", {}, whereIs(c.edits)), h("p", {}, pretty2(wordsFor(music!.score, project!.voices, c.edits).map((w) => w.replace(`${whereIs(c.edits).toLowerCase()}, `, "")).join("; "))), c.edits[0].reason && h("small", {}, c.edits[0].reason)),
        h("div", { class: "acts" }, h("button", { class: "small", onclick: () => showPlace(ids, measureWith(c.edits), true) }, "Show"), h("button", { class: "small", onclick: () => takeBackNow(c) }, "Undo")));
    }))));
    if (notices.length || remarks.length) out.push(fold("remarks", `Good to know (${notices.length + remarks.length})`, h("ul", { class: "items" }, ...notices.map(line), ...remarks.map((r) => {
      const m = r.measureId ? measureOf(r.measureId) : -1;
      return h("li", { class: "remark" }, h("strong", {}, m < 0 ? "From Claude" : `Measure ${music!.score.measures[m].number}, from Claude`), h("p", {}, r.message));
    }))));
    if (answered.length) out.push(fold("words", `Words you changed or kept (${answered.length})`, ...answeredView(answered)));
    if (done.length) out.push(fold("done", `Settled (${done.length})`, h("ul", { class: "items" }, ...done.map(line))));
    out.push(h("p", { class: "hint heard" }, "Heard a wrong note that is not listed? Click it in the music, then press Fix beside the singer."), ...aiView());
    return out;
  }

  /** Such as "Measure 5, tenor, lead, and 2 more measures". */
  function wherePlaces(places: { measure: number; voice: string }[]): string {
    const [first] = places, more = new Set(places.map((p) => p.measure)).size - 1;
    const singers = [...new Set(places.filter((p) => p.measure === first.measure).map((p) => nameOf(p.voice).toLowerCase()))].join(", ");
    return `Measure ${music!.score.measures[first.measure].number}, ${singers}${more ? `, and ${more} more ${more === 1 ? "measure" : "measures"}` : ""}`;
  }
  const spotsOf = (d: WordDoubt): { measure: number; voice: string }[] => d.places.map((p) => p.notes[0]);

  /** Records the answer to a question about a word. With `on`, the next question opens, and after the last one the list, which says what came of all. */
  function settleDoubt(d: WordDoubt, how: "keep" | "skip" | { edits: Project["edits"]; to: string }, on: boolean): void {
    void attempt(async () => {
      const order = music!.misread.map((x) => x.key), at = order.indexOf(d.key), { score } = music!, place = wherePlaces(spotsOf(d)).toLowerCase();
      if (how === "skip") { skipped.add(d.key); said = { text: `Skipped “${d.word}”. Nothing was changed, and it stays in the list.`, undo: [] }; }
      else if (how === "keep") { await commitWords(settleWord(score, project!.edits, d, null), `Kept “${d.word}” as it is, in ${place}.`); }
      else {
        await commitWords(how.edits, how.to ? `Changed “${d.word}” to “${how.to}” in ${place}.` : `Removed “${d.word}” in ${place}.`);
      }
      if (how !== "skip") { skipped.delete(d.key); if (said!.undo.length) settledWords.set(d.key, { kept: how === "keep", edits: said!.undo }); }
      if (on) {
        const open = new Set(music!.misread.map((x) => x.key));
        // Those after this one first, then those before it that were neither answered nor skipped.
        wordKey = [...order.slice(at + 1), ...order.slice(0, at)].find((k) => open.has(k) && !skipped.has(k)) ?? null;
        if (!wordKey) unfolded.add("words");
      }
      drawPanel();
      panel.querySelector(".body")!.scrollTop = 0;
    });
  }
  function openWord(key: string): void {
    [wordKey, said, itemKey, fromChord] = [key, null, null, false];
    skipped.delete(key);
    if (chord) select(null);
    drawPanel();
    panel.querySelector(".body")!.scrollTop = 0;
  }

  /** One question about one word, beside the printed page. Each button says what it does and that the next question follows. */
  function wordQuestion(d: WordDoubt): Node[] {
    const { score, misread } = music!, [first] = d.places, at = misread.indexOf(d), { measure } = first.notes[0];
    const last = !misread.some((x) => x !== d && !skipped.has(x.key)), then = last ? "then back to the list" : "then the next question";
    const alike = d.places.filter((p) => p.texts.join("/") === first.texts.join("/")), everywhere = alike.length > 1 ? ` in ${alike.length} places` : "";
    const commit = h("button", { class: "strong", disabled: true }, `Commit what I typed${everywhere}, ${then}`);
    const typed = (): string[] => fields.map((f) => f.value.trim());
    const fields = first.texts.map((text, i) => h("input", { type: "text", id: `doubt-${i}`, value: text, autocomplete: "off", spellcheck: "false", "aria-label": first.texts.length > 1 ? `Syllable ${i + 1}` : "The word", oninput: () => { commit.disabled = typed().every((t, k) => t === first.texts[k]); } }));
    return [h("div", { class: "steps-bar" }, h("button", { class: "small", onclick: () => { [wordKey, said] = [null, null]; drawPanel(); } }, "Back to the list"), h("span", {}, `Word ${at + 1} of ${misread.length}`)),
      ...saidView(), ...inOriginal(), h("h2", {}, d.signs ? `Are these words? “${d.word}”` : `Is “${d.word}” right?`), h("p", { class: "place" }, wherePlaces(spotsOf(d))),
      printed(measure, first.notes.map((n) => n.id)) ?? h("p", { class: "hint" }, "Open the original PDF together with this song to see the printed measure here."),
      h("div", { class: "answers" }, ...d.suggestions.map((to) => h("button", { class: "plain", onclick: () => settleDoubt(d, { edits: settleWord(score, project!.edits, d, to), to }, true) }, `Change it to “${to}”, ${then}`)),
        d.signs && h("button", { class: "plain", onclick: () => settleDoubt(d, { edits: settleWord(score, project!.edits, d, ""), to: "" }, true) }, `Remove them, ${then}`),
        h("button", { class: "plain", onclick: () => settleDoubt(d, "keep", true) }, `It is right as it is, ${then}`),
        h("button", { class: "plain", onclick: () => settleDoubt(d, "skip", true) }, `Skip it for now, ${then}`)),
      ...(d.signs ? [] : [h("h3", {}, "Or type what is printed"), h("form", { class: "typed", onsubmit: ((e: Event) => { e.preventDefault(); if (!commit.disabled) settleDoubt(d, { edits: settleSyllables(score, project!.edits, d, typed()), to: typed().join("") }, true); }) as EventListener }, h("div", { class: "row" }, ...fields), commit)])];
  }

  /** The words that no word list has. A person can settle most of them right in the list. */
  function misreadView(all: WordDoubt[]): Node {
    const { score } = music!;
    const row = (d: WordDoubt): Node => h("li", { class: "item-word", "data-word": d.key }, h("strong", {}, wherePlaces(spotsOf(d))), skipped.has(d.key) && h("em", { class: "skipped" }, "Skipped"),
      h("p", {}, d.signs ? `“${d.word}”: these look like notes that were read as words.` : `“${d.word}”`),
      h("div", { class: "row" }, ...d.suggestions.map((to) => h("button", { class: "small", onclick: () => settleDoubt(d, { edits: settleWord(score, project!.edits, d, to), to }, false) }, `Change to “${to}”`)),
        d.signs && h("button", { class: "small", onclick: () => settleDoubt(d, { edits: settleWord(score, project!.edits, d, ""), to: "" }, false) }, "Remove them"),
        h("button", { class: "small", onclick: () => openWord(d.key) }, "Compare with the page"), h("button", { class: "small", onclick: () => settleDoubt(d, "keep", false) }, "It is right")));
    return h("section", { class: "unsure", id: "misread" }, h("h3", {}, `Words that look misread (${all.length})`),
      h("p", { class: "hint" }, "These are not in the word list, and they are orange in the music. Names and unusual sounds can be right. An answer counts wherever the same word stands."), h("ul", { class: "items" }, ...all.map(row)));
  }

  /** How the questions about words stand, once some are answered or skipped. */
  function wordsSoFar(left: WordDoubt[]): Node[] {
    const waiting = left.filter((d) => skipped.has(d.key)), applied = new Set(project!.edits.filter((e) => (e.status ?? "applied") === "applied").map((e) => e.id));
    const count = (kept: boolean): number => [...settledWords.values()].filter((x) => x.kept === kept && x.edits.some((id) => applied.has(id))).length, changed = count(false), kept = count(true);
    if (!changed && !kept && !waiting.length) return [];
    const rest = left.length ? `${left.length} still ${left.length === 1 ? "waits" : "wait"} for an answer${waiting.length ? `, ${waiting.length === left.length ? "because you skipped" : `${waiting.length} of them skipped by you`}${waiting.length === left.length ? (left.length === 1 ? " it" : " them") : ""}` : ""}.` : "None is left.";
    return [h("div", { class: "sofar", id: "words-so-far" }, h("p", {}, `Questions about words: ${changed} changed, ${kept} kept as printed, ${waiting.length} skipped. ${rest}`),
      waiting.length > 0 && h("button", { class: "small", onclick: () => { const [first] = waiting; skipped.clear(); openWord(first.key); } }, waiting.length === 1 ? "Answer the skipped one" : "Go through the skipped ones"))];
  }

  function answeredView(all: ReturnType<typeof wordAnswers>): Node[] {
    return [h("p", { class: "hint" }, "Everything you decided about words in this song, also in the Chord tab."), h("ul", { class: "items" }, ...all.map((a) => h("li", { class: "ai" },
      h("div", {}, h("strong", {}, wherePlaces(a.places)), h("p", {}, a.kept ? (a.now ? `Kept “${a.now}”` : "Kept without a word") : !a.was ? `Added “${a.now}”` : !a.now ? `Removed “${a.was}”` : `Changed “${a.was}” to “${a.now}”`)),
      h("div", { class: "acts" }, h("button", { class: "small", onclick: () => showPlace(a.places.flatMap((p) => p.noteIds), a.places[0].measure, true) }, "Show"), h("button", { class: "small", onclick: () => takeBackWords(a.edits, a.kept ? `“${a.now}” is open again.` : `Undone in ${wherePlaces(a.places).toLowerCase()}. The words are as they were read.`) }, "Undo")))))];
  }

  /** Says on the Check tab that the page and the notes beside it are in different keys. */
  const inOriginal = (): Node[] => (shift && project!.reading ? [h("div", { class: "doubt", id: "other-key" }, h("p", {}, `The original page is in ${keyIn(0)}, and the notes here are in ${keyIn()}. What the reader or Claude wrote about a note can name it as it is on the page. Comparing is easier in the original key.`),
    h("button", { class: "small", onclick: () => void attempt(() => transposeTo(0)) }, `Go back to ${keyIn(0)}`))] : []);

  /** Several notes of one singer that the reader doubts: one look at the page can settle them all. */
  function severalView(t: Task): Node[] {
    const { score } = music!, mine = ++checkTurn, ids = t.items.map((i) => i.key), measure = t.items[0].measure!;
    const picture = h("div", { class: "snippet" }), place = printed(measure, ids), edits = project!.edits;
    void snippet(edits, measure, ids).then((svg) => { if (mine === checkTurn) picture.replaceChildren(svg); }, console.error);
    const notes = ids.map((id) => score.notes.find((n) => n.id === id)!).sort((a, b) => a.start - b.start);
    return [steps(t.key), ...inOriginal(), h("h2", {}, where({ ...t.items[0], noteIds: ids })),
      h("p", { class: "reason" }, `The reader is unsure of these ${ids.length} notes. Do they look the same as on the page?`),
      place ?? h("p", { class: "hint" }, "Open the original PDF together with this song to see the printed measure here."),
      h("article", { class: "card" }, h("h3", {}, "As it is now"), picture, h("div", { class: "row" }, h("button", { class: "plain", onclick: () => void hearMeasure(edits, measure) }, icon("play"), "Hear it"),
        h("button", { class: "strong", onclick: () => settle(t.key, confirmAll(score, edits, ids)) }, "All of these match the page"))),
      h("h3", {}, "Is one of them different?"),
      h("div", { class: "fixes" }, ...notes.map((n) => h("button", { class: "plain", onclick: () => { itemKey = n.id; drawPanel(); } }, h("span", {}, `Beat ${Number(((n.start - score.measures[measure].start) / score.ticksPerQuarter + 1).toFixed(2))}`), h("strong", {}, n.pitch ? pretty(pitchName(n.pitch)) : "Rest"))))];
  }

  /** The way back to the list, and on to the next question. */
  function steps(key: string): Node {
    const order = openTasks(), at = order.findIndex((t) => t.key === key || t.items.some((i) => i.key === key)), next = order[at + 1];
    const leave = (): void => { itemKey = null; stopSound(); if (fromChord) tab = "chord"; fromChord = false; drawPanel(); };
    return h("div", { class: "steps-bar" }, h("button", { class: "small", onclick: leave }, fromChord ? "Back to the chord" : "Back to the list"),
      at >= 0 && !fromChord && h("span", {}, `Question ${at + 1} of ${order.length}`), at >= 0 && next && !fromChord && h("button", { class: "small", onclick: () => { stopSound(); itemKey = next.key; drawPanel(); } }, "Skip"));
  }

  /** Records an answer and goes on to the next question, or back to where the person came from. */
  function settle(key: string, edits: Project["edits"]): void {
    void attempt(async () => {
      const order = openTasks(), at = order.findIndex((t) => t.key === key || t.items.some((i) => i.key === key));
      const rest = at < 0 ? [] : order[at].items.map((i) => i.key).filter((k) => k !== key && order[at].key !== key), after = [...order.slice(at + 1), ...order.slice(0, Math.max(0, at))].map((t) => t.key);
      await change(edits);
      const open = openTasks();
      itemKey = at < 0 || fromChord ? null : (open.find((t) => t.items.some((i) => rest.includes(i.key))) ?? after.map((k) => open.find((t) => t.key === k)).find(Boolean))?.key ?? null;
      if (fromChord) tab = "chord";
      fromChord = false;
      drawPanel();
    });
  }

  function report(): CheckReport | null {
    const bytes = project!.extras[REPORT];
    try { const r = bytes && JSON.parse(new TextDecoder().decode(bytes)) as CheckReport; return r && Array.isArray(r.remarks) && Array.isArray(r.unchecked) ? r : null; } catch { return null; }
  }

  /** The offer to run the AI check. */
  function aiView(): Node[] {
    const last = report(), out: Node[] = [];
    if (services.checkPages && pages && project!.reading) out.push(h("section", { class: "offer" }, h("h2", {}, "Check with Claude"),
      h("p", { class: "hint" }, "Claude can compare every note with your original pages. This is optional and needs your own Claude API key."),
      h("button", { class: "plain", onclick: () => void attempt(() => checkWithAi()) }, last ? "Check again" : "Set up a check")));
    return out;
  }

  /** `only` is the number of a measure to suggest. */
  async function checkWithAi(only?: string): Promise<void> {
    const service = services.checkPages!, p = source!, shown = pages!;
    stopSound();
    const song = { xml: correctSignatures(p.xml, p.edits).xml, reading: p.reading!, edits: p.edits, ...(tracks ? { sung: tracks.words } : {}), page: (n: number, width: number) => shown.page(n, width) };
    const choice = await askToCheck(root, service, song, music!.score.measures.filter((m) => !m.pickup), only, shift ? `The original page is in ${keyIn(0)}. If your hint names a note, name it as it is printed there.` : "");
    if (!choice) return;
    let found;
    try { found = await runCheck(root, service, song, choice); } catch (error) {
      // The words of an unknown error may hold more than the person should see, so they are not shown.
      if ((error as Error).name !== "CheckProblem") throw new ReaderProblem("The check failed, and nothing was changed. Try again in a while.");
      throw new ReaderProblem((error as Error).message);
    }
    const { edits, report: r } = found;
    keepExtras({ ...source!.extras, [REPORT]: new TextEncoder().encode(`${JSON.stringify(r, null, 1)}\n`) });
    [itemKey, fromChord, chord, noteId] = [null, false, null, null];
    if (r.answers?.length) unfolded.add("recent"); else unfolded.delete("recent"); // a hint is about something, so what came of it is in plain sight
    await inTurn(bringUpToDate(() => ({ edits: [...source!.edits, ...edits] }))); // the check goes by the page, and so do its edits
    unsaved = true;
    mapSong(false);
    tab = "check";
    drawPanel();
    panel.querySelector(".body")!.scrollTop = 0;
    const fixed = aiChanges(edits).length, asks = alike(openProposals(edits), music!.score).length, many = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;
    tell([r.stopped, `Claude checked ${many(r.checked.length, "measure")} for ${dollars(r.dollars)}.`, fixed ? `It made ${many(fixed, "correction")}, listed under "Changed by the last check".` : "It corrected nothing.", asks ? `It has ${many(asks, "question")} for you, at the top of "Check".` : "It has no questions for you.",
      r.answers?.length ? 'What it says about your hint is in "Check".' : "", r.singAgain ? "To hear it right, sing the song again." : "", r.unchecked.length ? `${many(r.unchecked.length, "measure")} could not be checked.` : ""].filter(Boolean).join(" "));
  }

  function itemView(item: Item): Node[] {
    const { score } = music!;
    const mine = ++checkTurn;
    const done = (edits: Project["edits"]): void => settle(item.key, edits);
    const out: Node[] = [steps(item.key), ...inOriginal(), h("h2", {}, where(item)), ...item.reasons.map((r) => h("p", { class: "reason" }, pretty2(r)))];

    const place = printed(item.measure, item.noteIds);
    if (place) out.push(place);
    else if (item.kind !== "notice") out.push(h("p", { class: "hint" }, "Open the original PDF together with this song to see the printed measure here."));
    const missed = item.measure === null ? null : h("button", { class: "plain", onclick: () => startAdding(item.measure!, score.notes.find((n) => n.id === item.noteIds[0])?.voice) }, "Add a missing note");
    if (item.kind === "notice") { out.push(h("p", { class: "hint" }, "There is no single note to change here. Compare this place with the original page."), ...(missed ? [missed] : []), ...(item.measure === null ? [] : signsView(item.measure))); return out; }

    if (item.settled) {
      const edited = Boolean(item.proposals) || item.noteIds.some((id) => decisions(project!.edits, id).length);
      out.push(h("p", { class: "done" }, edited ? "You settled this one." : item.byAi ? "The AI check compared this with the page. You can still change it." : "This measure adds up now."));
      if (edited) out.push(h("button", { class: "plain", onclick: () => void attempt(async () => { await change(item.proposals ? reopen(project!.edits, item.proposals, item.covers) : undo(score, project!.edits, item.noteIds)); drawPanel(); }) }, "Undo my answer"));
    }
    if (item.proposals) { out.push(...proposalView(item, item.proposals, done)); return out; }
    if (item.kind === "length") {
      out.push(...lengthEditor(item, done), missed!);
      if (claudeCanCheck(item.measure!)) out.push(h("button", { class: "plain", onclick: () => askClaude(item.measure!) }, "Ask Claude about this measure"));
      return out;
    }

    const id = item.noteIds[0], note = score.notes.find((n) => n.id === id)!;
    const cards = h("div", { class: "cards" });
    const card = (c: Candidate): HTMLElement | null => {
      const music1 = h("div", { class: "snippet" });
      const now = c.from === "now" && c.value === (note.pitch && pitchName(note.pitch));
      // Saying that the note is right settles both its pitch and its length.
      const edits = c.field === "voice" ? giveTo(score, project!.edits, id, c.value)
        : now ? decide(score, decide(score, project!.edits, id, { field: "pitch", value: c.value }), id, { field: "duration", value: lengthOf(score, note) })
        : decide(score, project!.edits, id, { field: c.field, value: c.value });
      if (!edits) return null;
      const name = c.field === "pitch" ? pretty(c.value) : c.field === "duration" ? lengthName(c.value) : `Sung by the ${nameOf(c.value).toLowerCase()}`;
      void snippet(edits, item.measure!, [id]).then((svg) => { if (mine === checkTurn) music1.replaceChildren(svg); }, console.error);
      return h("article", { class: "card" },
        h("h3", {}, name + (now ? `, ${lengthName(lengthOf(score, note))}` : ""), h("small", {}, FROM[c.from])), music1,
        h("div", { class: "row" }, h("button", { class: "plain", onclick: () => void hearMeasure(edits, item.measure!) }, icon("play"), "Hear it"), h("button", { class: "strong", onclick: () => done(edits) }, c.from === "now" ? "Commit this recommendation" : "Commit this alternative")));
    };
    cards.append(...item.candidates.map(card).filter((c) => c !== null));
    out.push(cards, h("h3", {}, "None of these?"));

    const other = h("div", { class: "other-note" });
    const tryOut = (c: Candidate): void => { cards.querySelector(".tried")?.remove(); const el = card({ ...c, from: "now" }); if (!el) { tell("The other singer has notes there that do not line up with this one, so they cannot be exchanged.", true); return; } el.classList.add("tried"); el.querySelector("small")!.textContent = "Your choice"; el.querySelector(".strong")!.textContent = "Commit this alternative"; cards.append(el); el.scrollIntoView({ block: "nearest" }); };
    if (note.pitch) {
      let p = note.pitch;
      const fifths = score.measures[note.measure].fifths;
      const move = (next: typeof p) => () => { p = next; tryOut({ field: "pitch", value: pitchName(p), from: "now" }); };
      const alter = (by: number) => () => { if (Math.abs(p.alter + by) <= 2) move({ ...p, alter: p.alter + by })(); };
      other.append(h("div", { class: "row" }, h("button", { class: "plain", onclick: () => move(stepBy(p, 1, fifths))() }, "Higher"), h("button", { class: "plain", onclick: () => move(stepBy(p, -1, fifths))() }, "Lower"),
        h("button", { class: "plain", "aria-label": "Raise by a half step", onclick: alter(1) }, "♯"), h("button", { class: "plain", "aria-label": "Lower by a half step", onclick: alter(-1) }, "♭")));
    }
    const now = lengthOf(score, note);
    const lengths = h("select", { id: "length", onchange: () => tryOut({ field: "duration", value: lengths.value, from: "now" }) }, ...[...new Set([now, ...COMMON_LENGTHS])].map((l) => h("option", { value: l }, lengthName(l))));
    other.append(h("label", { class: "field", for: "length" }, "Length", lengths));
    if (note.pitch && score.voices.length > 1) {
      const singer = h("select", { id: "singer", onchange: () => { if (singer.value !== note.voice) tryOut({ field: "voice", value: singer.value, from: "now" }); } }, ...score.voices.map((v) => h("option", { value: v.id, selected: v.id === note.voice }, v.name)));
      other.append(h("label", { class: "field", for: "singer" }, "Singer", singer));
    }
    if (note.pitch) {
      // One field for each verse, and for each time that the measure is sung.
      const verses = Math.min(9, Math.max(1, ...score.notes.map((n) => n.lyrics.length), playOrder(score.measures.map((m) => m.signs)).filter((m) => m === note.measure).length));
      for (let verse = 1; verse <= verses; verse++) {
        const name = verse > 1 ? `word-${verse}` : "word", word = h("input", { id: name, type: "text", value: note.lyrics[verse - 1]?.text ?? "", autocomplete: "off" });
        other.append(h("form", { class: "field", onsubmit: ((e: Event) => { e.preventDefault(); void attempt(() => change(decide(score, project!.edits, id, { field: "lyric", value: word.value.trim(), verse }))); }) as EventListener },
          h("label", { for: name }, verses > 1 ? `Word, verse ${verse}` : "Word"), word, h("button", { class: "small" }, "Change")));
      }
    }
    if (note.pitch) other.append(h("button", { class: "plain", onclick: () => done(decide(score, project!.edits, id, "delete")) }, "There is no note here"));
    if (missed) other.append(missed);
    out.push(other);
    return out;
  }

  /** What the AI check suggests, beside the music as it is now. */
  function proposalView(item: Item, ps: Proposal[], settle: (edits: Project["edits"]) => void): Node[] {
    const { score } = music!, mine = checkTurn, measure = item.measure;
    const all = ps.flatMap((p) => p.edits), names = new Set(ps.map((p) => p.name)), words = h("p", {}, pretty2(inWords(all)));
    const picture = (edits: Project["edits"]): HTMLElement => {
      const holder = h("div", { class: "snippet" }), ids = all.map((e) => e.noteId!);
      if (measure !== null) void snippet(edits, measure, ids).then((svg) => { if (mine === checkTurn) holder.replaceChildren(svg); }, console.error);
      return holder;
    };
    const hear = (edits: Project["edits"]): Node | false => measure !== null && h("button", { class: "plain", onclick: () => void hearMeasure(edits, measure) }, icon("play"), "Hear it");
    if (item.settled) return [words];
    const taken = accept(project!.edits, ps), result = applyEdits(project!.xml, taken, project!.voices);
    const problem = result.skipped.find((s) => names.has(s.edit.answers ?? ""))?.why ?? misfit(score, readScore(result.xml, project!.voices), ps);
    const first = item.noteIds[0];
    return [h("p", {}, "Claude suggests a change. Which of these looks like the page?"), h("div", { class: "cards" },
      h("article", { class: "card" }, h("h3", {}, "With the suggestion"), words, problem ? h("p", { class: "problem" }, `This no longer fits. ${problem}`) : picture(taken),
        h("div", { class: "row" }, !problem && hear(taken), h("button", { class: "strong", disabled: Boolean(problem), onclick: () => settle(taken) }, "Commit this recommendation"))),
      h("article", { class: "card" }, h("h3", {}, "As it is now"), picture(project!.edits), h("div", { class: "row" }, hear(project!.edits), h("button", { class: "strong", onclick: () => settle(turnDown(score, project!.edits, ps, item.covers)) }, "Keep it as it is")))),
      ...(first ? [h("button", { class: "plain", onclick: () => check(first, true) }, "Neither is right, fix it myself")] : [])];
  }

  function lengthEditor(item: Item, settle: (edits: Project["edits"]) => void): Node[] {
    const { score } = music!;
    // A rest that only fills the space around a correction grows and shrinks by itself.
    const line = score.notes.filter((n) => n.measure === item.measure && !n.id.startsWith(GAP) && n.voice === score.notes.find((x) => x.id === item.noteIds[0])!.voice);
    const filled = score.notes.some((n) => n.measure === item.measure && n.voice === line[0]?.voice && n.id.startsWith(GAP));
    const chosen = new Map(line.map((n) => [n.id, lengthOf(score, n)]));
    const want = score.measures[item.measure!].expected / score.ticksPerQuarter;
    const sum = h("p", { class: "sum", role: "status" });
    const holder = h("div", { class: "snippet" });
    const edits = (): Project["edits"] => line.reduce((all, n) => (chosen.get(n.id) === lengthOf(score, n) ? all : decide(score, all, n.id, { field: "duration", value: chosen.get(n.id)! })), project!.edits);
    const show = (): void => {
      const total = [...chosen.values()].reduce((s, l) => s + quarters(l), 0), good = Math.abs(total - want) < 1e-6 || filled && total < want;
      sum.textContent = `These add up to ${Number(total.toFixed(2))} of ${want} quarter notes.${filled ? " Rests fill what is left." : ""}`;
      sum.classList.toggle("good", good);
      const mine = checkTurn;
      void snippet(edits(), item.measure!, item.noteIds).then((svg) => { if (mine === checkTurn) holder.replaceChildren(svg); }, console.error);
    };
    show();
    return [
      h("article", { class: "card" }, h("h3", {}, "As it is now"), holder, h("button", { class: "plain", onclick: () => void hearMeasure(edits(), item.measure!) }, icon("play"), "Hear it")),
      h("div", { class: "lengths" }, ...line.map((n) => {
        const pick = h("select", { id: `len-${n.id}`, onchange: () => { chosen.set(n.id, pick.value); show(); } }, ...[...new Set([chosen.get(n.id)!, ...COMMON_LENGTHS])].map((l) => h("option", { value: l }, lengthName(l))));
        return h("label", { class: "field", for: `len-${n.id}` }, n.pitch ? pretty(pitchName(n.pitch)) + (n.lyrics.some(Boolean) ? ` “${n.lyrics.filter(Boolean).map((l) => l!.text).join(" / ")}”` : "") : "Rest", pick);
      })), sum,
      h("div", { class: "row" }, h("button", { class: "strong", onclick: () => {
        const changed = edits();
        // Lengths left alone are confirmed, so that the measure counts as checked even if it is printed this way.
        settle(item.noteIds.reduce((all, id) => (chosen.get(id) === lengthOf(score, score.notes.find((n) => n.id === id)!) ? decide(score, all, id, { field: "duration", value: chosen.get(id)! }) : all), changed));
      } }, "Commit this length")),
    ];
  }

  async function snippet(edits: Project["edits"], measure: number, ids: string[]): Promise<Element> {
    const svg = await draw(excerpt(applyEdits(project!.xml, edits, project!.voices).xml, measure), { width: 340, scale: 50, labels: [], spacing: 0.25 });
    const holder = h("div");
    holder.innerHTML = svg;
    const out = holder.querySelector("svg")!;
    annotate(out, { labels: [], degrees: new Map(), doubtful: new Set(ids), corrected: new Set() });
    out.setAttribute("aria-hidden", "true");
    return out;
  }

  async function hearMeasure(edits: Project["edits"], measure: number): Promise<void> {
    stopSound();
    await attempt(async () => { await player.play(perform(readScore(excerpt(applyEdits(project!.xml, edits, project!.voices).xml, measure), project!.voices), Math.min(bpm, 80)).notes); });
  }

  // ---- The original pages

  let shownPage = 0;
  async function drawPages(): Promise<void> {
    pagesButton.setAttribute("aria-pressed", String(showPages && pages !== null));
    const visible = showPages && pages !== null;
    if (facsimile.hidden === visible) { facsimile.hidden = !visible; shownPage = 0; void drawScore(true); }
    pageKey.hidden = !shift;
    if (shift) pageKey.textContent = `This page is in the song's original key, ${keyIn(0)}. The transposed music is in ${keyIn()}.`;
    if (!visible || !music || !pages) return;
    const boxes = (chord?.members ?? []).map((m) => project!.reading?.notes[m.noteId]).filter((n) => n?.box && n.page);
    onPage ??= project!.reading ? placesOnPages(music.score, project!.reading) : () => null;
    const page = (chord && moment && onPage(moment)?.page) ?? boxes[0]?.page ?? (shownPage || 1);
    if (page !== shownPage && !(await turnTo(page))) return;
    leaf.querySelectorAll(".spot").forEach((s) => s.remove());
    for (const n of boxes) if (n!.page === page) {
      const [x, y, w, hh] = n!.box!;
      leaf.append(h("span", { class: "spot", style: `left:${(x - w * 0.35) * 100}%;top:${(y - hh * 0.45) * 100}%;width:${w * 170}%;height:${hh * 190}%` }));
    }
    leaf.querySelector(".spot")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    markMoment();
  }
  /** Colors the place on the original page that is sung at the moment, across all the parts with their words. */
  function markMoment(): void {
    const at = chord && moment ? onPage?.(moment) ?? null : null;
    let mark = leaf.querySelector<HTMLElement>(".moment");
    if (at && at.page !== shownPage) { void drawPages(); return; }
    if (!at) { mark?.remove(); return; }
    if (!mark) leaf.append(mark = h("span", { class: "moment" }));
    const style = `left:${at.left * 100}%;top:${at.top * 100}%;width:${at.width * 100}%;height:${at.height * 100}%`;
    if (mark.getAttribute("style") === style) return;
    mark.setAttribute("style", style);
    mark.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** Shows a page of the original. The answer is false when another page was asked for in the meantime. */
  async function turnTo(page: number): Promise<boolean> {
    shownPage = page;
    const canvas = await pages!.page(page, sharpness());
    if (page !== shownPage) return false;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Page ${page} of the original`);
    leaf.replaceChildren(canvas);
    pager.replaceChildren(...Array.from({ length: pages!.count }, (_, i) => h("button", { class: "small", "aria-pressed": String(i + 1 === page), "aria-label": `Page ${i + 1}`, onclick: () => { chord = null; void turnTo(i + 1); } }, String(i + 1))));
    return true;
  }

  /** How many dots wide a page is drawn: more when it is shown so large that it would look blurred. */
  const sharpness = (): number => (pageView.clientWidth * pageZoom * devicePixelRatio > 1900 ? 3400 : 1700);

  /** Changes the size of the original page. The place at `x` and `y` in the view stays where it is. */
  function zoomPage(size: number, x?: number, y?: number): void {
    const view = pageView.getBoundingClientRect(), before = leaf.getBoundingClientRect(), mark = leaf.querySelector(".spot, .moment")?.getBoundingClientRect();
    const seen = mark && mark.right > view.left && mark.left < view.right && mark.bottom > view.top && mark.top < view.bottom;
    x ??= seen ? (mark.left + mark.right) / 2 : (view.left + view.right) / 2;
    y ??= seen ? (mark.top + mark.bottom) / 2 : (view.top + view.bottom) / 2;
    const across = (x - before.left) / before.width, down = (y - before.top) / before.height;
    pageZoom = Math.min(5, Math.max(1, size));
    if (Math.abs(pageZoom - 1) < 0.01) pageZoom = 1;
    leaf.style.width = `${pageZoom * 100}%`;
    pageSize.textContent = `${Math.round(pageZoom * 100)}%`;
    const now = leaf.getBoundingClientRect();
    pageView.scrollBy({ left: now.left + across * now.width - x, top: now.top + down * now.height - y, behavior: "instant" });
    const page = shownPage, canvas = leaf.querySelector("canvas");
    if (canvas && canvas.width < sharpness()) void pages!.page(page, sharpness()).then((sharp) => {
      if (page !== shownPage || !canvas.isConnected) return;
      for (const name of ["role", "aria-label"]) sharp.setAttribute(name, canvas.getAttribute(name)!);
      canvas.replaceWith(sharp);
    }, () => {}); // the page is still there, only less sharp
  }
  // An enlarged page can be dragged with the mouse. A finger scrolls it anyway.
  pageView.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0 || !leaf.contains(event.target as Node)) return;
    event.preventDefault();
    pageView.setPointerCapture(event.pointerId);
    pageView.classList.add("dragged");
  });
  pageView.addEventListener("pointermove", (event) => { if (pageView.classList.contains("dragged")) pageView.scrollBy({ left: -event.movementX, top: -event.movementY, behavior: "instant" }); });
  pageView.addEventListener("lostpointercapture", () => pageView.classList.remove("dragged"));

  // ---- Notes for each singer

  /** Going to a place enlarges the music at least to this size. */
  const CLOSE = 1.5;
  let partsFound: { of: Music; parts: PartNotes[] } | null = null;
  function partsNow(): PartNotes[] {
    if (partsFound?.of !== music) {
      const { analysis, score, marks } = music!;
      partsFound = { of: music!, parts: services.partNotes?.(analysis, score.voices, new Set(score.notes.filter((n) => n.tieStop).map((n) => n.id)), marks.doubtful) ?? [] };
    }
    return partsFound!.parts;
  }
  /** Makes the music as small as it was before a place was shown, unless the person has chosen another size since. */
  async function usualSize(): Promise<void> {
    const { was, now } = sizeBefore ?? { was: zoom, now: zoom };
    sizeBefore = null;
    if (was === now || zoom !== now) return;
    zoom = was;
    await drawScore();
  }
  /** The melody, for the song map. In a song without a lead, the first singer has it. */
  let melody: { music: Music; song: Melody } | null = null, planned: { song: Melody; bytes: Uint8Array | undefined; plan: Plan } | null = null;
  function melodyNow(): Melody {
    if (melody?.music !== music) { const { score, performance, passages } = music!; melody = { music: music!, song: melodyOf(score, performance, passages.length ? (tick) => passageAt(passages, tick)?.voice : score.voices[0]?.id ?? "") }; }
    return melody!.song;
  }
  let sounding: { music: Music; all: Sounding[] } | null = null;
  function chordsNow(): Sounding[] | null {
    if (!services.dissonance) return null;
    if (sounding?.music !== music) sounding = { music: music!, all: soundings(music!.score, music!.performance, music!.marks.doubtful, services.dissonance) };
    return sounding!.all;
  }
  const suggested = (song: Melody): Plan => blank(song, services.songForm?.(sungMeasures(song)) ?? []);
  function planNow(): Plan {
    const song = melodyNow(), bytes = source!.extras[PLAN];
    if (planned?.song !== song || planned.bytes !== bytes) planned = { song, bytes, plan: readPlan(bytes, song) ?? suggested(song) };
    return planned.plan;
  }
  const songMap = new SongMap({
    song: melodyNow, plan: planNow, chords: chordsNow,
    keep(plan) {
      // A map without anything of the singers' own is not worth a place in the file.
      const song = melodyNow(), next = moved(plan, song), bytes = JSON.stringify(next) === JSON.stringify(suggested(song)) ? undefined : writePlan(next), { [PLAN]: _, ...others } = source!.extras;
      keepExtras(bytes ? { ...others, [PLAN]: bytes } : others);
      planned = { song, bytes, plan: next };
      unsaved = true;
    },
    now() {
      if (!playing || !music) return null;
      const at = placeAt(music.performance, position), { score } = music, bars = music.performance.spans.flatMap((s, i) => (s.measure === at.measure ? [i] : []));
      return (melodyNow().bars[bars[at.time - 1]]?.at ?? 0) + (at.tick - score.measures[at.measure].start) / score.ticksPerQuarter;
    },
    hear(at) {
      const { bars } = melodyNow(), i = Math.max(0, bars.findLastIndex((b) => b.at <= at + 0.001)), { score, performance } = music!;
      stopSound();
      follow(performance.timeIn(i, score.measures[performance.spans[i].measure].start + (at - bars[i].at) * score.ticksPerQuarter));
      void togglePlay();
    },
    print: () => void attempt(saveMap),
  });
  work.prepend(songMap.el);
  /** Shows the song map in place of the music and the tabs, or puts them back. */
  function mapSong(on: boolean): void {
    if (on === mapping) return;
    mapping = on;
    root.classList.toggle("mapping", on);
    mapButton.setAttribute("aria-pressed", String(on));
    stage.inert = on;
    drawPanel();
    songMap.show(on);
    if (!on) void drawScore(true);
  }

  const notesTab = new NotesTab({
    voices: () => music!.score.voices,
    part: (voice) => partsNow().find((p) => p.voice === voice) ?? null,
    measureName: (id) => music!.score.measures[measureOf(id)]?.number ?? "",
    measureNumbered: (number) => music!.score.measures.find((m) => m.number === number)?.id ?? null,
    own: () => readNotes(source!.extras[NOTES]),
    keep(notes) {
      const { [NOTES]: _, ...others } = source!.extras;
      keepExtras(notes.length ? { ...others, [NOTES]: writeNotes(notes) } : others);
      unsaved = true;
    },
    show(next) {
      spot = next;
      if (!next) { void usualSize(); return; }
      if (zoom >= CLOSE) return;
      sizeBefore = { was: sizeBefore && sizeBefore.now === zoom ? sizeBefore.was : zoom, now: CLOSE };
      zoom = CLOSE;
      shownPlace = `notes/${next.key}`; // drawing the music brings it into view
      void drawScore(true);
    },
    hear: (from, to) => void hearMeasures(measureOf(from), measureOf(to)),
    words: (text) => pretty2(text).replace(/\b([A-G])([#b]{1,2})(?=\d?\b| (?:major|minor))/g, (name) => pretty(name)),
    redraw: () => drawPanel(),
  });

  // ---- Finding the first note

  const firstPitch = services.firstPitch ? new FirstPitchTab({
    nameOf,
    measureName: (id) => music!.score.measures[measureOf(id)]?.number ?? "",
    find: (key) => services.firstPitch!(music!.analysis, music!.score.voices, key),
    play: (tones, onTime) => aloud(() => player.play(tones, { onTime })),
    blow: (recording) => aloud(() => player.blow(recording)),
    async join(tones) { let done = false; await attempt(async () => { done = await player.join(tones); }); return done; },
    release: () => player.release(),
    fades: () => player.instrument === "piano",
    light(on, wanted) {
      const next = on.length || wanted ? { on, wanted } : null;
      if (!next && !lit) return;
      lit = next;
      if (lit && chord) { run = null; select(null, null, false); } else highlight(false);
    },
    soundTurn: () => soundTurn,
    redraw() { stopSound(); drawPanel(); },
  }) : null;

  /** Stops what sounds now and plays something else. */
  async function aloud(start: () => Promise<boolean>): Promise<boolean> {
    stopSound();
    let done = false;
    await attempt(async () => { done = await start(); });
    return done;
  }

  // ---- Singing with Synthesizer V

  const SETTINGS = "vocals/settings.json", SUNG = "vocals/tracks/", PIPE = "vocals/pitch-pipe.mp3";
  interface VocalSettings { contractVersion: string; tempo?: { at: { measureId: string; offset: string }; bpm: number }[]; speed?: number; followMarks?: boolean }
  function vocalSettings(): VocalSettings {
    const bytes = project!.extras[SETTINGS];
    try { if (bytes) return JSON.parse(new TextDecoder().decode(bytes)) as VocalSettings; } catch { console.error("The vocal settings are damaged and were left out."); }
    return { contractVersion: "0.12" };
  }

  /** What other parts keep in the song file is the same in every key. */
  function keepExtras(extras: Project["extras"]): void { project!.extras = source!.extras = extras; }

  /** Keeps the chosen speed in the project. Everything that the marks change keeps its proportion to it. */
  function singAt(speed: number): void {
    const { tempo, speed: _, followMarks: __, ...rest } = vocalSettings(), main = Math.min(400, Math.max(10, speed));
    // Several tempos can only come from a person who wrote them there. A single one was the main speed, as earlier versions kept it.
    const by = tempo && tempo.length > 1 ? { tempo: tempo.map((m) => ({ ...m, bpm: Math.min(400, Math.max(10, Math.round((m.bpm * main * 100) / tempo[0].bpm) / 100)) })) } : { speed: main };
    const next = new TextEncoder().encode(`${JSON.stringify({ ...rest, contractVersion: "0.12", ...by, ...(followMarks ? {} : { followMarks: false }) }, null, 1)}\n`), old = project!.extras[SETTINGS];
    if (old && same(old, next)) return;
    keepExtras({ ...project!.extras, [SETTINGS]: next });
    unsaved = true;
  }

  async function addSinging(files: Record<string, Uint8Array>): Promise<void> {
    const sung = await openTracks(files), on = playing;
    if (!sung) throw new Error("The tracks are not complete.");
    if (singing) await choose(player.instrument); // lets go of the older singing
    keepExtras({ ...Object.fromEntries(Object.entries(project!.extras).filter(([name]) => !name.startsWith(SUNG))), ...files });
    [tracks, sungSpeed] = [sung, 1];
    const last = report();
    if (last?.singAgain) project!.extras[REPORT] = new TextEncoder().encode(`${JSON.stringify({ ...last, singAgain: undefined }, null, 1)}\n`); // done now
    unsaved = true;
    paintSounds();
    if (!on) { await choose("tracks"); paintSounds(); }
    if (!sungIn()) tell("The singing is in. Press play to hear it, and save the project to keep it.", false, h("button", { onclick: () => singer?.openTracks() }, "Make the learning tracks"));
  }

  const same = (a: Uint8Array | undefined, b: Uint8Array): boolean => a !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);
  const welcomeChoice = h("div", { class: "sing-choice" });
  /** All that the singing follows, apart from its speed, as a hash. */
  function sungAs(): Promise<string> {
    const { chords, keys } = music!.analysis, { tempo: _, speed: __, followMarks: ___, contractVersion: ____, ...settings } = vocalSettings();
    return sha256(JSON.stringify([music!.xml, followMarks, settings, keys.map((k) => [k.measureId, k.offset, k.tonic, k.mode]), chords.map((c) => [c.measureId, c.offset, c.name, c.members.map((m) => [m.noteId, m.degree, m.level])])]));
  }
  const singer: Singer | null = services.singSongs ? new Singer(services.singSongs, {
    root, attempt, nameOf,
    singers: () => project!.voices.map((v) => v.id),
    song: async () => (project && music ? { title: titleInKey(), key: keyIn(), id: await sha256(source!.xml), bpm: vocalSettings().tempo?.[0].bpm ?? vocalSettings().speed ?? bpm, doubtful: openTasks().length + music.misread.length, scoreSha256: await sha256(music.xml), state: await sungAs() } : null),
    async pack(speed) {
      singAt(speed);
      const extras = Object.fromEntries(Object.entries(project!.extras).filter(([name]) => name === SETTINGS));
      return new Blob([await saveProject({ ...source!, original: null, extras }, music!.xml, music!.analysis)]);
    },
    has: (files) => Object.entries(files).every(([name, bytes]) => same(project?.extras[name], bytes)),
    add: addSinging,
    hasSinging: () => tracks !== null,
    otherKey: () => { const sung = sungIn(); return sung ? { sung, shown: keyIn() } : null; },
    wrongLengths: () => [...Map.groupBy(wrongLengths(), (i) => i.measure!)].map(([measure, items]) => ({ number: music!.score.measures[measure].number, singers: items.map((i) => nameOf(music!.score.notes.find((n) => n.id === i.noteIds[0])?.voice ?? "")), show: () => checkMeasure(measure), ask: claudeCanCheck(measure) ? () => askClaude(measure) : undefined })),
    keyNote: () => (project && firstPitch?.keyNote()?.name) || null,
    async packSung() {
      const note = firstPitch?.keyNote(), pipe: Record<string, Uint8Array> = note ? { [PIPE]: new Uint8Array(await (await fetch(note.sound)).arrayBuffer()) } : {};
      return new Blob([await saveProject({ ...source!, original: null, extras: { ...source!.extras, ...pipe } }, music!.xml, music!.analysis)]);
    },
    announce: (words, button, act) => tell(words, false, h("button", { onclick: act }, button)),
    show() { mapSong(false); tab = "sing"; drawPanel(); },
    tracksMade() { learning?.renewed(); },
    showTracks() { mapSong(false); tab = "tracks"; drawPanel(); },
    moreSettings: () => learning?.settings() ?? null,
    changed() {
      settingsEntry.hidden = !singer!.available && !services.chordKinds;
      if (singer!.fault) welcomeChoice.replaceChildren(h("p", { class: "fault", role: "status" }, singer!.fault));
      news();
    },
  }) : null;

  /**
   * Shows news from the singing, which can come every second. The other tabs do not depend on it and stay as they are,
   * because a new panel would close an open list or empty a field that somebody is using.
   */
  function news(): void {
    if (!music || mapping) return;
    let open = false;
    try { open = panel.querySelector("select:open") !== null; } catch { /* This browser cannot tell. */ }
    clearTimeout(newsLater);
    if (open) { newsLater = window.setTimeout(news, 300); return; }
    const before = tab, tabs = tabStrip();
    if (panel.dataset.tab !== before || tab !== before || tab === "sing" || tab === "tracks") { drawPanel(); return; }
    const ids = (strip: Element | null): string => [...strip?.children ?? []].map((x) => x.id).join(), old = panel.querySelector(".tabs");
    if (ids(old) !== ids(tabs)) old?.replaceWith(tabs);
  }
  let newsLater = 0;

  // ---- Learning tracks

  const learning: LearningTab | null = services.learningTracks ? new LearningTab(services.learningTracks, {
    root, attempt,
    song: async () => (source ? { title: title.textContent || source.name, song: await sha256(source.xml) } : null),
    key: () => ({ shown: keyIn(), original: keyIn(0), sung: sungIn() ?? keyIn() }),
    singing: () => tracks?.tracks ?? null,
    course() {
      if (!music) return null;
      // The tracks were made from the singing, where the song has some, so its times fit best.
      const course = tracks ? tracks.perform(music.score) : perform(music.score, bpm, followMarks);
      return {
        notes: course.notes.filter((n) => n.length > 0).map(({ voice, midi, start, length }) => ({ voice, midi, start, length })),
        show(seconds) { const at = music && timeAt(music.performance, placeAt(course, Math.min(seconds, course.duration))); if (at !== null) follow(at); },
      };
    },
    quiet: stopSound,
    making: () => ({ possible: singer?.teaches ?? false, missing: singer?.lacks ?? false, count: singer?.making ?? null }),
    make() { singer?.openTracks(); },
    balance() {
      if (!music || !hasLevels(music.analysis.chords)) return;
      adjuster.open = true;
      tab = "chord";
      if (!chord) { select(music.analysis.chords[chordAt(placeAt(music.performance, position).tick)]); }
      drawPanel();
      toAdjuster();
      panel.querySelector<HTMLElement>("#adjust input")?.focus();
    },
  }) : null;

  // ---- Changes that a person asks an assistant for

  async function openSong(): Promise<OpenSong> {
    for (let last; last !== changing;) { last = changing; await last; }
    if (!project || !music) throw new AssistantProblem("No song is open in Quartet Theory. Ask the person to open one there.");
    const p = project, hash = await sha256(p.xml);
    if (p !== project) return openSong();
    return { code: hash.slice(0, 10), title: title.textContent || p.name, xml: p.xml, voices: p.voices, edits: p.edits, reading: p.reading, score: music.score, analysis: music.analysis, items: music.items, tasks: openTasks(),
      credits: credits(), hasPages: Boolean(pages && p.reading), selected: chord ? { chord, noteId } : null, version: versionOf(p), transposed: shift ? { how: howFar(shift.semitones), from: keyIn(0) } : undefined };
  }

  const VERSION = "assistant/version.json";
  function versionOf(p: Project): MadeVersion | null {
    try { return p.extras[VERSION] ? JSON.parse(new TextDecoder().decode(p.extras[VERSION])) as MadeVersion : null; } catch { return null; }
  }

  /** Something that takes longer than one answer may. The assistant asks again until it is done. */
  let job: { what: "reading" | "singing" | "tracks"; name: string; outcome?: AssistantAnswer; done: Promise<void> } | null = null;
  const HOLD = 40_000;
  function start(what: NonNullable<typeof job>["what"], name: string, work: () => Promise<string>): Promise<AssistantAnswer> {
    const mine: NonNullable<typeof job> = { what, name, done: Promise.resolve() };
    mine.done = work().then((text) => { mine.outcome = { text }; }, (e: unknown) => { mine.outcome = failure(e); });
    job = mine;
    return waited();
  }
  async function waited(): Promise<AssistantAnswer> {
    const mine = job;
    if (!mine) return { text: "The app is not working on anything now." };
    await Promise.race([mine.done, new Promise<void>((r) => { after(HOLD, r); })]);
    if (mine.outcome) { if (job === mine) job = null; return mine.outcome; }
    const how = mine.what === "reading" ? readingWords || "The reader is starting." : `So far: ${singer?.progress ?? ""}.`;
    return { text: `Still ${{ reading: "reading", singing: "singing", tracks: "making the learning tracks of" }[mine.what]} ${mine.name}. ${how} Call wait_for_app to go on waiting.` };
  }
  /** Refuses what would get in the way of the person or of work that is still going on. */
  function free(): void {
    if (job && !job.outcome) throw new AssistantProblem(`Nothing was done, because the app is still busy with ${job.name}. Call wait_for_app first.`);
    if (root.querySelector("dialog[open]:not(.help)")) throw new AssistantProblem("Nothing was done. A window is open in Quartet Theory. Ask the person to finish or close it first.");
  }
  function failure(e: unknown): AssistantAnswer {
    const meant = e instanceof AssistantProblem || e instanceof ReaderProblem || ["SingProblem", "FileProblem"].includes((e as Error).name);
    if (!meant) console.error(e);
    return { failed: true, text: meant ? (e as Error).message : "Something went wrong in Quartet Theory. Read the song again before you try anything else." };
  }

  const wanted = (args: Arguments, name: string): string | undefined => { const v = args[name]; if (v === undefined || v === "") return undefined; if (typeof v !== "string") throw new AssistantProblem(`"${name}" has to be text.`); return v; };
  function files(): SongFiles {
    if (!services.songFiles) throw new AssistantProblem("This copy of Quartet Theory can't open files by itself. Ask the person to open the song.");
    return services.songFiles;
  }

  async function listFolder(args: Arguments): Promise<AssistantAnswer> {
    const { path, folders, files: found } = await files().list(wanted(args, "folder"));
    return { text: [`Folder: ${path}`, `Music (${found.length}):`, ...found.map((f) => `- ${JSON.stringify(f.name)}${f.song ? `, has the song file ${JSON.stringify(f.song)}` : ""}`), `Folders in it: ${folders.map((f) => JSON.stringify(f)).join(", ") || "none"}`].join("\n") };
  }

  async function openFor(args: Arguments): Promise<AssistantAnswer> {
    const path = wanted(args, "path");
    if (!path) throw new AssistantProblem(`"path" is missing.`);
    const part = wanted(args, "pages");
    free();
    if (unsaved && project && args.without_saving !== true) throw new AssistantProblem("Nothing was opened, because the open song has changes that are not saved. Use save_song first. Only when the person says that they may be lost, repeat this with without_saving.");
    const found = await files().read(path), mine = found.name.replace(/\.\w+$/, "") + EXTENSION;
    if (!found.name.toLowerCase().endsWith(EXTENSION) && args.read_again !== true && !part) {
      const { files: beside } = await files().list(found.folder), song = beside.find((f) => f.name === mine);
      if (song) throw new AssistantProblem(`Nothing was opened, because this music was read before and has a song file with its corrections: ${song.name} in the same folder. Open that one, or repeat this with read_again to read the page anew.`);
    }
    readingWords = "";
    const pick: PickSong = async ({ name, songs, pages: { count } }) => {
      if (part) {
        const taken = parsePages(part, count);
        if (!taken) throw new AssistantProblem(`"pages" has to be like "11-13" or "11", and ${name} has ${count} pages.`);
        return { title: "", ...taken };
      }
      const seen = songs.map((s) => `- ${JSON.stringify(s.title)}, pages ${s.first}-${s.last}`).join("\n");
      throw new AssistantProblem(`Nothing was opened, because ${name} is a book with ${count} pages. ${songs.length ? `Songs in it, as far as the app can see:\n${seen}\nChoose` : "The app found no list of its songs. Ask the person for the pages of"} one song, and repeat this with its "pages", such as "11-13". Pages are counted from the start of the file.`);
    };
    pick.any = Boolean(part);
    return start("reading", found.name, async () => {
      if (!(await openNow([new File([found.bytes], found.name)], pick))) throw new AssistantProblem("The person canceled the reading.");
      place = found.name.toLowerCase().endsWith(EXTENSION) ? { folder: found.folder, name: found.name, sha256: found.sha256 } : { folder: found.folder };
      songFile = null;
      return `Opened.${unsaved ? " It was read from the page now and is not saved yet." : ""}\n${aboutSong(await openSong())}`;
    });
  }

  async function saveFor(args: Arguments): Promise<AssistantAnswer> {
    const song = await openSong(), folder = wanted(args, "folder") ?? place?.folder, saving = source!, at = place, own = songFile;
    free();
    if (!folder && own && await own.mayWrite() && await own.there()) {
      await own.write(await packed());
      if (source === saving) unsaved = false;
      return { text: `Saved in ${own.name}, the file that the person chose.\nStill open in this song: ${listDoubts(song)}` };
    }
    if (!folder) throw new AssistantProblem("Nothing was saved. The person opened this song in the app, which doesn't know its folder. Ask in which folder the song file should go, or ask the person to press Save.");
    const same = at?.name && at.sha256 && folder === at.folder ? at : null, data = await saveProject(saving, music!.xml, music!.analysis);
    const saved = await files().write(folder, same?.name ?? saving.name + EXTENSION, data, same?.sha256);
    if (source === saving) { unsaved = false; place = { folder: saved.folder, name: saved.name, sha256: saved.sha256 }; songFile = null; }
    return { text: `Saved as ${saved.path}${same && saved.name !== same.name ? ". The file it was opened from has changed since then, so it was left alone" : ""}.\nStill open in this song: ${listDoubts(song)}` };
  }

  /** What was sung or not sung yet. */
  const sungAsItIs = async (): Promise<boolean> => tracks !== null && tracks.scoreSha256 === await sha256(music!.xml) && sungChange() === null && (vocalSettings().followMarks !== false) === followMarks;
  async function singFor(args: Arguments): Promise<AssistantAnswer> {
    const song = await openSong(), voices: Record<string, string> = {};
    free();
    if (!singer) throw new AssistantProblem("This copy of Quartet Theory can't sing.");
    if (args.voices && typeof args.voices === "object") for (const [who, voice] of Object.entries(args.voices as Record<string, unknown>)) {
      const id = song.voices.find((v) => v.name.toLowerCase() === who.toLowerCase())?.id;
      if (!id || typeof voice !== "string") throw new AssistantProblem(`"voices" gives the name of a voice for tenor, lead, baritone or bass.`);
      voices[id] = voice;
    }
    if (args.again !== true && !Object.keys(voices).length && await sungAsItIs()) return { text: "This song has singing already, and nothing has changed since. Repeat this with again to have it sung anew." };
    const wrong = wrongLengths();
    if (wrong.length) throw new AssistantProblem(`This song can't be sung yet, because lines don't fill their measure: ${wrong.map((i) => `Measure ${music!.score.measures[i.measure!].number}: ${i.reasons[0]}`).join(" ")} Correct them first.`);
    return start("singing", song.title, async () => { const remarks = await singer.singAll(voices); return ["The singing is in the open song. Save it with save_song to keep it.", ...remarks].join("\n"); });
  }
  async function learnFor(): Promise<AssistantAnswer> {
    const song = await openSong();
    free();
    if (!singer || !tracks) throw new AssistantProblem("This song has no singing yet. Use sing_song first.");
    if (!(await sungAsItIs())) throw new AssistantProblem("The singing is older than the last changes, so the learning tracks would be wrong. Use sing_song first.");
    return start("tracks", song.title, async () => { const { folder, count } = await singer.learnAll(); return `${count} learning tracks are ready in ${folder}.`; });
  }

  // ---- Rewritten versions

  const findings = (from: Record<string, [string, string]>): Finding[] => services.voicing?.check(music!.analysis, project!.voices, from) ?? [];

  async function rewriteFor(args: Arguments, name: string): Promise<AssistantAnswer> {
    const song = await openSong();
    free();
    if (!song.version && unsaved) throw new AssistantProblem("Nothing was changed. The new version takes the place of the open song in the window, and that has changes that are not saved. Use save_song first.");
    const plan = await planRewrite(song, args, services.voicing?.ranges(song.analysis) ?? {}), old = project!, settings = old.extras[SETTINGS];
    // A note stays where it was as long as its measure is still there.
    const written = readNotes(old.extras[NOTES]).filter((n) => !n.measureId || plan.score.measures.some((m) => m.id === n.measureId)), ownNotes: Project["extras"] = written.length ? { [NOTES]: writeNotes(written) } : {};
    for (const name of [PLAN, OWN_CHANGES, SONG_NOTES]) if (old.extras[name]) ownNotes[name] = old.extras[name];
    // The balance of a chord stays only where its measure has the same notes as before.
    const inMeasure = (score: Score, id: string): string => { const at = score.measures.findIndex((m) => m.id === id); return at < 0 ? "" : JSON.stringify(score.notes.filter((n) => n.measure === at).map((n) => [n.voice, n.start - score.measures[at].start, n.length / score.ticksPerQuarter, n.pitch])); };
    const hand = readByHand(old.extras[BALANCE]).filter((x) => { const was = inMeasure(song.score, x.measureId); return was && was === inMeasure(plan.score, x.measureId); });
    if (hand.length) ownNotes[BALANCE] = writeByHand(hand);
    const kept: Project["extras"] = settings && plan.score.measures.length === song.score.measures.length ? { [SETTINGS]: settings, ...ownNotes } : ownNotes;
    const next: Project = { name: song.version ? old.name : `${old.name} (${plan.version.name})`, xml: plan.xml, reading: plan.reading, voices: old.voices, edits: plan.edits, original: null, notes: [],
      extras: { ...kept, [VERSION]: new TextEncoder().encode(`${JSON.stringify(plan.version, null, 1)}\n`) } };
    const before = { project: source!, place, songFile, unsaved, made: next };
    await show(next, true);
    past.push(before);
    if (!song.version) [place, songFile] = [place && { folder: place.folder }, null]; // the first song's file is not this one's
    const now = await openSong(), first = now.score.measures.findIndex((m) => plan.touched.has(m.id));
    if (first >= 0) showPlace([], first, true);
    tell(`${name} ${song.version ? "changed this version" : `made a new version, “${plan.version.name}”`}: ${plan.reason}${song.version ? "" : " The song it was made from is unchanged."}`, false, h("button", { onclick: () => void attempt(async () => { await stepBack(); }) }, "Undo"));
    const near = new Set(now.score.measures.filter((_, i, all) => [i - 1, i, i + 1].some((k) => all[k] && plan.touched.has(all[k].id))).map((m) => m.id));
    return { text: [`${song.version ? "Changed" : `Made a new version called ${now.title}. The song it was made from is unchanged`}. The new song code is ${now.code}. The code of this change is v${plan.version.changes.length}. It is not saved yet.`, ...plan.said.map((x) => `- ${x}`),
      `Order of singing: measures ${orderInWords(now.score)}`, services.voicing && voicingInWords(now.score, findings(plan.version.madeFrom.ranges), near), "Read the passage once more with read_measures, because measure numbers and note ids can be new."].filter(Boolean).join("\n") };
  }

  /** Goes back to before the last rewriting. */
  async function stepBack(): Promise<void> {
    const last = past.at(-1);
    if (!last || !source || source.xml !== last.made.xml) throw new ReaderProblem("There is no rewriting to undo here. The song that this version was made from is still in its own file.");
    if (JSON.stringify(source.edits) !== JSON.stringify(last.made.edits)) throw new ReaderProblem("Corrections were made after the rewriting. Undo those first.");
    const rest = past.slice(0, -1);
    await show(last.project, last.unsaved);
    [past, place, songFile] = [rest, last.place, last.songFile];
    tell("The rewriting is undone.");
  }

  /** Changes the song for an assistant, unless the person is in the middle of something that would lose or undo it. */
  async function changeFor(edits: Edit[]): Promise<OpenSong> {
    free();
    await change(edits);
    drawPanel();
    return openSong();
  }

  function takeBackNow(c: Change): void {
    void attempt(async () => {
      let edits;
      try { edits = takeBack(await openSong(), c); } catch (e) { if (e instanceof AssistantProblem) throw new ReaderProblem(e.message); throw e; }
      await change(edits);
      tell("The change is undone.");
    });
  }

  async function assist(tool: string, args: Arguments, name: string): Promise<AssistantAnswer> {
    try {
      switch (tool) {
        case "list_folder": return await listFolder(args);
        case "open_song": return await openFor(args);
        case "wait_for_app": return await waited();
        case "barbershop_guide": return { text: GUIDE.guide.join("\n\n") };
      }
      if (job?.what === "reading" && !job.outcome) throw new AssistantProblem(`The app is still reading ${job.name}. Call wait_for_app first.`);
      const song = await openSong();
      switch (tool) {
        case "save_song": return await saveFor(args);
        case "sing_song": return await singFor(args);
        case "make_learning_tracks": return await learnFor();
        case "rewrite_song": return await rewriteFor(args, name);
        case "check_voicing": {
          if (!services.voicing) throw new AssistantProblem("This copy of Quartet Theory can't check that.");
          const range = args.from === undefined ? null : new Set(rangeIn(song.score, args, 1000).map((i) => song.score.measures[i].id));
          return { text: voicingInWords(song.score, findings(song.version?.madeFrom.ranges ?? {}), range) };
        }
        case "confirm_notes": {
          const edits = planConfirm(song, args, name, (m) => seen.has(m)), now = await changeFor(edits);
          return { text: `Recorded. ${now.tasks.length ? `${now.tasks.length} doubtful places are left.` : "No doubtful place is left."}` };
        }
        case "get_song": return { text: aboutSong(song) };
        case "read_measures": return { text: readMeasures(song, rangeIn(song.score, args, 16)) };
        case "explain_chord": return { text: explainChord(song, args) };
        case "list_doubts": return { text: listDoubts(song) };
        case "list_changes": return { text: listChanges(song) };
        case "show_page": return await showPage(song, rangeIn(song.score, args, 8));
        case "change_song": {
          const plan = planChanges(song, args, name, services.chordNames?.known ?? (() => false)), now = await changeFor(plan.edits), made = changesBy(now.edits).find((c) => c.name === plan.name)!;
          const measure = measureWith(made.edits), ids = made.edits.flatMap((e) => (e.noteId ? [e.noteId] : []));
          showPlace(ids, measure, true);
          tell(`${name} changed ${measure < 0 ? "the song" : `measure ${now.score.measures[measure].number}${new Set(made.edits.map((e) => whereIs([e]))).size > 1 ? " and others" : ""}`}: ${made.edits[0].reason}`, false, h("button", { onclick: () => takeBackNow(made) }, "Undo"));
          return { text: `Changed. The code of this change is ${plan.name}. The person can see it in the app and still has to save the file.\n${afterwards(now, made.edits)}` };
        }
        case "undo_change": {
          if (typeof args.change === "string" && /^v\d+$/.test(args.change)) {
            free();
            if (args.song !== song.code) throw new AssistantProblem("Another song is open now. Call get_song, and ask the person if they meant this one.");
            if (args.change !== `v${song.version?.changes.length}`) throw new AssistantProblem("Only the last rewriting can be undone, and then the one before it.");
            await stepBack();
            const now = await openSong();
            return { text: `Undone.\n${aboutSong(now)}` };
          }
          const { edits, change: c } = planUndo(song, args), now = await changeFor(edits);
          tell(`${name} undid a change: ${c.edits[0].reason ?? ""}`);
          return { text: `Undone.\n${afterwards(now, c.edits).replace(/^- /gm, "- taken back: ")}` };
        }
        default: throw new AssistantProblem(`This version of Quartet Theory has no tool called ${tool}.`);
      }
    } catch (e) { return failure(e); }
  }

  /** Claude's own limit for one answer is about a million letters. */
  const PICTURES_MOST = 700_000;
  async function showPage(song: OpenSong, measures: number[]): Promise<AssistantAnswer> {
    const places = song.hasPages ? placesOf(song, measures) : [];
    if (!places.length) throw new AssistantProblem(song.hasPages ? "The app does not know where these measures are on the page." : "This project does not hold the original page. Only the person can compare it with the paper.");
    const pictures: string[] = [], shown: string[] = [], left: string[] = [];
    let size = 0;
    for (const p of places) {
      const picture = (await pages!.crop(p.page, around(p.boxes), [])).toDataURL("image/jpeg", 0.8);
      if (size + picture.length > PICTURES_MOST) { left.push(...p.measures); continue; }
      size += picture.length;
      for (const i of measures) if (p.measures.includes(song.score.measures[i].number)) seen.add(i);
      pictures.push(picture);
      shown.push(`Picture ${pictures.length}: page ${p.page}, measures ${p.measures.join(", ")}. Neighboring measures can be in it too.`);
    }
    return { text: [...shown, left.length && `Too large for one answer, so ask again for: ${left.join(", ")}.`].filter(Boolean).join("\n"), pictures };
  }

  // ---- Saving

  /** Whether the file was saved, as far as anyone can tell. */
  async function put(name: string, data: string | Uint8Array<ArrayBuffer>, type: string): Promise<boolean> {
    const blob = new Blob([data], { type });
    if (services.save) return services.save(name, blob);
    const url = URL.createObjectURL(blob);
    h("a", { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }
  const packed = async (): Promise<Blob> => new Blob([await saveProject(source!, music!.xml, music!.analysis)], { type: "application/zip" });
  /** Saves the whole song in the file it came from. Without one, or when `anew` is set, the person chooses a folder and a name. */
  async function save(anew = false): Promise<void> {
    if (!project || savingNow) return;
    savingNow = true;
    try { await attempt(() => saveSong(anew)); } finally { savingNow = false; }
  }
  async function saveSong(anew: boolean): Promise<void> {
    const saving = source!, { extras } = saving, windows = services.songFileWindows, at = place;
    /** Whether nothing was changed while the file was written. */
    const asSaved = (): boolean => source === saving && saving.extras === extras;
    if (!windows) {
      if (await put(saving.name + EXTENSION, new Uint8Array(await (await packed()).arrayBuffer()), "application/zip") && asSaved()) unsaved = false;
      return;
    }
    if (!anew && at?.name && at.sha256) { // the assistant opened it, and the app's program knows where it is
      const saved = await files().write(at.folder, at.name, new Uint8Array(await (await packed()).arrayBuffer()), at.sha256);
      if (asSaved()) unsaved = false;
      if (source?.xml === saving.xml) place = { folder: saved.folder, name: saved.name, sha256: saved.sha256 };
      tell(saved.name === at.name ? `Saved in ${saved.name}.` : `Another program changed ${at.name}, so this was saved beside it as ${saved.name}.`);
      return;
    }
    let to = anew ? null : songFile;
    if (to && !(await to.there())) to = null; // it was moved, renamed or deleted
    if (to && !(await to.askToWrite())) { tell(`Nothing was saved, because the app may not change ${to.name}. Press Save again and allow it, or use Save as.`, true); return; }
    // Browsers only show the window right after a click, so the song is packed while it is open.
    const data = packed();
    data.catch(() => {});
    to ??= await windows.saveAs(saving.name + EXTENSION);
    if (!to) return;
    try { await to.write(await data); } catch (e) { console.error(e); tell(`${to.name} could not be saved there. Use Save as to choose another folder or name.`, true); return; }
    if (asSaved()) unsaved = false;
    if (to !== songFile && source?.xml === saving.xml) { // still the same song, also when it was changed meanwhile
      [songFile, place] = [to, null];
      source.name = project!.name = to.name.replace(/\.barbershop$/i, "");
      paint();
    }
    tell(`Saved in ${to.name}.`);
  }
  async function saveOriginal(): Promise<void> {
    const { annotateOriginal } = await import("./pdf.ts");
    // The pages cannot be transposed, so what is written on them is in their key too.
    const { analysis, marks: { labels, degrees } } = ownMusic!, levels = drawn().levels;
    await put(`${project!.name} with chords${shift ? " (original key)" : ""}.pdf`, await annotateOriginal(project!.original!, project!.reading as Reading, analysis.chords, labels, degrees, levels, drawn().melody, async (n) => { const c = await pages?.page(n, 1700); return c ? c.getContext("2d")!.getImageData(0, 0, c.width, c.height) : null; }), "application/pdf");
  }
  async function saveMap(): Promise<void> {
    const paper = await askPaper(root);
    if (!paper) return;
    const sheet = { title: title.textContent || project!.name, credits: subtitle.textContent ?? "", song: melodyNow(), plan: planNow(), chords: songMap.showsChords ? chordsNow()! : undefined };
    await put(`${nameInKey()} song map.pdf`, await mapPdf(sheet, paper), "application/pdf");
  }
  /** What the person says about changes they made on purpose, kept with the song as they typed it. */
  const OWN_CHANGES = "viewer/changes.txt";
  /** Asks what the clean copy shows beside the notes, always beginning with the same choices, and what the person changed on purpose. Gives null when they cancel. */
  function askClean(): Promise<{ names: boolean; numbers: boolean; balance: boolean; melody: boolean; own: string } | null> {
    return new Promise((resolve) => {
      const box = (id: string, checked: boolean): HTMLInputElement => h("input", { type: "checkbox", id: `clean-${id}`, checked });
      const names = box("names", true), numbers = box("numbers", true), balance = box("balance", false), melody = box("melody", true);
      const own = h("textarea", { id: "clean-own", rows: 3, maxlength: 4000, "aria-describedby": "clean-own-about" });
      own.value = new TextDecoder().decode(source!.extras[OWN_CHANGES]);
      const choice = (input: HTMLInputElement, name: string, about: string): HTMLElement => h("label", { class: "tick" }, input, h("span", {}, h("strong", {}, name), h("small", {}, about)));
      const dialog = h("dialog", { class: "ask", "aria-labelledby": "clean-title" }, h("h2", { id: "clean-title" }, "What should the clean copy show?"),
        h("form", { method: "dialog" }, choice(names, "Chord names", "Above the music"), choice(numbers, "Chord positions", "The number beside each note, such as 1 for the root"),
          choice(balance, "Balance", "Colors behind the notes for how loud to sing them"), choice(melody, "Melody line", "A yellow line that follows the melody from singer to singer"),
          h("label", { class: "field", for: "clean-own" }, "Changes you made on purpose (optional)", own),
          h("p", { class: "hint", id: "clean-own-about" }, "The PDF lists them under “Quartet Theory additions”. Start a new line for each one. They are kept with the song."),
          h("div", { class: "row end" }, h("button", { class: "plain" }, "Cancel"), h("button", { class: "strong", value: "save", autofocus: true }, "Export PDF"))));
      dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "save" ? { names: names.checked, numbers: numbers.checked, balance: balance.checked, melody: melody.checked, own: own.value.trim() } : null); });
      root.append(dialog);
      dialog.showModal();
    });
  }
  async function saveClean(): Promise<void> {
    const show = await askClean();
    if (!show) return;
    const { [OWN_CHANGES]: was, ...others } = source!.extras;
    if (show.own !== new TextDecoder().decode(was)) {
      keepExtras(show.own ? { ...others, [OWN_CHANGES]: new TextEncoder().encode(show.own) } : others);
      unsaved = true;
    }
    const all = drawn(), marks: Marks = { ...all, labels: show.names ? all.labels : [], degrees: show.numbers ? all.degrees : new Map(), levels: show.balance ? levelsOf(music!.analysis.chords) : undefined, melody: show.melody ? melodyLine() : undefined };
    const { cleanCopy } = await import("./pdf.ts"), name = title.textContent ?? "", { reading, edits, xml } = project!, sheets = pages;
    const words = [...new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("lyric > text")].map((t) => t.textContent ?? "");
    const signs = [...new DOMParser().parseFromString(music!.xml, "text/xml").querySelectorAll("direction-type > words")].map((t) => t.textContent ?? "");
    const asked = askedFor({ edits, score: music!.score, voices: project!.voices, version: versionOf(project!) }).map(({ reason, steps }) => {
      const what = steps.join("; "), why = reason.trim().replace(/[^.!?]$/, "$&.");
      return pretty2([why, what && `${what[0].toUpperCase()}${what.slice(1)}`].filter(Boolean).join(" ")).replace(/[^.!?]$/, "$&.");
    });
    const changes = [...asked, ...show.own.split("\n").map((w) => w.trim()).filter(Boolean)];
    const logo = `data:image/svg+xml;base64,${btoa(await (await fetch(logoUrl)).text())}`;
    await put(`${nameInKey()} clean copy.pdf`, await cleanCopy({ xml: music!.inView, title: name, printed: sortPrinted(credits(), name, spansOf(reading), new Set(words), signs), marks, notes: readBlocks(new TextDecoder().decode(source!.extras[SONG_NOTES])), room: show.names || show.numbers ? all.labels : [], moved: shift ? `Transposed from ${keyIn(0)} to ${keyIn()}` : "", changes, logo,
      original: sheets && reading ? { picture: (n) => sheets.page(n, 2550), shape: (n) => sheets.shape(n), scanned: reading.source.kind !== "engraved-pdf" } : undefined }), "application/pdf");
  }

  // ---- The start screen

  const version = help && h("p", { class: "hint" }, `${versionLine(services.versions![0])}. `, h("button", { class: "link", onclick: help.whatsNew }, "What's new"), " · ", h("button", { class: "link", onclick: help.guide }, "User guide"));

  const falling = ["D", "G", "C", "F"].map((root, i) => ({ id: `w${i}`, name: i < 3 ? `${root}7` : root, root, fifthsFromC: 2 - i, keyIndex: 0 }) as Chord);
  const picture = h("div", { class: "circle", "aria-hidden": "true", inert: true });
  picture.innerHTML = circleSvg({ keys: [{ tonic: "F", mode: "major", fifthsFromC: -1 }], chords: falling } as Analysis, falling[3], null);
  const viewWay = (value: string, name: string, about: string): HTMLElement => h("label", { for: `view-${value}` }, h("input", { type: "radio", name: "view", id: `view-${value}`, value, checked: value === "full", onchange: () => setSimple(value === "simple") }), h("strong", {}, name), h("span", {}, about));
  const viewChoice = h("fieldset", { class: "view-choice" }, h("legend", {}, "How much do you want to see?"),
    viewWay("full", "Everything", "Study, correct and shape a song"), viewWay("simple", "Simple view", "Learn my part: first note, chords and practice"));
  try { switched = localStorage.getItem("barbershop.full") !== null; } catch { /* Then the menu has it. */ }
  if (kept("full")) paintMode(); else setSimple(true);
  welcome.append(
    h("div", { class: "intro" }, h("h2", {}, "See and hear every chord"), h("p", {}, "Open a song to see its chords named, hear how each one is built, and follow the harmony around the circle of fifths."),
      viewChoice, h("div", { class: "row" }, h("button", { class: "strong", onclick: openWindow }, "Open a song"), h("a", { class: "plain", href: FREE_MUSIC, target: "_blank", rel: "noopener" }, "Find free barbershop music")),
      h("p", { class: "hint" }, `Opens ${services.readPages ? "PDFs, scanned pages, " : ""}saved projects and MusicXML. You can also drop files here.`), welcomeChoice, version), picture,
  );
  root.addEventListener("dragover", (e) => { e.preventDefault(); root.classList.add("dropping"); });
  root.addEventListener("dragleave", (e) => { if (!root.contains(e.relatedTarget as Node | null)) root.classList.remove("dropping"); });
  root.addEventListener("drop", (e) => { e.preventDefault(); root.classList.remove("dropping"); 
    const items = e.dataTransfer?.items, windows = services.songFileWindows, files = [...(e.dataTransfer?.files ?? [])];
    if (learning && singer?.available && files.length && files.every((f) => isSound(f.name))) {
      if (!music) { tell("Open the song first. Then drop its learning tracks here."); return; }
      if (mapping) mapSong(false);
      tab = "tracks";
      drawPanel();
      void learning.bring(files);
      return;
    }
    if (items?.length && windows) void attempt(async () => { const found = await windows.dropped(items); await open(found.files, found.song); });
    else void open(files);
  });
  addEventListener("keydown", (e) => {
    if (!(onMac ? e.metaKey : e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault(); // a browser would save its page
    if (!e.repeat && !root.querySelector("dialog[open]")) void save(e.shiftKey);
  });
  addEventListener("beforeunload", (e) => { if (unsaved) e.preventDefault(); });

  let width = 0, pause = 0;
  new ResizeObserver(() => { if (sheet.clientWidth !== width) { width = sheet.clientWidth; clearTimeout(pause); pause = window.setTimeout(() => void drawScore(), 150); sayWidth(); } }).observe(sheet);
  wakeVoices();
  return { open, assist };
}
