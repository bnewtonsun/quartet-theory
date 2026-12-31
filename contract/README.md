# The contract, version 0.37

These files are all that the subsystems share. `schemas/` gives the exact fields. This page gives the rules a schema cannot hold.

| File | Written by | Holds |
| --- | --- | --- |
| `score.musicxml` | reader | The notes as read, each with an `id`. Never changed afterwards |
| `reading.json` | reader | Where each note is on the page, how sure the reader is, and what else it could be |
| `corrections.json` | viewer, checker | Every change by a person or an AI, in order |
| `analysis.json` | analyzer | Keys, chords and progressions of one score |
| `viewer/notes.json` | viewer | What people wrote for each singer, `notes.schema.json` |
| `viewer/song-notes.md` | viewer | What a person wrote about the whole song |
| `viewer/plan.json` | viewer | The song map: the line of the story, the sections and the singers' notes on them, `plan.schema.json` |
| `viewer/balance.json` | viewer | The chords that a person balanced by hand, `balance.schema.json` |
| `vocals/settings.json` | vocals | What a person chose for the sung tracks, `vocal-settings.schema.json` |
| Song file | vocals | What each singer sings, in the order it is performed, `song.schema.json` |
| `vocals/tracks/` | vocals | The exported voices, so that the viewer can play them, `tracks.schema.json` |

Version 0.37 lets the balance of the chords decide how loud each singer is in a mix (`level` of a singer in the song file, which says 0.37 when it has them). Version 0.36 lets a mark give an amount of swing, such as `Swing 60%`, leaves meters such as 6/8 without swing, and adds `viewer/song-notes.md`. No schema changes. An older app plays every amount as `Swing`. Version 0.35 lets a person correct the title, the arranger and a key signature. `corrections.json` says 0.35 only when it holds such an edit. Version 0.34 adds `viewer/balance.json`, `balanceFrom` in the analysis and `balance` in the song file, for a balance that a person chose. The last two files say 0.34 only when they have it. Version 0.33 keeps the earlier learning tracks of a song and which set a person chose (`earlier` and `chosen` in `library.schema.json`). No file in a project changes. Version 0.32 lets the vocals service get learning tracks from the website of a chorus and from the Downloads folder. No file changes. Version 0.31 adds `bends` to the notes of a song file, which says 0.31 only when it has some. Version 0.30 says where the lines for the melody are on the page (`printed` in `melodyLines`). Version 0.29 says who has the melody: `melodyLines` in the reading, `melody` in the analysis and in corrections. Version 0.28 added `viewer/plan.json`. Version 0.27 added `viewer/notes.json`. Version 0.26 lets a job say what it is doing while it looks through a songbook (`search`). Version 0.25 lets the reader service find the songs in a songbook. No file in a project changes. Version 0.24 added `transpose` to corrections. Version 0.23 let the vocals service say where the notes of a song are in a learning track. No file changes. Version 0.22 lets an assistant such as the Claude app work on songs: `through` in corrections, rewritten versions, and the assistant service at the end of this page. Version 0.21 says how far each singer is (`shares`), since the plugin can sing several parts at the same time. Version 0.20 lets the voices be more than the installed ones, since the synthesizer's own list names all that a person has. Version 0.19 let the vocals service say how many voices are installed, and which ones it leaves out. Version 0.18 added the library of learning tracks to the vocals service. Version 0.17 makes `share` an estimate from the time that earlier parts took. Version 0.16 made `share` say how far a whole part is, where it was one pass over it. Version 0.15 lets the synthesizer's plugin sing without its window. Version 0.14 let the app write the synthesizer's project itself, with the voices. Version 0.13 made the learning tracks a step of their own in the vocals service. Version 0.12 added signs and marks to corrections, so `corrections.json` says 0.12, and the slides and the main speed to the song file and the vocal settings. Version 0.11 lets the vocals service say which synthesizer it found, or why the app cannot work with it. Version 0.10 added `verse` to corrections. Version 0.9 added the vocals service at the end of this page. The other files have not changed since and say 0.8 or less.

Each JSON file except the vocal settings, the notes, the balance and the song map names the score it describes by its SHA-256.

```sh
python contract/validate.py <folder or saved project>             # check files
python contract/validate.py <saved project> <song file>           # check a song file against its project
python contract/stub_reader.py 8765                               # a stand-in reader service
python contract/check_service.py http://localhost:8765 song.pdf   # check any reader service
```

## Corrections

Edits are applied in order to a copy of the score. Only an edit whose `status` is `applied` (or left out) changes anything. An AI never overrides a person. Lengths and places are in quarter notes, measured inside the measure.

