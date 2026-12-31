# Viewer

Draws the score with chord names and note numbers, plays it, explains each chord, and lets a person settle doubtful notes.
It works out no music theory: names, numbers and moves come from `analysis.json`, through a function that the host passes in.
`app/` shows how to mount it.

```sh
npm install
npm test
npm run typecheck
```

## What it opens

- A saved project (`.barbershop`), which is a zip file.
- The reader's `score.musicxml` and `reading.json`, together with the original PDF.
- Any MusicXML file, also compressed.
- A PDF or a picture of a page, when the host passes in `readPages`. `app/` connects that to the reader service.

## What it saves

Save writes to the song file that is open, and Save as to a new one, when the host passes in `songFileWindows`. Without it, saving always downloads a new file. The other formats are under Export.

| File | Contents |
| --- | --- |
| Project | `score.musicxml` as the reader wrote it, `reading.json`, `corrections.json`, `original.pdf` (or `.png`, `.jpg`), and the corrected score with its analysis in `corrected/`. Entries from other programs are kept |
| Original pages with chords | The original PDF with names and numbers written on it. Nothing printed is moved, covered or removed |
| Clean new copy | The app asks first whether to show chord names, chord positions, balance and the melody line. The music is drawn again, in the key that the song is transposed to, with everything printed around it on any page. Text of a scan is shown as a picture, because it can be misread. Then a list of what the app added, what the person asked Claude to change and what they describe themselves, and half a page of lines for notes by hand |
| MusicXML and MIDI | The corrected score, transposed in the same way. MIDI has one track for each part, with the words |

`corrections.json` and `reading.json` describe the original score, and `corrected/analysis.json` describes the corrected one.
Each file names its score by hash.

## How it is put together

| File | Job |
| --- | --- |
| `ui.ts` | The screen. Rebuilds everything after a correction |
| `score.ts`, `performance.ts` | Read the score and time the notes |
| `adjust.ts` | The balance that a person sets, for one chord or for a kind of chord |
| `signs.ts` | Repeats, segno and coda, tempo and loudness: what is printed and what it does. Follows `contract/performance.json` |
| `edits.ts`, `relay.ts` | Apply corrections. `relay.ts` lays a measure out again when a note is added or changes singer |
| `details.ts` | The window for the title, arranger, key, tempo and swing, and the edits that it makes |
| `swing.ts` | The swing page of that window: the slider, the picture and the pattern to try |
| `songnotes.ts` | The box for a person's notes about the song, and the text they are kept as |
| `signature.ts` | Puts right a misread key signature and the notes under it, by the rules in `contract/README.md` |
| `transpose.ts` | Moves the song to the key that a person chose, and corrections back to the key of the page. `ui.ts` holds the song in both keys, and everything on the screen uses the chosen one |
| `review.ts` | Lists what is worth checking, and records decisions |
| `printed.ts` | Sorts the text around the music for the clean copy, and puts credits right that a reader before 0.9 mixed up |
| `parts.ts` | Leaves hidden parts, and staves without a visible part, out of the drawn music. The song keeps them |
| `shared.ts` | Whose words a singer without words of their own sings in a measure, one line of words for all, and which lines somebody wrote twice |
| `spelling.ts` | The spell check of the sung words, for the Check tab. The host passes in the words as `wordList` |
| `engrave.ts`, `circle.ts` | Draw the score and the circle of fifths |
| `check.ts` | The dialogs of the optional AI check, shown when the host passes in `checkPages` |
| `player.ts` | Sampled sound, and the sung tracks |
| `tracks.ts` | Where each note is in the sung tracks that `vocals/` adds to a project |
| `sing.ts` | The optional steps for Synthesizer V, shown when the host passes in `singSongs`, its service has found Synthesizer V and the person has not switched them off |
| `first.ts`, `pipe.ts` | The "First pitch" tab and its pitch pipe, shown when the host passes in `firstPitch` |
| `notes.ts` | The "Notes" tab: range and landmarks of each part, shown when the host passes in `partNotes`, and the notes people write, kept in `viewer/notes.json` |
| `plan.ts`, `map.ts` | The song map: `plan.ts` holds the line, the sections and the notes, kept in `viewer/plan.json`, `map.ts` draws them, `tension.ts` works out the line for how dissonant the chords are, with ratings passed in by the host, and `mappdf.ts` puts the whole map on one page. `songForm`, passed in by the host, suggests the sections |
| `wheel.ts` | The emotion wheel, which finds a word for a note of the song map |
| `moment.ts` | What is sung at one moment: the words, and the place on the original page. It lights up during playback |
| `learning.ts`, `deck.ts` | The "Learning tracks" tab with its player and mixer, shown when the host passes in `learningTracks` and its service answers |
| `voice.ts`, `cut.ts`, `speech.ts` | The spoken explanation |
| `pdf.ts`, `midi.ts`, `project.ts`, `pages.ts` | Files in and out |

