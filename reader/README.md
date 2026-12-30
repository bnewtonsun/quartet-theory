# PDF reader

Turns a barbershop PDF or page image into the four singers' notes, lyrics and page text, and says what it doubts.

1. `read.py` draws each page 1,700 pixels wide.
2. `homr_page.py` runs [homr](https://github.com/liebharc/homr) (AGPL-3.0) and keeps how sure it was of each symbol. Each page is read twice, once slightly blurred, because some scans leave specks in solid noteheads. To save time, both readings, their staves and the next page are read at once, with one processor core for each piece of work.
3. `scan.py` gives each note to a singer, and `locate.py` finds its exact notehead on the page.
4. `timing.py` corrects the lengths in a line that does not fill its measure, from where its notes stand compared with the lines that do.
5. `agree.py` compares the two readings. A line that fills its measure beats one that does not. Anything still disputed is reported.
6. `words.py` reads the words, from the PDF's own text when it has any. `lyrics.py` puts each syllable under its note, looks on the page for hyphens that the text recognition missed, and sorts the title, credits and copyright.
7. `slurs.py` finds the slurs.
8. `handover.py` finds the dashed lines that lead the melody to another singer.
9. `verses.py` compares the words with the repeats.
10. `score.py` checks that every measure adds up and writes the files in `contract/`.

Repeats, numbered endings, fermatas, breath marks, caesuras and double bars are kept when homr finds them.

**Order, tempo and loudness.** homr does not see segno and coda signs, so `signs.py` looks for their shapes, as seven free music fonts draw them (`shapes/`, SIL Open Font License). It also finds slides, as slanted lines between two notes. "D.S. al Coda", "rit." and other words that nobody sings come from the text. Loudness marks, accents, staccato dots and grace notes come from homr, and count only when both readings of the page have them. Hairpins are found by their two straight lines, also when the end of a line cuts them in two. A straight slide of one step hides among the staff lines, so the reader follows its path between them. Not found: hairpins that touch a note or a word, the last bit of one that goes on over the end of a line by less than three staff spaces, and wavy lines printed beside the notes instead of between them. A jump whose goal was not found is reported.

 Sharps, flats and naturals are written where the pitches need them, so courtesy accidentals on the page are not kept.

**Lengths.** homr often gives one singer a triplet that belongs to the other one on the staff. Notes that sound together are printed one above the other, so `timing.py` tries the lengths that the noteheads allow and takes the cheapest set that fills the measure and fits the places of the other singers' notes. A solid notehead stays solid. If two sets fit equally well, nothing changes. A line that still does not add up is reported.

**Slurs.** homr sees one curve at a note, so it loses a slur over a tie. A PDF from an engraving program holds each curve as a shape with exact ends, and `slurs.py` uses those for slurs and ties. In a picture it follows thin bent strokes, and adds the slurs that homr saw in both readings. Some slurs on scans are still missed, mostly where staff lines run through them, and a watermark can add a false one.

**Dashed lines of the melody.** Some arrangers draw a slanted dashed line where the melody goes to another singer. `handover.py` finds rows of evenly spaced dashes, fits their ends to notes, and joins the halves of a line that goes on in the next system. Between singers who stand close together it takes those that make sense for the whole song: the melody leaves whoever has it. It found all 16 lines in four songs, and no false one in 61 songs, but was made with those four. On 8 artificially worn copies of them, 91 of 128 were right and about 3 had a wrong singer. A line that lies nearly flat within a staff can be missed.

**Words run together and syllables left out.** Text recognition sometimes reads "the plains" as "theplains". A piece over two notes that is no English word, but falls into two, is cut. `wordlist/` holds the words, from [SCOWL](http://wordlist.aspell.net/) (its license is beside them). When a note between two syllables has none, and something is printed there, that place alone is read again: this finds the "y" of "ver-y" and the "in" of "rob-in".

**Words between two systems.** They belong to the bass above or to the tenor below. Mostly the nearer staff is right, but high notes push the tenor's words up. So standing at the notes of one of them counts more than the distance.

**Verses.** Rows that begin with "1.", "2." are verses of one singer, on this and the next lines of music, until a single row or a heading such as "REFRAIN:" ends them. Words at a height between the rows belong to every verse. Two rows without numbers are verses only in a repeated part, when they run together syllable by syllable with different words, and the reader then says so. It also says when no repeat leads back to a second verse. Headings and credits above the staff are not lyrics. Two markings at one height, such as a tempo and "Chorus", are no row of the tenor's words. Text recognition also takes noteheads and the small 8 below a clef for an "o": such a row counted as the lead's, and gave the real words to the baritone. On a scan, the strip between the two staves is read a second time, because on a whole page the text recognition misses short syllables.

**Songbooks.** `songbook.py` lists the songs in a book without reading notes. It looks for staves on every page, for titles in large type above the first staff, and for a table of contents. The titles show which page of the file a printed page number means, so only a few pages of a scanned book need text recognition. Without contents that fit, the titles alone decide. On three real books with 90 songs, of 23, 66 and 240 pages, both ways found every song on its page. The 240 scanned pages took 50 seconds on 4 cores.

Doubtful notes are reported. The reader never uses the harmony to correct a note.

## As a service, for the app

```sh
python reader/service.py --pages app/dist --open
```

`service.py` answers the requests in `contract/README.md` and serves the app's pages at the same address, on this computer only. It refuses any other `Host` or `Origin`. Files are read one at a time, each in a process of its own, so deleting a job stops it at once. Check it with `python contract/check_service.py http://localhost:8765 song.pdf`.

`app/serve.py` runs the same service together with the one of `vocals/`. On Windows, `windows/start.ps1` first looks for another version that is still running, asks before closing it (`-Replace` skips the question) and then starts its own. The check `.github/workflows/windows.yml` does this with the packed app on a real Windows machine.

For a Windows PC, `python reader/windows/package.py app/dist <folder>` packs the whole app into one ZIP, named after its version (see "Versions" in the [main README](../README.md)). A newer version adds only the libraries that are new. The person extracts it and double-clicks `Start Barbershop.bat`. The first start installs Python, the libraries and the models in `%LOCALAPPDATA%\BarbershopReader\tools` (about 1 GB), without administrator rights.

A page takes about 27 seconds and the reader 2.2 GB of memory on a 4-core server without a graphics card.

## Measuring

A change that should only save time must give the same files as before, to the letter. `python -m kit.same <old reader folder> . <files>`, run in `reader/`, checks that with any sheet music, without an answer key. OpenCV's `fitEllipse` adds chance to tiny flat specks, so now and then a certainty or a note's place on the page differs by a hair, also between two runs of the same reader. If a file differs, call `cv2.setRNGSeed(0)` before each `read_page` in both readers and compare it again.

`kit/` makes barbershop pages with known answers and counts the reader's errors. It needs LilyPond and MuseScore 3.

```sh
cd reader
python -m kit.make pages 10
python read.py pages/lilypond-001/scan.png out
python -m kit.compare pages/lilypond-001/truth.musicxml out/score.musicxml
```

Tests: `python -m pytest reader`. They do not run homr. Only one test, of a scanned songbook, runs text recognition.
