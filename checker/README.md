# The optional Claude check

Asks Claude to compare the notes that the reader found with the printed page, and writes what differs as corrections. The app works
without it. It follows [the contract](../contract/README.md) and uses nothing else from this repository.

## How it works

0. **The words alone.** Claude reads the words of all singers as text, because a picture shows only a few measures. Whatever seems misread, missing or
   broken off is pointed out in the first look. A syllable that seems misspelled although the page has it so is only ever proposed.
1. **First look.** Claude gets an enlarged picture of one to four measures, with the reading of them written out, and lists the lines that differ.
2. **Second look.** For each difference, Claude gets the measure alone, still larger, with both readings as A and B, and is not told which is whose.
   - It picks the page's version: the correction is applied.
   - It cannot tell: the correction is only proposed.
   - It picks the old reading: nothing changes.
3. **Doubtful notes** that Claude found to match are marked as confirmed.

A line whose notes do not fill the measure is misread somewhere. Claude is told so in the first look, with the number of beats. If the line
still does not add up after the corrections, Claude looks at that measure once more, alone. What is still open then becomes a remark, and
none of its notes are confirmed. A misread line that does not fit is never kept as right: if Claude picks it, the other one is proposed.
Until version 0.16 none of this happened, and a tenor line of 5 beats, with triplets read as plain notes, passed a real check unmentioned.

A correction that goes against a person, or that a person turned down before, is never applied. Changes to the rhythm of a measure form one group.
The first look also compares repeats, endings, segno and coda, tempo and loudness marks. A difference gets the same second look.
What cannot be written as a correction becomes a remark in the report.

## Use

```ts
import { check, estimate } from "@barbershop-chords/checker";

estimate(song, "all");  // { measures, dollars }, sends nothing
const { edits, report } = await check(song, { key, scope: "all", maxDollars: 2, signal, onProgress });
```

`song` holds the reader's score and report, every correction so far, and a function that draws a page. Add `edits` to `corrections.json` as they are.
`scope` is `"doubtful"` for only the measures with unsettled doubts or lengths that do not add up, `"all"`, or `{ measures: [ids] }` for the ones named. A `CheckProblem` has a message for the person.

`hint` holds what the person thinks is wrong, in their own words. It goes along with the first look, together with the words of the
neighboring measures, the measures that are in other pictures, and the words of the recording (`song.sung`), if there is one.
When everything is done, one more request without a picture writes the answer in
`report.answers`. It gets the hint, what was found and what was really changed, so it cannot promise a change that was not made. If only the
recording is out of date, `report.singAgain` is true.

Claude is told that a word printed once for several singers is listed with only one of them, and that the others borrow it when the song is sung. So
it writes such a word into a singer's own line only if the person asks for just that, or if the singer would otherwise borrow the wrong word. The
second look gets a rule for this but not the hint, so it stays independent. Claude still reports only what is printed.

`report.changed` names the changes that this check made, each by its `group`, or by its `id` if it has none.

## Key, privacy and cost

- The browser talks to the Claude API directly, with the person's own key. The key is in no correction, report or error message. The caller must keep it out of projects and logs.
- Only the pictures of the measures and their reading are sent. Claude Opus 5.6 needs 30-day data retention, so Anthropic may keep them for up to 30 days.
- If a safety filter turns a page down by mistake, another Claude model answers.
- `reason` and remarks are text written by an AI. Show them as text, never as HTML.
- `maxDollars` stops new requests near the limit. Requests under way can still pass it a little.
- Two real checks of a dense page of 32 measures cost $0.24 and $0.33, the second with many mistakes to settle. Four pages with 100 measures cost $1.13, and seven pages with 91 measures $1.32. One measure alone is estimated at $0.05, with the look at the words. `estimate` is set a little above that.

## Tests

`npm install`, then `npm test`. A stand-in answers for Claude, so no key is needed and nothing is spent. The tests need Python with
`contract/requirements.txt`, because they hold the corrections against the contract's own rules.

`eval/run.ts` runs a real check on a folder and costs money.

In two trials on real scans, mistakes were planted in the reading and a Claude session read the pictures of the first look by hand: 14 of 14 and 10 of 10 were found.
That tests the pictures and the way notes are written, not the API or the second look.

Three real checks were compared with the pages by eye. The first two rows are one clean page with 216 notes. The third is a photographed song of four pages with 830 notes:

| Reading | Found | Missed | Wrong changes |
| --- | --- | --- | --- |
| As the reader wrote it: no wrong notes, 3 wrong words | 3 of 3 words | None | None |
| With 16 planted wrong, missing or wrongly timed notes | 16 of 16 notes, 2 of 3 words | 1 word | None |
| Four pages as the reader wrote them: 3 wrong notes, 2 missed ties, and wrong words | All 5, and 16 words | No notes or ties | None |

The comparison was made by a Claude session, so an error that Claude tends to make twice could have been overlooked.