## The voice

"Explain aloud" plays recordings of the Kokoro voice "Heart". Making speech in the browser took longer than saying it, so
`tools/voice` recorded every phrase that an explanation can hold, and `cut.ts` finds the longest phrases that make up a sentence.
A sentence with a word that was never recorded is read by the computer's own voice.
`app/test/voice.test.ts` fails when the analyzer says something new. Add it to `tools/voice/phrases.mjs`, then run
`npm install && npm run record` there. A full recording takes about 40 minutes. `ONLY` takes a pattern and
`OUT` another folder, to record a few new phrases and add them to the index under new file numbers.

## The pitch pipe

`assets/pipe/` holds one recording for each note of an E-to-E pipe, named by MIDI number, `64.mp3` to `76.mp3`. They were recorded
for this project. `tools/make_pipe.py` made them, and also corrects the tuning. The pipe takes the octave that the recordings cover
best, and a note without a recording is made from the nearest one.

## Sung tracks

A project with `vocals/tracks/` gets a fourth sound, "Sung tracks". All tracks run on one clock at their own tempo, and a click
on a note plays that singer's syllable. With "Balance" off under "Hear", the balance is taken out of the singing again.

Sung tracks play at any tempo of the slider with the pitch unchanged. `src/slow.ts` decides where every sound goes: beats stay
even, vowels change their length and consonants do not. `src/stretch.ts` makes the slower singing in pieces of about 9 seconds, shortly
before they are heard, with the Rubber Band Library as `assets/slow.wasm`. `slow/build.sh` makes that file from the source code beside it.

## The melody

The analyzer says who has the melody. `src/melody.ts` turns that into the notes that the yellow line goes through, which `engrave.ts` draws
behind the music and `pdf.ts` on the original pages. A person can give a passage to another part in the Chord tab. That is a `melody` edit
and changes no note. The song map takes the same melody.

## Limits

- Chord names can be changed only when the host passes in `chordNames`, the names that the analyzer knows.
- Two singers can exchange notes only when both notes start together and last equally long.
- A fermata is held 1.8 times as long as written, and the notes under it are not shaped in any other way.
- What "rit.", "freely" or "f" do in numbers is an estimate, in `contract/performance.json`. "Marks" switches it off.

## Made with

[Verovio](https://www.verovio.org) (LGPL-3.0), [pdf.js](https://mozilla.github.io/pdf.js/) (Apache-2.0),
[pdf-lib](https://github.com/cantoo-scribe/pdf-lib), [jsPDF](https://github.com/parallax/jsPDF),
[svg2pdf.js](https://github.com/yWorks/svg2pdf.js) and [fflate](https://github.com/101arrowz/fflate) (MIT).
Singing at another tempo: [Rubber Band Library](https://breakfastquay.com/rubberband/) (GPL-2.0 or later).
Voice: recorded with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0).
Sounds: [FluidR3_GM](https://github.com/gleitz/midi-js-soundfonts), CC BY 3.0, made louder and shorter. Font: a
renamed subset of [Source Sans 3](https://github.com/adobe-fonts/source-sans) with the ♭ and ♯ of [Andika](https://software.sil.org/andika/), SIL Open Font License.

The app comes without a song. The one for the tests, `app/test/aura-lee.barbershop`, is Aura Lee (George R. Poulton, 1861, public domain) in a setting written for this project. The page
was made to look scanned and then read by `reader/`, so its doubtful notes and its mistakes are real ones.
