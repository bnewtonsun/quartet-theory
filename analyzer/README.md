# Chord analyzer

Reads `score.musicxml` and writes `analysis.json`: the key, the name of every chord, each singer's place in it, what the
chord does in the key, where it moves on the circle of fifths, named progressions, and how loud each note should be. It never changes a note.
`voicing.ts` also lists what a barbershop arranger would look at twice, such as notes out of range, crossed parts and incomplete chords, for songs that were rewritten.

```sh
npm install
npm run analyze -- ../contract/sample --print   # show the result; leave out --print to write analysis.json
npm test
npm run typecheck
```

In the browser: `import { analyze } from "@barbershop-chords/analyzer"`, then `await analyze(xml, reading.voices, edits, reading.notes)`.
It needs no server, and Node 22.18 or later runs the TypeScript directly.

## How it decides

1. `slices.ts` cuts the score wherever a note starts or stops, and notes how each voice moves (passing, neighbor, held over).
   There is one entry for each of these moments, so every note has a number. A chord held with no new note is one entry.
2. `harmony.ts` scores each chord in `vocabulary.ts` against each moment, then finds the best sequence of chords and keys
   for the whole piece. Context settles chords that share their notes: C Eb G A is F9 before Bb, but Cm6 before G.
   Singers name a chord by every note in it, so a name that covers all the sung notes is preferred: C E A over C is C6.
   A diminished seventh is named for the chord it rises to, or else for its bass.
3. `keys.ts`, `function.ts` and `progressions.ts` name the key or mode, the role of each chord and the runs of chords.
4. `suspects.ts` lists notes where one slip in reading would explain an odd chord. It does so only for notes that the reader
   doubts, because arrangers write odd chords on purpose. Without a reading, it passes over known chords and passing notes. `repeats.ts` lists measures that match
   except for a sharp, flat or natural, which catches misprints that still make a sensible chord.

A root is spelled the way the arranger printed it when all the notes agree. Otherwise the spelling shows where the chord
is going, and failing that it is the usual one for the key.

`confidence` compares the best reading of the whole piece with the best one that names this chord differently. It is about
the theory only and takes the notes as correct. It answers one question: could this be
another chord? So these do not lower it:

- another chord on the same root, such as C beside C7
- another name for the same three or more notes, such as Cm6 for F9 without its root. The next chord decides which name is
  shown, and the others stay in `alternatives` with their own share
- F#dim beside D7, which is the same chord without its root
- "no chord", which gets a share when notes pass by over a held bass

One voice that arrives up to half a beat late makes no chord of its own.
 The app shows a name below 80% in orange with a question mark, apart from any doubt about the notes.

## The first pitch

`firstPitch(analysis, voices, key?)` says how each singer finds the first note from the key note: the interval and the scale from the
key note where a man in that part hums it (`COMFORT`, our estimate) and from the next octave, the first chord built up from its root, and the way back from the first plain chord on the key note.
In minor keys the key note is "la". It reads only the finished analysis, so nothing is added to `analysis.json`.

## Names given by a person

For a song that was moved to another key, a fifth argument gives the root of each chord, so that the names move with the notes.

`analyze(xml, voices, edits)` takes the edits from `corrections.json`. It uses the chords and keys they name as given, with
a confidence of 1, and works out the rest around them. `xml` must already contain any changes to notes.

- A named chord also steers its neighbors. Its `alternatives` show what the analyzer would have said.
- A named key replaces the one heard at that place. It holds until the next named key, or the next change of key that the
  analyzer hears by itself. Other keys stay as they were.
- The later of two names wins, but the AI check never overrides a person.
- A name that is not in the vocabulary stops the analysis with a `CorrectionError`, which has the `editId` and a sentence to
  show. To avoid that, check names with `isChordName` before saving them, or offer the endings in `CHORD_TYPES`.

## How loud each note should be

`balance.ts` gives every note a `level`, in decibels below the loudest note of its chord, and says why in `balance`.