| Edit | Effect |
| --- | --- |
| `set` `pitch` | Changes the pitch. On a rest, it turns the rest into a note, and `before` is empty |
| `set` `duration` | Changes the length. Everything after it in that voice and measure moves by the difference. Notes printed together in one voice change together |
| `set` `voice` | Gives the note to another singer at the same time and leaves a rest behind. The note loses its ties. Two edits swap two notes |
| `set` `tie` | `start` ties the note to the singer's next note, and an empty `after` removes that tie |
| `set` or `confirm` `lyric` | Changes the syllable of the first verse, or of the one that `verse` names. An empty `after` removes it. A confirmed one is no longer listed as misread |
| `delete` | Leaves a rest of the same length |
| `insert` | Adds a note with a new `noteId`. Needs `at`, `duration`, `voice` and the pitch in `after`. Rests give way to it. A later note moves only as far as it has to, and notes printed together in one voice stay together |
| `set` or `confirm` `chord-name` | Names the chord from `at` for `duration`, which may run past the barline |
| `set` or `confirm` `signs` | Says which signs for the order of singing measure `at` has. `after` lists all of them, as described below, and an empty one removes all |
| `set` or `confirm` `mark` | Changes the printed mark at `at`, such as `rit.` or `mf`. An empty `before` adds one, and an empty `after` removes it. `performance.json` has to know it |
| `set` or `confirm` `key` | Names the key from `at` until the next named key, or until the analyzer hears a key change |
| `set` `melody` | Gives the melody to the singer that `after` names, from `at` for `duration` |
| `set` `title` or `arranger` | Names the song or its arranger. An empty `after` leaves it out. The last one counts. `score.musicxml` keeps what was read, and so does the corrected score |
| `set` `key-signature` | Says how many sharps the signature at measure `at` has, or flats below 0, such as `-1` |

When all edits are applied, no singer has two notes at once, except notes that were printed together in one voice.

A tie holds only while the singer's next note has the same sound and follows without a gap, also across a barline. When an edit changes that, the tie counts as gone. An edit can't tie a note to one that doesn't fit at that moment, so in a group the tie comes last.

### The key signature

`set` `key-signature` puts right a signature that was misread. It says what is printed, so the notes under it have to be worked out again. It has nothing to do with `transpose`, which moves the song.

- These edits come before all others, wherever they stand in the list, and the last one for a measure counts. The signature holds from its measure until the next such edit, or until the next measure at which the signature as read is another than in the measure before.
- The notes are taken in the order of time, and those with an `<accidental>` first among those that sound together. A note has a printed sign when it has an `<accidental>`, or when its pitch is not what the old signature and the signs before it in the measure ask for. It keeps its pitch, and rules the other notes on that line of that staff to the end of the measure.
- Every other note takes its sharp or flat from the new signature, in every octave. Small notes do so too and rule nothing.
- A note that is tied on, without a sign of its own, stays the same as the note that it is tied to.
- A note whose pitch was set or confirmed is, before that edit, what the first such edit gives as `before`. So a decision about a single note outlasts any change of the signature.

A reader seldom knows whether a natural sign is printed before a note that the misread signature did not change. The app therefore says which notes have changed and asks the person to look. `signature.py` follows these rules, the viewer has its own copy, and `signature-cases.json` keeps the two alike.

The tempo and the swing are ordinary marks. A speed that is set by hand is written as `= 96`, in quarter notes a minute, and an amount of swing as `Straight`, `Swing` or `Swing 60%`.

### Verses

A score holds the words of each verse as a MusicXML `lyric` with that verse's `number`. Everything that sings or shows the words of a performance chooses them in the same way: the first time a measure is sung takes verse 1, the second time verse 2, and so on. Where a singer has no words of that verse in the measure, as in a refrain, the lowest verse there is sung again. A note without a syllable in the chosen verse goes on with the one before. When the song is sung, such a note may instead take a word that is printed for another singer. A syllable that is only `_` rules that out: the note holds the syllable before it, and nobody borrows the `_`. The words of a person's decision count for one verse only.

### Order, tempo and loudness

What the page prints about these stays in `score.musicxml` in MusicXML's own way. `performance.json` says what each printed mark does, in numbers that are our own estimates. `performance.py` reads and follows them. The viewer has its own copy of the rules, and `performance-cases.json` keeps the two alike.

**Order**

- The signs of a measure are, in this order: `repeat-start`, `ending-1` (or `ending-1-2`), `repeat-end` (or `repeat-end-3` for three times), `segno`, `coda`, `to-coda`, `fine`, `da-capo`, `dal-segno`. A repeat or an ending can be at both staves and counts once.
- `repeat-start`, `segno` and `coda` belong to the start of their measure, and the others to its end. A coda sign printed before measure 29 that sends the singers to the coda is therefore `to-coda` in measure 28.
- A jump back is taken once. After it, the repeats are not taken again, only the last ending is sung, and `to-coda` and `fine` count.
- A jump without its goal, such as `dal-segno` without a `segno` before it, is not followed.