| Rule | Decibels (our estimate) | Source |
| --- | --- | --- |
| Roots lead | 0 | Judging guide, directors' manual |
| Fifths lead too, a little under the root | -1 | The guide names both and does not rank them. The ranking is this project's choice |
| Thirds, sixths, sevenths and ninths are softer | -3 | Judging guide |
| A half-diminished chord leads with its perfect fifth, which runs from the flat third to the flat seventh | 0 | Judging guide |
| Diminished and augmented chords are even | 0 | Judging guide, for diminished sevenths and augmented chords. Extending it to the plain diminished chord is our choice |
| The melody is always clear | +2, and never under a harmony note | Both ask for a clear melody |
| Lower parts are fuller, so the lowest harmony note gets more | +1 | Directors' manual |
| A harmony note above the melody is lighter | -2 | Baritone guide. Using it for every part is our choice |
| Notes outside the chord are as soft as a third | -3 | Our choice |

- Sources: the Barbershop Harmony Society's [Singing category description](https://files.barbershop.org/PDFs/Contests-Judging/CJBook-07-SNG-Cat-Description1.pdf) (2018, "Volume relationships") and [directors' manual](https://www.barbershop.org/files/documents/education/4053%20Directing%20a%20BBS.pdf) (chapter 9), and a [baritone guide](https://members.northwestsound.org/system/files/attachments/429/How%20to%20be%20a%20great%20baritone.pdf).
- The note-by-note advice is in the 2018 edition. The handbook of August 2025 (version 17, Singing II.C.3) keeps only the principle behind it: the melody comes first, consonant
  intervals predominate over less consonant ones, and low notes need more energy. For ninths and chords with a missing note, the 2018 edition wants the root or the fifth to lead and the rest even, as here.
- The guide says nothing about suspended chords, the plain diminished chord, or sevenths with a flat or raised fifth. Those levels follow the table's general rules and are our choice.
- **No source gives amounts.** They say "louder" and "somewhat softer". The decibels are in one table, `LEVELS`, so they are easy to
  change after listening.
- A person can put their own numbers in place of the first six rows for one kind of chord (`Rule`), and can switch off the rows about
  the melody, the lowest note and the notes above the melody. `levelsBy` works out a chord by such a rule.
- Not everyone agrees with the method. [One barbershop coach](https://helpingyouharmonise.com/balancingchords) argues that singers
  should balance by listening and not by adjusting volumes.
- The levels follow the singer who has the melody, as found below. Where that is wrong, so are the levels.

## Who has the melody

`melody.ts` says who has the melody at each moment. The first of these that says something counts:

1. A person, with a `melody` edit in `corrections.json`.
2. A dashed line on the page, which the reader reports as `melodyLines`. The Barbershop Harmony Society's notation manual (B.11)
   has arrangers draw one where the melody goes to another part. Without a line back, the handover lasts to the end of the words, or
   to the end of the song in its last 8 measures.
3. The notes and words. Another part gets the melody when it moves alone, or sings the words while the lead rests, holds a note or
   sings a syllable such as "doo".
4. Otherwise the lead has it.

Without the dashed lines, step 3 found 39 of 54 measures in which another part has the melody, with 6 false alarms in 2,060 measures of
the lead. The points were tuned on these same songs, and most of the right answers were judged by an AI from the page, so expect less on
new songs. Where all four sing the same words in the same rhythm, it nearly always misses the handover: of 9 full measures that dashed
lines give to another part, a longer version with a trained classifier found 2.

## Landmarks of a part

`form.ts` suggests how a song divides into sections, and gives the same letter to those with the same melody. It works on the melody in
the order of singing, without chords. It finds ABAC in "Let Me Call You Sweetheart" and AABA in "Aura Lee", but a melody that the
arranger varied much gets a new letter. There is no answer key for it yet, so it stays a suggestion that people change.

`landmarks.ts` gives each singer's range and the places worth knowing before singing them: larger steps while the chord changes,
tritones, one note sung eight times or more in a row, the first note in a new key, and notes a half step from another
singer's. Each has a `message` that says what happens and a `why`, and a `tip` that
follows published advice, named beside each tip in the file. The top of the file names the sources and
the weights. The sources say what matters but not how much, so the weights are our estimate. Whatever rests on a doubtful note is
left out, and the messages never say that a place is hard.

## Where the rules come from

- The chord list and its order of consonance: Barbershop Harmony Society, [Contest and Judging Handbook](https://files.barbershop.org/PDFs/Contests-Judging/Contest-and-Judging-Handbook_v17.0.pdf), Musicality category, III.A.8 (version 17, August 2025). All its chords are here. The two ninths it lists, without the root and without the fifth, are one type.
  Newer arrangements use more, so these are added: suspended, thirteenth, major and minor ninth, six-nine, minor with an added ninth, minor with a major seventh, and sevenths with a flat or raised ninth.
  Their low `prior` keeps the names of other chords as they were. A suspended second has the notes of a suspended fourth on its fifth, so it gets its own name only from a person.
- Rootless ninths, doubling, and secondary dominants: Carole Prietto, [Arranging Barbershop Harmony](https://sweetadelines.co.nz/sites/sweetadelines.co.nz/files/Arranging/prietto_arranging_barbershop_2nd_ed_20230704%20(2).pdf), and Nancy Bergman, [Hurdling the Hazards of the Beginning Arranger](https://singunited.org/sites/default/files/2019-01/Hurdling%20the%20Hazards%20of%20the%20Beginning%20Arranger%20-%20Bergman%202008.pdf).
- The seventh on the fourth step that does not fall a fifth: [Roots of Barbershop Harmony](https://files.barbershop.org/PDFs/Harmonizer/Roots-of-Barbershop-Harmony.pdf).
- Preference rules for chords and keys: the [Temperley-Sleator harmonic analyzer](https://www.cs.cmu.edu/~sleator/harmonic-analysis). This is a new implementation and uses none of its code.

## How accurate it is

Measured on 2026-12-24.

| Check | Result |
| --- | --- |
| Two barbershop arrangements with a singer's pencilled chord names, 294 moments | Same name for 250 before any changes. The differences led to rule changes, and it is now 274. That second number is not an independent test |
| Weights tuned on one of those arrangements and tried on the other | Same name for 274 of the 275 moments where the pencilled name covers every sung note, the same as with weights tuned on both. The rules themselves were written after seeing both |
| The first check, where confidence is 80% or more (all 294 moments since 2026-12-26) | Same name for 274. The other 20 are listed below |
| Every chord type in all 12 keys | All named correctly. Seven types share their notes with another chord, so for those the test only requires the right name among the choices |
| The hand-made contract sample | Same names, roles, spellings and motion |
| Bach chorales against expert analyses, 112 chorales not used for tuning | Same root 85.8% of the time, or 88% where confidence is 80% or more (95% of the time). With the stricter confidence before 2026-12-26 it was 93% for 86% of the time. The main key matches in 98 of 112 |
| music21 as a second analyzer, 70 chorales and 5 barbershop songs | Same root for 4,004 of 4,007 chords with one clear root |
| Real misreadings: 48 made-up scans read by the reader, 10,687 notes, 42 with a wrong pitch | The reader itself marks 29. Harmony warnings about notes it was sure of marked 3 more, and also 80 right notes. They were dropped on 2026-12-25, so 13 stay unmarked instead of 10, and right notes questioned by the harmony fell from 84 to 4 |
| Five real songs, 2,979 notes, all checked | Harmony warnings about right notes fell from 39 to 1 |
| One note misread on purpose, 273 times in 5 barbershop songs, without a reading | 26% are pointed at. 30% are pointed at or sit in a chord below 80% confidence, as do 1% of correct notes. With the stricter confidence it was 45% and 8% |

The 20 pencilled names that still differ:

- 11 are half-diminished chords that the singer named from the bass note, though the page also has the same notes named the
  usual way. The analyzer uses the usual root, or in one case the ninth that shares the notes.
- 4 are pencil slips, where the name does not fit the notes printed there.
- 4 follow from a missing natural sign on the page, which `repeats.ts` points out.
- 1 is another name for the same notes.

What this does not show:

- Two arrangements are a small sample. More pages with chord names would make the barbershop number firmer.
- Local keys match the Bach experts only 61% of the time. Chorales change key at most phrase ends, and this analyzer
  prefers to stay in one key and call the chords secondary sevenths, as barbershop arrangers do.
- All 42 wrong pitches in the made-up scans were a wrong sharp, flat or natural. The harmony suggested another line or space
  far more often, which is why it pointed at so few of them.
- A misread note that makes another sensible chord cannot be caught from the harmony. The reader's own doubts and a look
  at the page have to catch those.
- Locrian and the other modes are named only when the evidence is plain. Expect "major" or "minor" nearly always.

`eval/` repeats these measurements. It downloads its data, because the expert analyses have their own licenses. The
pencilled songs are copyrighted, so they are kept in the project files and not here.