**Tempo**

- A mark that names a speed sets the main speed from there on. The first one in the song is the speed that a person chooses on screen, and everything else keeps its proportion to it.
- A mark that is printed at both staves of a measure counts once.
- A gradual change, such as `rit.`, goes on in steps of one quarter note until the next mark for the speed, the end of a fermata, or `longestGradual` quarter notes. Without a new mark, the speed before it returns.
- `freely` can only be a little slower. The singers decide the rest.
- With `swing`, a beat of two eighths gives the first one two thirds of the time, or as much as the mark says: `Swing 60%` gives it 60 percent, from 50 to 80. The beat keeps its length, and the notes keep their written lengths. It holds until the next such mark. Beats with any other rhythm stay as written, and so do measures that count eighth notes, such as 6/8.

**Loudness**

- Loudness is in decibels compared with `mf`, and adds to the balance of the chord. A mark at one staff counts for all singers, unless the other staff has a mark of its own in that measure.
- A hairpin is two marks, `crescendo hairpin` or `diminuendo hairpin` and `hairpin ends`, written as `<wedge>`. The loudness changes from one to the other and then stays, or goes to the level that is printed within one quarter note after the end. It never leaves the range from `ppp` to `fff`.
- An accent adds to one note. `staccato` shortens its sound and not its place.

### Edits through an assistant

A person can ask an assistant, such as Claude, to change the open song. Such an edit is the person's decision and not a proposal of an AI, so it counts like any other edit by the person, and a later check can't override it. It says `"by": {"kind": "person", "through": "Claude"}`, `reason` says what the person asked for, and all edits of one request share a `group`, so that they are undone together. An assistant that looks for mistakes by itself, as the check does, is an AI and never uses `through`. The app writes the version 0.22 only when a project holds such an edit, and 0.12 otherwise.

### Transposing

`transpose` in `corrections.json` moves the whole song by that many half steps, up to 12 up or down. `score.musicxml`, `reading.json` and every edit stay in the key of the page. The files in `corrected/` are in the new key, so everything that is made from them, such as the song file, follows by itself. The app writes the version 0.24 only when a song is transposed.

- Every note moves by the same interval, counted in letters as well as in half steps. B3 up a whole step is C#4 and never Db4. Key signatures, chord names and keys move by the same interval.
- Half steps leave two such intervals to choose from, as in C sharp and D flat. The one is taken with fewer measures whose signature has more than six sharps or flats, then the one with fewer sharps and flats in the signatures, and otherwise the flat one. An octave changes no name.
- A corrected key signature counts here, not the one that was misread.
- Where a signature would still have more than six, that whole section takes the other interval. It never happens to a single note.
- No note gets three sharps or flats. A chord root gets no more than one, and a named key no signature with more than seven. Such a name takes its other spelling.
- The sung tracks in a project keep the key they were sung in. The app compares the pitches in `song.json` with the score, and says so when they differ.

`transpose.py` follows these rules, the viewer has its own copy, and `transpose-cases.json` keeps the two alike.

### Proposals, answers and groups

- Edits that only make sense together, such as a new length and the note that fills the gap, share a `group`. They stand next to each other, have one author and one status, and are applied, answered and undone together.
- An AI's edit with the status `proposed` changes nothing until a person answers it.
- To accept a proposal, the app adds the same edits at the end as the person's own, with `answers` naming the proposal's group, or its id when it has none. The person can change them first. If they no longer fit the score, the app says so and adds nothing.
- To turn it down, the app adds one edit with the op `reject` and the same `answers`. An AI then can't apply that change, and shouldn't propose it again.
- Undoing an answer opens the proposal again. A person's later decision about the same note and field also settles a proposal that has no group.

Chord names and keys refer to a place in the corrected score, because chord ids change whenever the score is analyzed again. The analyzer takes the ones in force as input, uses them as given with a confidence of 1, and puts the edit's id in `fromCorrection`. It still works out each singer's number, the function and the movement around them.

The app saves only chord and key names that the analyzer knows. If a project still holds a name it does not know, such as one from a newer version, the analyzer says which edit that is. The app then analyzes the score without that edit, tells the person, and keeps the edit in the file.

## Who has the melody

- The reader reports the dashed lines that lead from one singer's note to another's (`melodyLines`). They are printed to show that the melody goes with them. `printed` has the place of the line, in two pieces where it runs over the end of a system. Half a line whose other half was not found is left out.
- The analyzer says who has the melody in `melody`. The lead has it unless a line, the notes and words, or a person say otherwise. A person's decision comes before a line, and a line before what the analyzer hears.
- The analyzer can miss a change, above all where all four sing the same words together. So the app shows its answer as something to check, and a person can give any passage to another singer.

## How loud each note should be

The analyzer can give every note of a chord a `level`: how loud it should be, in decibels under full volume. The loudest note of a chord has 0, unless a person made it softer. `balance` says why in a sentence or two. A level takes in everything the analyzer knows, such as the note's place in the chord and who has the melody. The numbers in `sample/` only show the form.

- The viewer shows and plays the levels, and a person can switch both off. It starts from voices that sound equally loud. A held note can get a new level when the chord changes under it, and the sound then glides there and does not jump.
- A person can choose the levels. For one chord, they are in `viewer/balance.json` by the chord's place and singer, and the song keeps them. For every chord of a kind, such as all ninth chords, they belong to the computer and not to a song, so no file in a project holds that rule. A single chord comes before its kind.
- The app puts these levels into the analysis in place of the analyzer's own, says so in `balanceFrom`, and leaves `balance` out. So the colors, the sound, the exports and the singing all follow the same levels. A chord at a place where none begins any more is kept in the file and changes nothing.
- The levels also decide how loud each singer is as a whole. Every voice is recorded by itself and brought to the same loudness, so the song file splits a level in two: a note's `loudness` is how far it is above or below that singer's average over the song, and the singer's `level` is that average, under the loudest singer. A mix adds the `level`. Fixed levels for the four parts would count the same thing twice, so they only stand in where a song file has no `level`.

## Song file and vocal settings

`vocals/` builds the song file from the corrected score, its analysis and the vocal settings, and the voice synthesizer's script reads it. It is built again after any change, so nobody edits it by hand. A project holds only the one that its sung tracks came from. It names the files it was made from by their SHA-256, so a script can tell that it is out of date. `sample-song.json` belongs to `sample-project/`.

**Notes**

- Places and lengths are in quarter notes from the start of the song, with repeats and jumps written out in `order`. They always match the score. A fermata or a slowing down is a change of `tempo`, never a longer note.
- Tied notes become one sung note that lists every `noteId`. Every other note of the score is sung once each time its measure comes. A singer sings one note at a time, so one line of a divided part is sung, and the settings can choose which with `skip`. A note that begins while the same singer still holds another one is left out.
- A note keeps its `id` when the file is built again. The script writes it on the synthesizer's note, so that changes made there can be read back.
- The song file never changes a pitch. When a person moves a note to another pitch in the synthesizer, the app reports it and asks for a correction in the score, so that the chords and the tuning follow.
- `cents` is just tuning, so that the chord rings and the key never drifts. The root of a chord stays on the piano's pitch, and the others make pure intervals with it. The melody only lowers a major third. Nobody moves the key note by more than 14 cents, or a repeated pitch by more than 20 from one note to the next. Without an analysis, `cents` is 0 and there is no `loudness`.
- When the chord changes under a held note, `bends` says where the note is tuned again and how far from the piano's pitch it then is. `cents` holds until the first bend. The melody never bends, and neither does a note whose `cents` a person has set. A note that lasts through several chords gets one `loudness` for its whole length.

**Words**

- `word` is the whole word on each of its syllables, because a synthesizer looks up whole words. A note that goes on with the same syllable has `extends` and no word.
- `phonemes` lists every sound of the syllable. `start` counts in seconds from the start of the syllable's first note. A sound without a `start` is timed by the synthesizer, which is not the same as 0.
- When the last sound of a syllable has a `start` and another syllable follows directly, that one's first sound needs a `start` too. Otherwise the synthesizer can squeeze the ending to nothing.
- Singers with the same syllable at the same time, for the same length, have the same times and the same `gap`, unless an adjustment names one singer or one note.

**Settings**

- `adjustments` are applied in order, and the later one wins where two set the same thing. `where` says which notes, and everything in it must fit: a word sets the timing for all singers, and a `noteId`, or a `voice` with a word, makes an exception.
- The time of a sound is `beforeBeat`, or `beforeEnd` counted from the end of the syllable's last note, less its gap. It is counted the same way whatever comes next, so the ending also has to leave room for the next syllable's first sound.
- `phraseEnd` adds or removes a phrase end. One that a person adds counts as a `breath`.
- What a person changes in the synthesizer is read back and added as adjustments, so it is still there after the song file is built again.
- An adjustment for a note that no longer exists is kept and reported, and changes nothing.
- The settings never hold a password or an API key.

## Sung tracks

`vocals/` can add the exported voices to a saved project. The viewer then offers them as one more sound, and works the same without them. All of it lies in `vocals/tracks/`:

| Entry | Holds |
| --- | --- |
| `tracks.json` | The file, the time of the first beat, the volume and the place from left to right for each singer |
| `song.json` | The song file that the voices were sung from, unchanged |
| One audio file for each singer | Mono, as MP3, FLAC or WAV. MP3 at 128 kbit/s takes about 1 MB a minute for each singer |

**What `vocals/` makes sure of**

- The files have been compressed and brought to the same loudness, as for the learning tracks. `db` is the singer's `level` from the song file, plus what the mix settings add, and `pan` comes from the mix settings, so that applying them gives the full mix. `pan` keeps the power equal, as a browser's `StereoPannerNode` does.
- A place in the song file is heard at `songStart` plus its time in seconds, which follows from `tempo`. `vocals/` measures this in the audio before it adds the files. It refuses files that do not fit, such as an export at another tempo.

**What the viewer does**

- It plays all files on one clock and follows `order` and `tempo` in the song file, not its own reading of the repeats. The tempo can't be changed, because that would change the sound.
- The part buttons and sliders work on top of `db`, also while the tracks play. A singer without a file is silent.
- A click on a note plays that singer's syllable. It begins with the first sound of the syllable, which can be before the beat, or 0.1 seconds before the beat when that sound has no `start`. It ends where the note's `gap` or the next syllable's first sound begins. A note that `extends` a syllable begins on its beat. Short fades at both ends avoid clicks. When a note is sung more than once, the first time counts, or the time through that is playing now.
- The balance is already in the singing, as the `loudness` of each note. So the viewer does not apply the analyzer's `level` as well. When a person changed the balance after the singing, the viewer adds the difference to each note. `balance` in the song file says what a note was sung with, and without it that was the analyzer's own level. When a person switches the balance off, it takes each note's `loudness` and the singer's `level` out again, with the same slow change as for other sounds.
- When `scoreSha256` in `song.json` is not that of the corrected score, the tracks are older than the last correction. The viewer says so and still plays them. A note that the song file does not name has no singing.

## Saved projects

A saved project is a zip file named `<song>.barbershop`.

| Entry | Holds |
| --- | --- |
| `score.musicxml`, `corrections.json` | Always there |
| `reading.json` | Left out when the music did not come through the reader. Four voices are then tenor, lead, baritone and bass, in part and voice order |
| `original.pdf` | The file the person opened, with its own ending, such as `original.png` |
| `corrected/score.musicxml`, `corrected/analysis.json` | The result, for programs that only want that. The app makes them again from the files above and never trusts them on opening |

An app keeps entries it does not know when it saves again, so that other subsystems can add their own. Each uses a folder with its own name, such as `checker/report.json` for what the AI check looked at and what it cost, `vocals/settings.json` and `vocals/tracks/`. A project never holds a password or an API key, because people share projects.

## Notes for the singers

`viewer/notes.json` holds what people write for one singer, about a measure or about the whole song. It is left out while there are no notes.

- A note names its measure by the measure's `id`, so it stays there when the song is transposed or corrected. A note whose measure the score does not have is shown as one about the whole song, and kept.
- The app finds each singer's range and landmarks again whenever it opens a song, and does not save them.
- What the app says about a part never calls a place hard. Singers who expect trouble are more likely to have it.

## Changes on purpose

`viewer/changes.txt` holds what a person says about changes they made on purpose, as plain text in UTF-8 with a line for each. The clean copy prints them. It is left out while there are none.

## Notes about the song

`viewer/song-notes.md` holds what a person wrote about the whole song, as Markdown in UTF-8. The app knows headings (`# `), list items (`- `) and `**bold**` words, and each line is a paragraph of its own. A `\` stands before a sign that is meant as it is. The clean copy prints the notes at its end. The file is left out while there are none.

## The song map

`viewer/plan.json` holds the interpretive plan that the singers make together. It is left out while they have added nothing of their own.

- Places are counted in the order of singing, so each verse has places of its own. `measures` says which measures that order had. When a correction changes the order or the length of a measure, the app moves each place along with its measure. The place of a measure that is gone moves to the measure before it.
- The app suggests sections and letters from the melody. They are only a start: what the singers change is never replaced by a new suggestion.
- `line` is about feeling, not loudness. A program that lets the plan change the singing must ask first.

## Reader service

The app hands a PDF to the reader over HTTP, at the same address the app came from. The paths are the same on the person's own computer and on a server.

| Request | Answer |
| --- | --- |
| `GET /api/reader` | 200 and `reader-service.schema.json`. Without this answer, the app says that it cannot read PDFs here |
| `POST /api/reader/jobs?fileName=<name>` with the file as the body and its own `Content-Type` | 202 and a job, `job.schema.json` |
| `GET /api/reader/jobs/<id>` | 200 and the job. The app asks about once a second |
| `GET /api/reader/jobs/<id>/score.musicxml` and `/reading.json` | 200 once the job is `done`, 404 before |
| `POST /api/reader/jobs?find=songs&fileName=<name>` with a PDF as the body | 202 and a job like the others, which looks for the songs in a book and reads no notes. While it does, `search` says which step it is at, and the app tells the person. Only a service that names `maxBookMegabytes` can do this |
| `GET /api/reader/jobs/<id>/songs.json` | 200 and `songs.schema.json` once such a job is `done`, 404 before. It has no other files |
| `DELETE /api/reader/jobs/<id>` | 204. Stops the reading, and removes the upload and the results |

- A refused request answers with 403, 404, 413, 415 or 503 and `{"problem": {"code", "message"}}`. The message is a plain sentence that the app can show. When one measure of the song is the reason, `measureId` names it, and `cause` is `lengths` when its notes don't add up, or `app` when the notes are hardly to blame.
- A file that turns out to be damaged, locked or without music ends as a `failed` job with the same kind of `problem`.
- A book with no songs in it, as far as the service can see, gives an empty list and no `problem`. The list can be wrong, so the app shows the pages before it reads any. It cuts them out of the book itself and sends them as a PDF of their own. That PDF is the `original` of the project.
- The service removes a job that nobody has asked about for a day.
- On a person's own computer the service listens on `127.0.0.1` only, and refuses any request whose `Host` or `Origin` is not its own address. Otherwise any website the person visits could use it.
- The file is the plain request body and not a form, because a browser lets other websites send forms without asking.

## Vocals service

The app hands a song to the voice synthesizer and gets the sung tracks back over HTTP, at the same address the app came from. It is optional: it only runs on a person's own computer, and the app hides every step for singing when it does not answer, when it names a `problem` with the synthesizer, or when the person has switched them off. A person can still show the steps when the synthesizer was not found, in case it is installed in an unusual way.

| Request | Answer |
| --- | --- |
| `GET /api/vocals?title=<title>&song=<song>` | 200 and `vocals-service.schema.json`, with the song that is being sung now, and with the learning tracks of a song with that title that the app made. `song` is the SHA-256 of `score.musicxml` in the project, which corrections do not change. The app asks again every second while they are being made. `title` can be left out. 503 and a problem with the code `unavailable` when the service belongs to this copy of the app but could not start. The app then shows the message |
| `POST /api/vocals/set-up` | 200 and the same. Makes the folders, and puts the newest script into the synthesizer's scripts folder |
| `POST /api/vocals/handoffs?title=<title>` with a saved project as the body | 201 and `handoff.schema.json`. Builds the song file and puts it where the script looks. |
| `POST /api/vocals/learning?title=<title>&artist=<artist>&collection=<name>&key=<key>` with a saved project that has `vocals/tracks/` as the body | 202 and `learning` as in `vocals-service.schema.json`. Makes the learning tracks from the singing in the project. `artist` and `collection` go into their tags. `key` is that of the music, as for `choose`. The project can also hold `vocals/pitch-pipe.mp3`, a recording of the key note, only for this request. Every track then begins with it. 422 when a singer is missing, and 409 while those of a song are being made |
| `POST /api/vocals/voices` with JSON such as `{"T": "Kevin 2"}` as the body | 200 and `vocals-service.schema.json`. Chooses the voice of some singers, for this song and the next ones. 422 when a voice is not among `known` |
| `POST /api/vocals/voices/project` with a project of the synthesizer as the body | 200 and the same. Learns the voices that its tracks use. 422 when there are none |
| `GET /api/vocals/handoffs/<id>` | 200 and the handoff. The app asks every second or two |
| `POST /api/vocals/handoffs/<id>/sing` | 202 and the handoff with `singing`. The song file is built again first, since it can come from an older version of the app. The synthesizer's plugin sings all parts by itself, with the chosen voices, and the recordings go into the export folder. 409 while it sings, and 422 when a singer has no voice or there is no plugin |
| `POST /api/vocals/handoffs/<id>/stop` | 200 and the handoff. Ends the plugin's singing |
| `POST /api/vocals/handoffs/<id>/recordings?fileName=<name>` with an audio file as the body | 204. For an export that the person saved elsewhere |
| `GET /api/vocals/handoffs/<id>/tracks` and `/tracks/<name>` | The names of the files for `vocals/tracks/` in the project, and each file. 404 before `revision` is 1 |
| `POST /api/vocals/open/<what>` | 204. Opens `exports`, `learning`, `scripts`, `starter` or `song` on the person's computer. `song` first writes a finished project of the song that was sent, with the chosen voices, and answers 422 when a singer has none. `learning?title=<title>` opens the learning tracks of that song |

- A song gets into the synthesizer in one of two ways: its script reads the song file, or the app writes a project and opens it. A project that the person has changed is kept under another name before a new one takes its place.
- One song is with the synthesizer at a time, because its script reads one song file. Sending another takes its place, and the old id then answers 404.
- The service watches the export folder. It takes the newest file of each singer that was written after the song was sent, waits until nobody writes to them, checks them against the song, and mixes them. It never changes or deletes an export.
- It goes on watching afterwards, so exporting one singer again is enough after a change in the synthesizer. `revision` then goes up.
- The app adds the tracks to the open project, and the person saves it. The service never writes into the person's own project files.
- The rules for `127.0.0.1`, `Host`, `Origin`, refusals and plain request bodies are those of the reader service.

### Learning tracks

The same service finds the learning tracks of a song, whether the app made them or not. This part needs no synthesizer. In all requests, `title` and `song` name the open song as above.

| Request | Answer |
| --- | --- |
| `GET /api/vocals/library?title=<title>&song=<song>` | 200 and `library.schema.json`: the folders, and what is in them for this song |
| `POST /api/vocals/library/folders` with `{"folder": <path>}`, `{"also": [<path>, ...]}` or both as the body | 200 and the same. Sets where new tracks go, which makes that folder, and the other folders to look in. 422 when a folder can't be used |
| `GET /api/vocals/library/folders?path=<path>` | 200 with `path`, its `parent`, the `folders` in it, `places` to start from, and `clouds`, the folders that cloud services keep on this computer, so that the app can offer a choice. Each has a `name` and a `path`. 422 when it can't be opened |
| `POST /api/vocals/library/sets/<id>/yes` or `/no` | 200 and the first answer. The person says that these tracks belong to the song, or don't |
| `POST /api/vocals/library/sets/<id>/choose?title=<title>&song=<song>&key=<key>` | 200 and the first answer. The person listens to these tracks when the music is in this key. `key` is any text that the page uses for it |
| `POST /api/vocals/library/tracks?title=<title>&song=<song>&fileName=<name>` with a sound file as the body | 204. Copies it into the song's folder. 422 when it is not a sound file |
| `GET /api/vocals/library/files/<id>` | 200 and the sound of a track |
| `POST /api/vocals/library/files/<id>/timing` with `{"notes": [{"voice": "T", "midi": 65, "start": 0, "length": 0.75}, ...]}` as the body, in seconds | 200 with `{"follows": true, "points": [[<second in the song>, <second in the track>], ...]}`. In between, time runs evenly. `follows` is false, without points, when these notes are not heard in the track |
| `POST /api/vocals/open/tracks?set=<id>` | 204. Opens the folder of a set on the person's computer |

#### Tracks from the web

The service can also get tracks from a website made with HarmonySite, through the interface that HarmonySite offers to programs, and from the Downloads folder.

| Request | Answer |
| --- | --- |
| `GET /api/vocals/library/site` | 200 with `address`, `name`, `answers`, `username`, `signedIn` and `canKeep`. `address` is null before a website was chosen. `answers` is false when the website does not let programs in. `canKeep` says whether this computer can keep a password locked |
| `POST /api/vocals/library/site` with `{"address"}` | 200 and the same, after a look at the website, without any login. 422 when it can't be reached |
| `POST /api/vocals/library/site/sign-in` with `{"username", "password", "stay"}` | 200 and the same. 422 when the website refuses |
| `POST /api/vocals/library/site/sign-out` | 200 and the same. Forgets the user name and the password |
| `GET /api/vocals/library/site/tracks?title=<title>` | 200 with `songs`: each has a `title`, `tracks` with `id` and `name`, and `fits`, which is true for the open song and null for up to five close titles. The songs are in the order of the alphabet, without "The" or "A" at the start. The titles come from the website's table of songs, because its files only name the number of their song. A track with a `link` can only be opened in the browser. The list is used again for ten minutes, except with `again=yes` |
| `POST /api/vocals/library/site/tracks/<id>?title=<title>&song=<song>` | 204. Downloads a track into the song's folder |
| `POST /api/vocals/library/downloads` | 200 with `watching` and `files`. From now on, sound files that come into the Downloads folder are new |
| `GET /api/vocals/library/downloads` | 200 and the same. `files` has the `id` and `name` of each new one |
| `POST /api/vocals/library/downloads/<id>?title=<title>&song=<song>` | 200 and the same. Copies it into the song's folder |

- Where the interface is off, the service reads nothing from the website's pages. The person downloads in the browser.
- A password goes only to the website it was entered for, only over https, and never along to another address. It is in no answer, message, log, project or plain file. Windows or the keychain of a Mac keeps it. Elsewhere it lasts until the service ends.

#### How tracks are found

- Each track that the app makes holds `song` in its tags, as an ID3 `TXXX` field with the name `QUARTET_THEORY_SONG`. It is found by that under any name and in any of the folders.
- Any other track is found by its title, in the name of the file, in its tags, or in the name of the folder. Capitals, accents, punctuation and a "The" at the start don't count. The words "Tenor", "Lead", "Bari", "Bass", "Solo", "Left", "Predominant", "Missing" and the like, before or after the title, say what the track is.
- The app asks when a title is only alike, or when the tags name another song with the same title. The answer is kept and comes before everything else.
- When new tracks get another folder, the old one is still looked in as long as it holds tracks. The service never deletes a track.
- When the tracks of a song are made again, those that have the same names move to `Earlier/Made <date>, <time>` inside the song's folder, named after the time they were made. All other files stay. If anything goes wrong, everything is put back. The answer lists such a set last, with `earlier`, and only for its own song.
- The choice of a set is kept for each song and key, by its folder. While that folder is missing, the page chooses by itself. New tracks take the place of the choice for their key.
- Two songs with the same title get folders of their own.
- The timing comes from listening for the notes, so it works for any track, also one with a pitch pipe before the song, in another tempo or in another key. The answer can take a few seconds. The app plays the track meanwhile.

## Assistant service

An assistant such as the Claude app reads and changes the open song through the same address. It is optional, and `GET /api/app` says `"assistant": true` when it is there. The page does the work, because it holds the song and its unsaved corrections. The service only passes requests on. `assistant-tools.json` describes the tools, their arguments and what an assistant should know, in the form of the Model Context Protocol.

| Request | Answer |
| --- | --- |
| `GET /api/assistant/tools` | 200 and `assistant-tools.json` |
| `GET /api/assistant/claude` | 200 and `{"claude"}`: `installed` when the Claude app is on this PC, `missing`, or `unknown` |
| `GET /api/assistant/plugin` | 200 and the plugin for the Claude app, a ZIP file made for this copy of the app |
| `GET /api/assistant/folder?path=<folder>` | For the page: 200 with `path`, `folders`, and `files` with `name` and, where sheet music has a song file of the same name beside it, `song`. Without a path, or with one that doesn't begin at a drive, it starts at the person's own folder. Only music, song files and folders are named |
| `GET /api/assistant/file?path=<file>` | For the page: 200 and a PDF, picture, MusicXML or song file, with `X-Folder`, `X-Name` and `X-Sha256`. 422 for any other file |
| `POST /api/assistant/file?folder=<folder>&name=<name>&replaces=<SHA-256>` with a song file | For the page: 200 with `path`, `folder`, `name` and `sha256`. A file of that name is replaced only when it still has the SHA-256 in `replaces`. Otherwise the new one gets a number |
| `POST /api/assistant/requests` with `{"tool", "arguments"}` | 200 and the page's answer: `text`, `pictures` as data URLs, and `failed` when the tool could not do it, with the reason in `text`. 503 when no page is open, and 504 when the page took too long |
| `GET /api/assistant/requests?page=<name>` | For the page: 200 with `id`, `tool` and `arguments`, or 204 when nobody asked for a while, and the page asks again. 410 when a newer page answers now |
| `POST /api/assistant/requests/<id>` with the answer | 204, or 404 when nobody waits for it any more |

- All changes of one request are made, or none. The page checks them against the score first: every measure that was full stays full, no singer has two notes at once, and no earlier correction stops fitting.
- `change_song`, `confirm_notes`, `rewrite_song` and `undo_change` name the song that the assistant has read, so that a request never changes another one that was opened meanwhile.
- An assistant can undo only what was changed through one.
- What stays doubtful is listed as doubtful. `confirm_notes` settles a doubt only after `show_page` has shown that measure of the open song. It is recorded as an AI's answer, `"by": {"kind": "ai"}`, so a person can change it, and it never settles a measure that doesn't add up.
- Reading, singing and making learning tracks take minutes. Such a tool answers within 40 seconds, and `wait_for_app` goes on waiting.
- Files are read and written only on drives of this PC, never through a network path. No file is deleted, and only a song file is ever written.
- A song with unsaved changes is never replaced by another one unless the request says so.
- A request that no page has taken in time is dropped and never carried out later.
- The rules for `127.0.0.1`, `Host`, `Origin` and refusals are those of the reader service.

### Rewritten versions

`rewrite_song` goes beyond corrections: another key, new notes, more or fewer measures. It never touches the song it starts from. It makes a new song from the corrected score, with a new `score.musicxml`, so its corrections start empty apart from names of chords and keys that still fit.

- Notes that were not rewritten keep their id. The song has no original page. Its `reading.json` names every sung note, without places on a page, and says again which of them were doubtful in the first song.
- `assistant/version.json` in the song file tells how it was made: `name`, `madeFrom` (the `title`, `scoreSha256` and number of `doubtful` places of the first song, and the `ranges` of its singers) and `changes`, each with a `reason` and its `steps` in words. `carried` lists in the same way what the person had asked for before the rewriting, such as a swap or a transposition. Other programs can leave it out.
- `barbershop-guide.json` holds what an assistant should know about barbershop before it rewrites anything. The analyzer then lists notes out of range, crossed parts and incomplete chords.
