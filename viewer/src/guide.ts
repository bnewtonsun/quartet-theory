/** The user guide in the menu. It shows one topic at a time and searches all of them. It is part of the app, so it opens without the internet. */
import { suit } from "./computer.ts";
import { h } from "./dom.ts";
import { type Block, prose } from "./prose.ts";

/** `full` marks what the simple view does not have. */
export interface Entry { title: string; full?: true; body: Block[] }
/** `about` says in a few words what the topic is good for, in the overview. */
export interface Topic { id: string; title: string; about: string; full?: true; entries: Entry[] }

/** The overview of the guide, and the order of its topics. Every topic stands in one group. */
export const GROUPS: { title: string; topics: string[] }[] = [
  { title: "First steps", topics: ["start", "simple", "open", "screen", "save"] },
  { title: "Learn a song", topics: ["chords", "play", "first", "notes", "map"] },
  { title: "Hear it sung", topics: ["sing", "tracks"] },
  { title: "Correct the music", topics: ["check", "claude-check", "connect"] },
  { title: "Help", topics: ["keys", "problems", "rights"] },
];

/**
 * What the app sends and reads has to agree with "Privacy" in README.md. Words in quotation marks are on the screen, or they
 * are the title of a topic or an entry and become a link to it.
 */
export const GUIDE: Topic[] = [
  { id: "start", title: "Getting started", about: "What the app does, and your first five minutes", entries: [
    { title: "What the app does", body: [
      "Quartet Theory reads barbershop sheet music and shows you how its chords work. It names every chord, numbers each singer's place in it, and plays and explains it. You can hear the song slower, higher or lower, and repeat the measures you are learning. It also helps you find your first note, get to know your part, practice with learning tracks, and plan with your quartet how to tell the story of the song.",
      "Everything runs on your PC. You need no account, and no internet except for the optional work with Claude and for getting tracks from your chorus's website."] },
    { title: "Choose your view", body: [
      ["**Simple view** is for learning your part. It has your notes, your first pitch, your learning tracks and a few controls.",
        "**Everything**, also called the full view here, is for studying how a song works, correcting it, making learning tracks and planning how to sing it."],
      "Choose on the start screen, or later in the menu. You can switch at any time without losing anything. “The simple view” says what is in it and what isn't."] },
    { title: "Your first five minutes", body: [{ steps: [
      "Pick a PDF of barbershop sheet music. If you have none at hand, **Find free barbershop music** on the start screen opens the free sheet music of the Barbershop Harmony Society in your browser. Download a song there.",
      "Choose **Open a song** and pick the PDF. Reading usually takes half a minute to a minute a page, and more on a slow PC.",
      "Click any note. You hear its chord, and the panel on the right shows who sings what.",
      "Choose **One by one** in the panel to hear the chord built from the bottom up, or **Explain aloud** to have it explained.",
      "Press the space bar to play the song. Press it again to stop."] }] },
    { title: "What is optional", body: [
      ["**Claude**, an AI made by Anthropic, can compare the notes with the printed page, or make changes that you ask for. See “Check with Claude” and “Connect Claude”.",
        "**Synthesizer V Studio 2 Pro**, a singing program that you buy separately, can sing the four parts and make learning tracks. See “What Synthesizer V adds”. The Sing tab appears only when it is found on your PC.",
        "Everything else works without either of them."]] },
  ] },
  { id: "simple", title: "The simple view", about: "Learn your part with fewer buttons", entries: [
    { title: "Switch it on and off", body: [
      "The simple view has only what helps you learn one part. Choose **Simple view** on the start screen or in the menu. **Show everything** at the top brings all the tools back. The app remembers your choice, and nothing in the song changes when you switch.",
      "This guide goes with your view. In the simple view, the topics that you can use come first, and what needs the full view is marked. A search always looks through all of it."] },
    { title: "What it has", body: [
      ["**I sing** at the top is your part. Its notes are blue in the music, and the tabs are about it.",
        "**Chord** plays a chord and shows who sings what. **First pitch** goes straight to your first note. **My part** has your range, your landmarks and your notes; in the full view this tab is called Notes.",
        "**Tracks** lists the learning tracks for your part, and tracks that the app can't tell apart by their names. **Add tracks** brings in the ones that you have, such as those from your chorus. See “Use tracks that you already have”.",
        "**All four**, **Only me** and **All but me**, at the bottom, choose whom you hear. Choose the last one to sing your part with the other three.",
        "**Tempo**, **Loop** and **Zoom** stand beside them and work as in the full view."],
      "Doubtful notes and words stay orange. If there are any, a line at the bottom of the panel says so, and **Look at them** opens the Check tab in the full view."] },
    { title: "What it leaves out", body: [
      "The circle of fifths, the numbers beside the notes, the colors for the balance, the melody line, the song map, corrections, adjusting the balance, transposing, singing with Synthesizer V, export and the settings. What was done with them in the full view still counts: a corrected or transposed song stays that way."] },
  ] },
  { id: "open", title: "Opening music", about: "PDFs, scans, songbooks, and how to get a good reading", entries: [
    { title: "What you can open", body: [
      ["**PDF files**, from a notation program or a scanner.", "**Pictures of a page**, as PNG or JPEG.", "**Songs you saved** in this app. Their names end in .barbershop.", "**MusicXML files** from a notation program, also compressed ones (.mxl)."],
      "Open the menu with the three lines at the top and choose **Open**, or drop the file anywhere on the window. MIDI files can be exported but not opened."] },
    { title: "Songbooks", body: [
      "Open the PDF of a songbook like any other file. In a PDF of 9 pages or more, the app looks for songs first. That takes a few seconds, or about a minute for a large scanned book. Then choose a song from the list. Only its pages are read, and it becomes a song of its own.",
      "The app finds songs by the table of contents and the large titles, so the list can be wrong. Look at the pages beside it before you open the song. **Add this page** and **Leave out** change where it begins and ends, or enter the page numbers. They count from the start of the file, so they can differ from the numbers printed on the pages.",
      "To take another song from the same book, open the book again. While the app stays open, the list is there at once."] },
    { title: "How long reading takes", body: [
      "The app reads a PDF or a picture page by page. Expect half a minute to a minute a page, and more on a slow PC. A window shows how far it is, and you can cancel. Save the song afterward, so that it never has to be read again."] },
    { title: "Getting a good reading", body: [
      ["The app is made for barbershop music as it is usually printed: two staves, with tenor and lead on the upper one and baritone and bass on the lower one.",
        "A PDF from a notation program reads best. For paper, a straight, sharp scan is better than a photo.",
        "Handwritten music, faint copies and pages full of pencil marks give more mistakes.",
        "Repeats, numbered verses, codas, tempo words and loudness marks are read too, but look them over."],
      "No reading is perfect. The app marks the notes it doubts, but a wrong note can also go unmarked. See “Checking and correcting”."] },
  ] },
  { id: "screen", title: "Reading the screen", about: "The music, its colors and numbers, and the tabs", entries: [
    { title: "The music", body: [
      ["**The name above the staff** is the chord. It stays in force until the next name.",
        "**The blue number beside a note** is its place in the chord: 1 is the root, 3 the third, 5 the fifth, ♭7 the seventh of a barbershop seventh.",
        "**An orange name with a question mark** is a best guess. Click the chord to see what else it could be.",
        "**An orange ring** marks a note that the reader doubts. It waits for you in the Check tab.",
        "**Orange words** look misread. They are listed in the Check tab too.",
        "**A dashed blue ring** marks a note that was corrected, and blue words were corrected too.",
        "**Green behind a note** shows how loud it should be in its chord: the deeper the green, the louder."],
      "Under **View** at the bottom, **−** and **+** change the size of the music, or hold Ctrl and turn the mouse wheel over it. **Tenor, Lead, Baritone, Bass** beside them hide a part and bring it back. See “See only some of the parts”. Drag the border of the panel to make it wider or narrower, and double-click the border for the usual width."] },
    { title: "Who has the melody", full: true, body: [
      "The yellow line runs through the melody from the first note to the last, also where it goes to another part for a while. **Melody**, under **View** at the bottom, turns it on and off.",
      ["A dotted line on the page that leads from one part to another counts most. The app finds these lines when it reads a PDF, though it can miss some on a worn scan.",
        "Without a dotted line, the app goes by the notes and the words. It notices when another part sings alone, or sings the words while the lead rests, holds a note or sings “doo”.",
        "When all four sing the same words together, the notes don't tell who has the melody. The line then stays on the lead, and that can be wrong."],
      "Click a note, and the Chord tab says who has the melody there and why. To correct it, click the first note of the passage, open **Give the melody to another part**, choose how far it goes, and pick the part. You can always go back to what the app found."] },
    { title: "The original page", body: [
      "**Original page** at the top shows the printed page beside the music. The chosen chord is marked there. While the song plays, a blue band moves along and the pages turn by themselves. Use **−** and **+** above the page to change its size, or hold Ctrl and turn the mouse wheel. Drag an enlarged page to move it, and click the percentage to fit it to the width again. The button is there when the song came from a PDF or a picture."] },
    { title: "The tabs on the right", body: [
      ["**Chord** explains the chord you chose.", "**Check** lists the notes to look at. The number on it says how many questions are open.", "**First pitch** helps you find your first note from the pitch pipe.",
        "**Sing** has the song sung by Synthesizer V. It is there only when that program is found.", "**Tracks** plays the learning tracks of the song.", "**Notes** shows what to know about each part, and keeps your own notes."]] },
  ] },
  { id: "chords", title: "Understanding chords", about: "Hear one chord, see how it is built and how it moves", entries: [
    { title: "Hear and see one chord", body: [
      "Click a note. The Chord tab shows each singer's note, its number and its name in the chord, and then says in words how the chord is built and what it does in the key. Above that, choose how you want to hear it:",
      ["**Chord**: all four notes together.", "**One by one**: from the lowest note up, and then together.", "**Explain aloud**: a voice names the chord and each singer's part in it."],
      "The words “outside the chord” and × mean that a note only passes through. “Role in the key” uses Roman numerals: I is the home chord, V7 the seventh chord that leads back to it.",
      "Choose **Unselect**, press Escape or click an empty place to let go of the chord."] },
    { title: "The circle of fifths", full: true, body: [
      "Neighbors on the circle are a fifth apart. Barbershop harmony often moves around it one step at a time toward the home key, which has a ring around it. The red path shows the last few chords, and the larger a circle, the more often the song uses that root. Click a root to go to its next chord in the song."] },
    { title: "Chord runs", full: true, body: [
      "“Chord runs in this song” lists places where the harmony follows a known pattern, such as several steps around the circle of fifths. Click one to hear it by itself and have it explained."] },
    { title: "Balance: how loud each note should be", full: true, body: [
      "Some notes of a chord should be stronger than others, so that the chord rings and the melody stays clear. **Balance** under **View** at the bottom colors the notes by that, and the Chord tab says why. **Balance** under **Hear** plays them that way. The order comes from published barbershop advice, and the amounts are our own estimate. Your director and your ears decide, and you can change the amounts. See “Adjust the balance yourself”."] },
    { title: "Adjust the balance yourself", full: true, body: [
      ["One chord: click it and choose **Adjust the balance** in the Chord tab. There is a slider for each singer. The same chord sung several times in a row changes together. The song keeps these settings when you save it.",
        "Every chord of a type: press **Adjust** beside **Balance** under **Hear** at the bottom, or choose **Settings** in the menu and then **Balance**. The Chord tab has a link to the same place. All chord types that the app can name are there with the numbers of their notes, in groups such as major and minor chords. Each has a slider for the root, the third, the fifth and so on. **All of these together** changes a whole group. These settings count in every song that you open on this computer, but a chord that you set by hand keeps its own balance."],
      "Each slider goes from full volume down to 12 decibels softer. When you let go, you hear the chord. **Back to automatic** returns to the app's own balance at any time.",
      "In the settings, **Bring out the melody and the lowest note** makes those two a little louder than the sliders say, and notes above the melody a little softer. Take the check mark away if you want all voices to be exactly as loud as the sliders say, for example the same.",
      "The colors in the music, playing, and PDF and MIDI files follow your balance. Sung tracks follow it at once when you play them under **Hear**. Learning tracks are finished recordings, so they follow only after you have the song sung again and make them again. Then the balance also decides how loud each singer is in the full mix. The tracks have no levels of their own beside it.",
      "This is not the same as “Mix your own” in the Tracks tab, which sets how loud a whole part is in your learning tracks."] },
    { title: "Change the name of a chord", full: true, body: [
      "The same notes can often have more than one name. The app chooses by the bass note, the key and the chords around it. If you know better, open **Change this name** in the Chord tab, and pick one of the other names or set the root and the kind yourself. The chords around it are then worked out again. You can go back to the app's name at any time."] },
  ] },
  { id: "play", title: "Playing a song", about: "Tempo, transposing, and repeating a few measures", entries: [
    { title: "The controls at the bottom", full: true, body: [
      ["**Play** starts and stops the song. The first button on the left goes back to the start. Drag the slider to go to another place. While it plays, the chord and the words being sung light up.",
        "**<** and **>** beside **Play** go back or on by one note, and you hear the chord there. The left and right arrow keys do the same. They stop wherever a part that is turned on under **Hear** begins a note, so with only your part on, you step through your own notes. While the song plays, it goes on from the new place.",
        "The three tabs above the player choose which buttons stand beside them.",
        "**View** is for what you see: the line through the melody, the parts, the colors of the balance, and the size of the music.",
        "**Hear** is for what you hear. **Tenor, Lead, Baritone, Bass** turn a part off and on. Double-click a part to hear it alone. **Balance** plays each note as loud as it should be. **Adjust** beside it opens the settings for that.",
        "**Sound**, also under **Hear**, chooses voices, piano or organ. **Sung tracks** is there too when Synthesizer V has sung the song.",
        "**Control** has the tempo, the loop and the key. **Tempo** sets the speed in beats a minute. The pitch stays the same. It goes from 20 to 240 with every sound. Sung tracks sound most natural near the tempo they were sung in.",
        "**Loop** repeats a few measures. See “Practice a few measures over and over”.",
        "**Transpose** moves the whole song up or down. See “Transpose a song”.",
        "**Marks** follows printed signs such as rit., a tempo and mf. Turn it off for a steady tempo and loudness. It is there only when the song has such marks."]] },
    { title: "See only some of the parts", full: true, body: [
      "Under **View** at the bottom, click a part to hide it or bring it back. Double-click it to see it alone. A staff disappears when neither of its parts is shown, so more music fits on the screen. One part always stays.",
      ["What you see and what you hear are separate. You can look at your own part and hear all four.",
        "Words that are printed only for a hidden part move to one that you see.",
        "Chord names and numbers still count all four parts.",
        "If a question in the Check tab is about a hidden part, that part comes back.",
        "PDF, MusicXML and MIDI files always have every part. A song that you open starts with all of them."]] },
    { title: "Transpose a song", full: true, body: [
      "Choose **Control** at the bottom. Under **Transpose**, **−** and **+** move the whole song by a half step, up to an octave. The key that you get stands between them, and **Original key** takes you back. The song sounds the same, only higher or lower, as if you had started from another note on the pitch pipe.",
      ["The music is written anew with the right key signature. Every note moves by the same number of letters and of half steps, so B up a whole step is C♯ and never D♭, and chords keep their shape on the page.",
        "Playing, the pitch pipe, new singing, and the clean copy, MusicXML and MIDI files all follow the new key.",
        "**Original page** and “Original pages with chords (PDF)” stay in the song's original key, because they show the printed page. The app says so there.",
        "Singing and learning tracks that you already have keep their key, and the app names it. Sing the song again to hear it in the new key. New learning tracks get a folder of their own, with the key in its name.",
        "Notes are easiest to compare with the printed page in the original key. Your corrections count in every key.",
        "Saving the project keeps the key you chose."]] },
    { title: "Practice a few measures over and over", body: [
      "Choose **Control** at the bottom, press **Loop**, and choose the first and last measure in the box that opens above it. They are shaded in the music, and **Play** repeats them without a gap. This works with every sound, sung tracks included.",
      ["Set a slower **Tempo** first if the place is hard. With “5% faster each time” or “10% faster each time”, the tempo then rises until it is back at the song's own.",
        "Under **Hear**, double-click your part to hear it alone, or turn it off and sing it yourself with the other three.",
        "If the song sings those measures more than once, the time through that you are in is repeated.",
        "The first button on the left goes back to the start of the loop.",
        "Press **Loop** again to play the whole song."]] },
    { title: "Order of singing", body: [
      "Repeats, endings, D.S., D.C., Coda and Fine are followed, and each verse gets its own words. If the song goes to the wrong place, correct it under “Repeats, tempo and loudness” (see “Checking and correcting”)."] },
  ] },
  { id: "check", title: "Checking and correcting", about: "Settle doubtful notes, and fix notes, words and signs", full: true, entries: [
    { title: "Answer the questions", body: [
      "The Check tab lists the places that the reader doubts. Open one to see three things: the printed measure, the notes as they are now, and other possible readings. Compare them with the page, and use **Hear it** if that helps.",
      ["**Commit this recommendation** keeps the note as it is now.", "**Commit this alternative** changes it to the other reading.", "**All of these match the page** settles several notes at once.", "**Skip** leaves the question for later. You never have to answer them all."],
      "Go by what is printed, not by what sounds usual. Arrangers write unusual chords on purpose."] },
    { title: "Correct a note that nobody asked about", body: [{ steps: [
      "Click the note in the music.", "In the Chord tab, press **Fix** beside the singer.", "Under “None of these?”, move the note with **Higher**, **Lower**, **♯** and **♭**, or change its length, its singer or its word.", "Listen, and press **Commit this alternative**. A new word is saved with **Change**."] },
      "“There is no note here” removes a note, and “Add a missing note” adds one. When a singer has no note in a chord, **Add** in the Chord tab does the same."] },
    { title: "Words that look misread", body: [
      "The Check tab also lists sung words that are not in the app's word list, such as “doyn” for “down”. They are orange in the music. No Claude key is needed for this.",
      ["**Change to** puts in a likely word. What another singer has at the same moment comes first. **Remove them** is there when notes or signs were read as words.", "**Compare with the page** goes through the words one at a time, beside the printed measure. Each button says what it does and what comes next. You can also type what is printed, or skip a word.", "**It is right** keeps a name or an unusual sound, and the app does not ask again."],
      "After the last word the list says how many you changed, kept and skipped, and leads back to the skipped ones. **Words you changed or kept** lists every answer with an **Undo** button.",
      "An answer counts wherever the same word stands. A misread word that is a real word too, such as “own” for “down”, is not found."] },
    { title: "Correct the words", body: [
      "Click a word in the music, or choose **Fix the words** in the Chord tab. You see all the words of one singer in that measure, with a column for each verse. Write one syllable for each note, and leave a note empty when the syllable before it is held.",
      "The printed words often stand there once for several singers. A singer who has none of their own sings them too, and the app says so. You don't have to copy them. If all singers should have the same words, for example because the reader took a tempo marking for a word of the tenor, choose **All together** at the top, put the line right and commit it once. If a singer sings the wrong ones, choose that singer at the top, choose to give that singer **words of their own** and write the right ones, or press the name of another singer beside **Same words as**. Then commit them. Words that you typed and did not commit are kept, and the app offers to commit them or throw them away. To make a singer hold a syllable while the others go on to a new word, type _ on that note. No Claude key is needed for any of this."] },
    { title: "Correct repeats, tempo and loudness", body: [
      "Click a chord in the measure and choose **Repeats, tempo and loudness**. Tick the signs that are printed there. The app shows at once in which order the song is then sung. In the same place you can add or remove marks such as rit. or mf."] },
    { title: "A measure that doesn't add up", body: [
      "If a singer's notes are longer or shorter than the measure, Check asks about it. Choose the lengths until the line below says that they add up. This matters most if you want the song sung, because the four parts would drift apart there."] },
    { title: "Correct the title, arranger, key, tempo or style", body: [
      "Choose the pencil beside the title at the top, or **Song details** in the menu. Everything about the whole song is there in one place, on four pages: **Title and notes**, **Key signature**, **Tempo** and **Swing**. Change what is wrong and choose **Commit these details**.",
      ["**Title** and **Arranger** appear at the top of the screen, on the clean copy and in MusicXML files. Name the people who made the music as the page does. Correcting a name doesn't change who owns the song, and copyright still applies.",
        "**Your notes** has room for anything you want to write about the song, with bold words, headings and lists. The notes are saved with the song and printed at the end of the clean copy.",
        "**Key signature** is what is printed at the start of each line. If a flat or a sharp was missed, choose the right signature. The app then corrects every note under it and works out the chords again. Notes with a sign of their own stay as they are. If the signature changes later in the song, use **Add a key change**. It moves no note on the staff: from that measure on, the notes follow the new signature.",
        "The app can't always tell that a ♮ is printed before a note. After you change the signature, it says which measures have new notes, so compare those with the page.",
        "The name of the **key** beside it, such as F major or D minor, is what the app hears. Choose another one if you know better.",
        "**Tempo** is how fast the song begins. You can count quarter notes, half notes or dotted quarters.",
        "**Swing** is how much longer the first of two eighth notes is than the second. See “Set how much a song swings”."],
      "To move the song to another key, use “Transpose a song” instead. Song details always speak of the key on the page."] },
    { title: "Change the tempo partway through", body: [
      "Click a chord where the new tempo begins, open **Repeats, tempo and loudness** in the Chord tab, and choose **Change the tempo from here on**. Type the new tempo and commit it. You can also use **Add a tempo change** in “Song details”, and choose the measure and the beat there.",
      ["The new tempo holds until the next one. To take it away, choose **Remove** beside it.",
        "The **Tempo** slider under **Control** still makes the whole song slower or faster, and the changes keep their proportion.",
        "Tempo changes and swing are heard while **Marks** is on under **Control**. The app turns it on when you change them.",
        "New singing by Synthesizer V follows them too. Tracks that were sung before keep their tempo until you sing the song again."]] },
    { title: "Set how much a song swings", body: [
      "Open **Song details** and choose **Swing**. With swing, the first of two eighth notes is longer and the second comes late, as in “doo-ba, doo-ba”. The page still shows even eighths, and the beat stays the same.",
      ["Move the slider from straight to hard swing. It stops at amounts that have a name, such as **Triplet**, where the first note is twice as long as the second. You can also click a name. With the arrow keys you can set anything in between.",
        "**Add a swing change** gives the song another amount from a measure and beat on.",
        "The picture shows one measure in the meter of your song. **Play the pattern** lets you hear it while you move the slider, at any tempo you like. **Straight, to compare** takes the swing out for a moment. **Hear it in the song** plays a few measures with the amount you chose, before you commit it.",
        "Only beats with two plain eighth notes swing. Triplets, and a dotted eighth with a sixteenth, are sung as written. In 6/8, 9/8 and 12/8 nothing changes, because the eighth notes are counted themselves.",
        "**How much swing is right?** tells what is known about it. Fast songs usually swing less than slow ones."],
      "Playing and new singing by Synthesizer V both follow the swing. Tracks that were sung before keep theirs until you sing the song again."] },
    { title: "Undo", body: [
      "Open **Settled** at the end of the Check tab, choose the place, and press **Undo my answer**. Changes by Claude have lists of their own there, each with an **Undo** button. The reading of the page itself is always kept, so nothing is lost."] },
  ] },
  { id: "claude-check", title: "Check with Claude", about: "Have Claude compare the notes with the page", full: true, entries: [
    { title: "What it does", body: [
      "Claude looks at pictures of the page and compares them with the notes that were read. It corrects what it is sure of, and asks you about the rest. It never overrides an answer of yours. It is optional, and it can be wrong too, so look over what it changed."] },
    { title: "Set it up", body: [{ steps: [
      "Get an API key from Anthropic, at platform.claude.com. This is separate from a Claude subscription, and you pay for what you use.",
      "Open a song that came from a PDF or a picture. At the end of the Check tab, choose **Set up a check**.",
      "Choose every measure, only the doubtful places, or only the measures you name, such as 81 or 85-87.",
      "If you think something is wrong, say so under **A hint or a request for Claude**, such as “In measure 12 the bass should sing ‘moon’, not ‘light’”. Naming only those measures keeps it cheap.",
      "Look at the estimated cost, set the amount at which it should stop, enter your key and choose **Start the check**."] },
      "In our trials a whole song cost between 25 cents and about $1.30. The app shows its estimate before it starts. The limit is approximate, because work under way is still finished."] },
    { title: "Afterward", body: [
      ["**Claude about your hint** says what it found and what it changed, if you gave it a hint. If the page is right and only the singing is out of date, it tells you to sing the song again.", "**Changed by the last check** lists what the newest check corrected, with **Show** and **Undo** for each.", "**Suggested by Claude** holds its questions. Nothing changes until you answer.", "**Changed by Claude before** lists the corrections of older checks.", "**Good to know** holds remarks that it could not turn into a correction."]] },
    { title: "What is sent", body: [
      "Pictures of the music, with any names or notes on them, the notes and words that were read, the words of the sung tracks, and your hint go to Anthropic. Anthropic may keep them for up to 30 days. Your key stays in the settings on this PC and is sent only to Anthropic. **Forget the key** removes it."] },
  ] },
  { id: "notes", title: "Notes for each part", about: "Your range, your landmarks and your own notes", entries: [
    { title: "Get to know your part", body: [
      "Open the Notes tab, and choose a part. **Range** shows its lowest and highest note, and where most of the singing lies. Its two ends are named above the bar. Below it, each small tick is a half step, and each long one is a C, where a new octave begins. All four parts share one scale, so you can compare them. When you transpose the song, the range moves with it.",
      "**Landmarks** are places worth knowing before you get there: larger steps while the chord changes, one note that stays through many chords, your first note in a new key, and notes only a half step from another singer's. Each says why it is listed and gives a tip. Click one to see it larger and marked in the music, and click it again to let go. **Hear it** plays those measures. The same step later in the song is listed once, with “also” and its measure.",
      "The app chooses landmarks by advice from barbershop arrangers and research on singing, and the tips follow published advice by coaches and teachers, who are named under About. How it weighs them is our own estimate. Places with a note that the reader doubts are left out until you settle it in the Check tab."] },
    { title: "Write your own notes", body: [
      "Under **My notes**, type what you want to remember, add a measure number if it is about one place, and press **Add**. Click a note with a measure to go there. Notes belong to the chosen part, and you can change or delete them at any time.",
      "Your notes are saved in the song file. Save the song to keep them. Anyone you give the file to can read them."] },
  ] },
  { id: "map", title: "The song map", about: "Draw the story of the song and plan how to tell it", full: true, entries: [
    { title: "Draw the story of the song", body: [
      "Every song tells a story, and a quartet has to tell the same one. **Song map** at the top puts a map in place of the music. Time runs from left to right, and feeling from calm at the bottom to strong at the top. Below it are the sections, the melody and the words, all on the same scale.",
      ["**Draw the line** with a finger, a pen or the mouse. It rises and falls as the feeling does. Draw over any part of it to change it.",
        "**Tap to write a note**, or click with the mouse. A yellow note is about the story: what you feel, what you see, what you want the audience to know. A blue one is about the singing, such as “Louder” or “Pause”. Drag a note to move it, and tap it to change it.",
        "**Emotion wheel**, the button with the colored wheel, helps when you can't name a feeling. Spin it with a finger, the mouse or the up and down arrow keys. The broad feelings are near the middle, and the finer ones toward the edge. Tap a word and add it. It goes into the note you have open, or else where you tap on the map next.",
        "Look closer with **+** and **−**, with two fingers, or with Ctrl and the mouse wheel. Up close, each word stands under its note. Farther away, the words wrap by phrase and then by section, and notes without room become dots that open when you tap them.",
        "Drag the small handles at the right edge, between the sticky notes, the line, the melody and the words, to give each more or less space. The up and down arrow keys move a handle too. Double-click one for its usual size, or press **Usual sizes** for all.",
        "**Mark the high point** puts a flag where you tap next.",
        "**Dissonance** adds a green line for the chords, so that you can compare it with yours. See “See how dissonant the chords are”.",
        "**Undo** and **Redo** above the map take back a change to it, or bring it back.",
        "Click the melody to hear the song from that phrase. A ball rides along your line while it plays.",
        "**PDF** above the map saves the whole map on one landscape page, to print or to send to people who don't have the app. It asks for the page size first. Every note and everything you wrote about the sections is on the page in full. A long song is easier to read on a larger page, such as Tabloid or A3. A map without a line prints too, so that you can draw on paper."],
      "The melody is the one that the yellow line in the music follows. See “Who has the melody”."] },
    { title: "See how dissonant the chords are", body: [
      "Press **Dissonance** above the map. A thin green line shows how the chords move between consonant at the bottom, where they sound at rest, and dissonant at the top, where they rub. Press it again to hide the line. The line does not change yours, and nothing says that the two have to agree.",
      "The scale comes from a published study: 30 people, half of them trained musicians, rated every chord of two, three and four notes (Bowling, Purves and Gill, 2018). A major chord is near the bottom, a barbershop seventh in the middle, and a diminished seventh higher up. They heard each chord alone, so the line does not know where a chord wants to go next.",
      "The app looks up the notes that sound together, not the name of the chord. So a chord name with a question mark makes no difference. Where a note itself may be misread, the line is dotted: settle the note in the Check tab, and the line follows. There is no line where one voice sings alone.",
      "Seen from afar, the line shows the mean of neighboring chords. Look closer with **+** to see each one. The **PDF** has the green line too while it is turned on."] },
    { title: "Make an interpretive plan", body: [
      "The panel beside the map, or under it in a narrow window, has two tabs. **Seven steps** is about the whole song, from finding the sections to writing down what the line means. Do them in any order, and leave out what you don't need. **By section** is about one section at a time. Click a section under the line to open it there and give it a name, to say what happens there and what is new when it comes back, to mark the hook, or to join it with the one before. **Start a new section here**, under a phrase, divides it at that phrase.",
      "What you write about a section is marked at its right end on the map: 📝 for what happens there, and ✨ for what is new. Point at an icon or tap it to read the text. **Show the story** above the map shows all of these texts at once, under their sections.",
      "The app suggests the sections. Those with the same letter have the same melody, so a song can turn out as A A B A or A B A C. Verses with the same tune share a letter although their words differ, and their names tell them apart. It goes by the lead's notes, and it can miss a melody that the arranger varied. Change what doesn't fit. Everything else is yours to decide: the app does not interpret the song.",
      "The steps follow published advice, which is named in each step and under About. The map does not change how the song is played or sung. It is saved in the song file, so save the song to keep it."] },
  ] },
  { id: "first", title: "First pitch", about: "Find your first note from the pitch pipe", entries: [
    { title: "Find your first note from the pitch pipe", body: [{ steps: [
      "Open the First pitch tab, and choose your part under “I sing”.",
      "Press **Blow** to hear the key note. You can also click any note on the picture of the pipe. Choose whether the pipe goes from E to E or from A to A.",
      "Hum the key note where it is comfortable for you. Then choose one of the three ways below, and press **Practice**."] },
      "In a practice, the app gives you a silent moment to hear your note in your head, and then plays it so that you can check. “Time for each” sets how long the silence is."] },
    { title: "Three ways to get there", full: true, body: [
      ["**Straight to your note** goes from the key note to yours in one step. It names the interval, and a well-known tune that begins with it if there is one.",
        "**Build the chord** adds one singer after another, as in a bell chord. Each finds a note by listening to the others.",
        "**Back up from home** starts at the first chord on the key note, and goes back from there to the beginning of the song."],
      "Tick a part under “Use do re mi to find the note” if that singer would rather walk up or down the scale than jump."] },
    { title: "Sing it yourself", body: [
      "Tick **Leave out my note, so that I can sing it**, and the other three hold the chord for you. If the app has the wrong key, choose another under “Key”. The pitch pipe at the start of learning tracks follows that choice."] },
  ] },
  { id: "sing", title: "Singing with Synthesizer V", about: "Have the four parts sung on your PC", full: true, entries: [
    { title: "What Synthesizer V adds", body: [
      "Quartet Theory can play the notes of a song by itself, but it can't sing the words. Synthesizer V Studio 2 Pro can. It is a singing program that you buy from [Dreamtonics](https://store.dreamtonics.com/product/synthesizer-v-studio-2-pro/), its maker. If it is on your PC, the app can use it for two more things:",
      ["**Sing the song**: you hear all four parts with their words, together or one at a time.", "**Make learning tracks**: a full set for you and your quartet, such as your part alone or everyone but you. See “Learning tracks”."],
      "You don't need it for anything else. Without it you can still read, hear and correct songs, study the chords, find your first note, draw the song map, and play learning tracks that you already have or get from your chorus."] },
    { title: "What you need", body: [
      "Synthesizer V Studio 2 Pro, version 2.1.1 or newer, with at least one voice that sings in English. It is made and sold by Dreamtonics, not by us. If the app finds it, there is a Sing tab. “About” in the menu says what was found.",
      "The voices are synthetic. They are meant for practice, for hearing how the parts fit together, and not in place of singers."] },
    { title: "Before you begin", body: [
      "Settle the open questions in the Check tab first, above all measures that don't add up. The Sing tab names those. Set the tempo that you want in “Beats a minute”, and choose **Send to Synthesizer V**."] },
    { title: "Choose who sings", body: [
      "Choose a voice for each part. The app remembers them for the next songs. If a voice is missing, use it once for a track in Synthesizer V, save that project, and add it with **Add a voice from a project**. There are two ways to sing:"
      , ["**By the Synthesizer V plugin**: this is how it starts out. Press **Sing this song**, and the app does the rest. It takes a few minutes, depending on the song and your PC, and you can go on using the app. With about 9 GB of free memory, all four parts are sung at the same time.",
        "**In the Synthesizer V program**: choose this under **Settings** in the menu. It takes more steps, but you can make your own changes to the tracks, such as the timing, the pitch or the sound of a voice. The app writes the project and opens it there. Change what you like, then export the four tracks into the folder that is shown. The app picks them up by itself."]] },
    { title: "Listen and keep it", body: [
      "The singing appears as **Sung tracks** under **Hear** at the bottom, beside Sound. Save the song to keep it. If you correct notes later, press **Sing it again** so that the singing matches. **Tempo**, under **Control** at the bottom, slows the tracks down for practice without singing again. For learning tracks in another tempo, sing the song again. The tempo stands beside that button. In the Synthesizer V program, send the song again instead. “About how it is sung” lists anything that could not be sung as written."] },
  ] },
  { id: "tracks", title: "Learning tracks", about: "Make, play and mix tracks for practice", entries: [
    { title: "Make them", full: true, body: [
      "Once the song has been sung, choose **Make learning tracks** in the Tracks tab, or use the last step in the Sing tab. You get 17 MP3 files: the full mix, and four for each part. If you make them again, for example after singing the song again, the ones before move to a folder called “Earlier” inside the song's folder. You can still play them: choose them under “Folder” in the Tracks tab. Delete them there when you no longer want them.",
      ["**Solo**: the part by itself.", "**Missing**: only the other three, so that you can sing yours.", "**Predominant**: the part louder than the others.", "**Left**: the part in the left ear and the others in the right."],
      "Each track begins with the key note on a pitch pipe. If it is the wrong note, choose the key in the First pitch tab first, and make the tracks again."] },
    { title: "Play them", body: [
      "The Tracks tab lists the tracks of the open song. Click one to play it. When you change to another, it goes on from the same place. The slider between left and right changes how much you hear of each ear's channel. The chord and the words light up in the music while a track plays.",
      "If the song has more than one set of tracks, choose one under “Folder”. The app remembers your choice for this song, and a separate one for each key."] },
    { title: "Mix your own", full: true, body: [
      "Under “Mix your own”, each voice has a slider that you can move while it plays. This needs the four solo tracks, or the singing in the song. Without them, the sliders are gray. To change how loud the voices are inside one chord, see “Adjust the balance yourself”."] },
    { title: "Use tracks that you already have", body: [
      "Tracks that others made work too, in the simple view and in the full view. Open the song, and then its Tracks tab. There are three ways:",
      ["Choose **Add tracks** and pick the sound files, or drop them on the window. The app copies them into the folder of the song.",
        "If you keep tracks in a folder of your own, choose **Look in another folder**. The app then finds the tracks of every song there.",
        "If your chorus has them on its website, see “Get tracks from your chorus's website”."],
      "The app goes by the title and the file name, and asks when it is not sure. A name such as “Lead solo” or “Bass missing” tells it which part a track is for. If it chose the wrong tracks, open “Not the right tracks?”. Changing a folder never moves or deletes a file.",
      "If OneDrive, Google Drive, Dropbox, Box or iCloud keeps a folder on this PC, it is listed there. Go to the folder with your tracks and choose **Use this folder**. A track that is only in the cloud is downloaded by that service when you play it.",
      "None of this needs Synthesizer V."] },
    { title: "Get tracks from your chorus's website", body: [
      "Many choruses keep their tracks on a website made with HarmonySite. The app can list those of the open song, if the chorus lets programs read them.",
      { steps: ["Open “Get tracks from your chorus's website” at the bottom of the Tracks tab, enter the address of the website, and choose **Continue**.", "Sign in with the user name and password that you use there. You see what your login may see.", "Choose **Add** beside a track, or add all of them. They are copied into the folder of the song."] },
      "If the title on the website is only close, it stands under “Close matches” at the top of the list of songs. Below it are all songs from A to Z. Type a part of a title to make the list shorter. Videos and files that are kept elsewhere open in your browser.",
      "Your password goes only to that website, over a safe connection. With **Stay signed in on this computer**, your computer keeps it locked for your account. **Sign out** removes it.",
      "Tracks are for the members of the chorus. Ask before you pass them on."] },
    { title: "Get tracks from other websites", body: [
      "If your chorus's website doesn't let the app read its tracks, choose **Open the website**, download the tracks in your browser, and come back. The app offers to add what is new in your Downloads folder. **Watch my Downloads folder** does the same for any other website.",
      "The app copies the files and leaves the downloads where they are. It looks into that folder only after you ask for it, and until you close the app.",
      "On a site made with HarmonySite, the administrator can ask HarmonySite to turn on the API. It is off until someone asks. Then the tracks appear in the app."] },
  ] },
  { id: "connect", title: "Connect Claude", about: "Ask the Claude app for changes in your own words", full: true, entries: [
    { title: "Ask in your own words", body: [
      "The Claude app on your PC can work on the song that is open here. It uses your normal Claude plan and no key. Set it up once with **Connect Claude** in the menu. Then keep this app open, start a new chat in the Claude app on this PC, and ask.",
      "What you set up is a plugin. The Claude app knows it only after you quit it completely and start it again."] },
    { title: "What you can ask", body: [
      ["**About the music**: “Why is this chord a seventh?”", "**Small changes**: “Swap the lead and the baritone in measure 12.” Each one shows in the music at once, and is listed in Check with an Undo button.",
        "**A folder**: “Make song files from everything in Documents, Sheet music.” Claude opens one song after another, compares it with the page, and saves a song file beside it. At the end it says which measures are still doubtful.",
        "**A songbook**: “Open ‘Aura Lee’ from the songbook in my Documents folder.” Claude opens only that song.",
        "**Bigger changes**: “Remove the key change.” These make a new version, and your song stays as it was."]] },
    { title: "Before you rely on a bigger change", body: [
      "Claude can misjudge what sounds good. The app checks the new notes for range, crossed parts and incomplete chords, but only singers can say whether they are good. Sing it through first, and treat it as an idea to try and not as a finished arrangement. An arrangement that belongs to someone else needs their permission before you change it."] },
    { title: "What Claude gets to see", body: [
      "When you ask, Claude gets the notes, words and chords it needs, and pictures of the printed page. In a folder that you name, it also gets the names of the folders and music files. This goes to Anthropic as part of your chat. Nothing is sent until you ask."] },
  ] },
  { id: "save", title: "Saving and sharing", about: "Song files, PDFs, MusicXML and MIDI", entries: [
    { title: "Save and Save as", body: [
      "A song file (.barbershop) holds everything: the original pages, your corrections, the key you chose, your notes, the song map and any singing. Both are in the menu with the three lines.",
      ["**Save** brings the song file up to date that you opened, or saved last, without asking for a name. A song that has no file yet, such as a PDF that was just read, gets a folder and a name first.",
        "**Save as…** puts the song in a new file, with a folder and a name you choose. The file you opened stays as it was when you saved it last, and you go on in the new one."],
      "The first time you save a song after opening it, a small window may ask “Save changes to” and the name of the file. Choose “Save changes” there. With “Cancel”, nothing is saved.",
      "Songs are not saved by themselves. The app warns you before you open another song or close the window."] },
    { title: "Export for other programs", full: true, body: [
      "**Export**, in the same menu, always makes a new file and leaves the song file alone:",
      ["**Original pages with chords (PDF)**: the pages as they were, with chord names and numbers added. The line through the melody and the colors of the balance are there if they are turned on under **View**. Nothing that is printed is covered or removed.",
        "**Clean new copy (PDF)**: the music drawn again. The app first asks whether to show chord names, chord positions, balance and the melody line. The copy has everything that is printed around the music: title, credits, copyright, and notes from any page. At the end it says what Quartet Theory added, and lists what you asked Claude to change and a new key. Your own corrections count as what the original says, so they are not listed. If you changed something on purpose, describe it in the box of that question. It is listed too, and kept with the song. What you wrote under **Your notes** in “Song details” comes after that. Below that, half a page is ruled for your own notes.",
        "**MusicXML**: for notation programs such as MuseScore.",
        "**MIDI**: one track for each part, with the words."],
      "The song map has a PDF of its own, with the button **PDF** above the map. See “Draw the story of the song”."] },
    { title: "Before you share", body: [
      "Saving a copy does not give you the right to pass it on. If a song or an arrangement is under copyright, ask the owner before you share it. See “Copyright and AI”."] },
  ] },
  { id: "keys", title: "Keyboard", about: "What the keys do", entries: [
    { title: "Shortcuts", body: [
      ["**Space** plays and stops the song.", "**Ctrl and S** saves the song, and **Ctrl, Shift and S** saves it as a new file.", "**Left and right arrow** go to the note before or after. In a box where you type, in a list, or on a slider such as Tempo, they keep their usual meaning.", "**Enter** plays the chosen chord again.", "**Escape** stops the sound and lets go of the chord. It also closes a window like this one.", "**Tab** goes from one control to the next."],
      "On the emotion wheel, the up and down arrows turn it, left goes to a broader feeling and right to a finer one. With Ctrl and the mouse wheel you change the size of the music, the original page or the song map, whichever is under the mouse."] },
  ] },
  { id: "problems", title: "If something goes wrong", about: "A bad reading, no sound, and other trouble", entries: [
    { title: "The song was read badly", body: [
      ["Try a better scan, or a PDF straight from the notation program.", "Check that the page has two staves with two parts on each. Other layouts can end up with the wrong singers.", "If a few measures are wrong, correct them in Check. If many are, a check with Claude can save time."]] },
    { title: "There is no sound", body: [
      ["Choose **Hear** at the bottom, and make sure that the parts are turned on. A part that is off is crossed out.", "Look at the volume in Windows, and at which speaker or headphones it uses.", "If “Sung tracks” is chosen under Sound, try another sound."]] },
    { title: "There is no Sing tab", full: true, body: [
      "The app did not find Synthesizer V Studio 2 Pro, or its features are switched off. “About” in the menu says which. You can change it under **Settings**."] },
    { title: "The song can't be sung", full: true, body: [
      "The message names the measure and the part. If the notes there don't add up, choose **Fix it myself** or, with your own key, **Have Claude fix it**. If a note stays silent in the singing, “About how it is sung” says where. Singing the song again often helps."] },
    { title: "Claude doesn't find the app", full: true, body: [
      ["Keep this app open with a song in it.", "In the Claude app, open Customize, then Plugins, and see whether Quartet Theory is there and turned on. If not, add it again with **Connect Claude** in the menu.", "Quit the Claude app completely, start it again, and ask in a new chat. Closing its window may not be enough: if Claude still has an icon near the clock, right-click it and choose Quit.", "Update the Claude app. If an ordinary chat still doesn't find this app, try a Cowork task.", "If you moved this app or changed PCs, save the plugin again and replace the old one."]] },
    { title: "A virus scanner stops the app", body: [
      "New programs are sometimes stopped only because few people have them yet. Go on only with a copy from the Microsoft Store or from this project. If a part was removed, the app says which. Restore it in your virus scanner, or install the app again. Your songs stay."] },
    { title: "Report a problem or suggest something", body: [
      "Open **About** in the menu and choose **Report a problem or suggest something**. A short form by Google opens in your browser. You need no account. Your answers go to the developer. You can also say how you like the app, and whether you may be quoted, with or without your name. Name the version that “About” shows, and say what you did and what happened. The app adds nothing by itself.",
      "If you use GitHub, you can open an issue there instead. Everyone can read it, so leave out private details, and don't attach music that is under copyright."] },
    { title: "Ask the developer", body: [
      "For a question, write to QuartetTheoryApp@gmail.com. **Copy the address** in “About” puts it on the clipboard, so that you can paste it into your email program."] },
  ] },
  { id: "rights", title: "Copyright and AI", about: "What you may share, and what to leave to people", entries: [
    { title: "Respect copyright", body: [
      "Most barbershop songs and arrangements belong to someone, even when a PDF of them is easy to find. Use this app with music that you have a right to use.",
      ["Get a paid copy for every singer.", "Ask the owner before you copy or share the music, change the arrangement, or make or share recordings and learning tracks of it. Your chorus, or the publisher, can often tell you what is already allowed.", "Keep the names of the songwriters and the arranger, and the copyright notice, on every copy.", "Having an AI make the change does not make it yours, and does not replace permission."],
      "The rules differ from country to country, and this is not legal advice."] },
    { title: "Use AI to learn, and leave the art to people", body: [
      "Please don't use AI to make expressive art. Use it as a learning aid that helps you become a better artist: to understand why a chord rings, to learn your part, or to train your ear. Leave the arranging, the interpretation and the performing to people. That is what the hobby is for.",
      ["If you want a new arrangement or a new tag, work with an arranger.", "Use the synthetic voices to learn your part, and don't pass them off as singers.", "If AI had a part in something you share, say so.", "AI makes mistakes. Check what matters against the page, and trust your ears."]] },
  ] },
];

const SEARCH = "guide-search";
/** Where the person was reading, for the next time. No topic means the overview. */
let last: { topic: string | null; at: number } = { topic: null, at: 0 };

/** Opens the guide where it was left. In the simple view, the topics that need the full view come last, and what needs it is marked. */
export function openGuide(root: HTMLElement, simple = false): void {
  const isFull = (id: string): boolean => GUIDE.find((t) => t.id === id)!.full === true;
  const groups = simple ? [...GROUPS.map((g) => ({ ...g, topics: g.topics.filter((id) => !isFull(id)) })).filter((g) => g.topics.length), { title: "Only in the full view", topics: GROUPS.flatMap((g) => g.topics).filter(isFull) }] : GROUPS;
  const order = groups.flatMap((g) => g.topics).map((id) => GUIDE.find((t) => t.id === id)!)
    .map((t) => simple && !t.full ? { ...t, entries: [...t.entries.filter((e) => !e.full), ...t.entries.filter((e) => e.full)] } : t);
  const link = (text: string, topic: string | null, entry?: string): HTMLElement => h("button", { type: "button", class: "link", onclick: () => go(topic, entry) }, text);
  /** A link to a topic or an entry with this title, but not from the entry itself. */
  const linkFrom = (from: string) => (title: string): HTMLElement | null => {
    const topic = order.find((t) => t.title === title) ?? order.find((t) => t.entries.some((e) => e.title === title));
    return topic && title !== from ? link(title, topic.id, topic.title === title ? undefined : title) : null;
  };
  const parts = order.map((t, i) => {
    const entries = t.entries.map((e) => h("section", { class: "entry", tabindex: -1 }, h("h4", {}, e.title, simple && !t.full && e.full && h("span", { class: "needs-full" }, "Full view")), ...prose(e.body, linkFrom(e.title))));
    const beside = h("p", { class: "guide-next" }, i > 0 && h("span", {}, "Previous: ", link(order[i - 1].title, order[i - 1].id)), i < order.length - 1 && h("span", {}, "Next: ", link(order[i + 1].title, order[i + 1].id)));
    return { t, entries, beside, el: h("section", { class: "topic", id: `guide-${t.id}`, "aria-labelledby": `guide-${t.id}-title` }, h("h3", { id: `guide-${t.id}-title`, tabindex: -1 }, t.title), simple && t.full && h("p", { class: "needs-full" }, "This needs the full view. To get it, close this guide and choose ", h("strong", {}, "Show everything"), " at the top."), ...entries, beside) };
  });
  const overview = h("div", { class: "guide-overview" }, ...groups.map((g) => h("section", {}, h("h3", {}, g.title), h("ul", {}, ...g.topics.map((id) => {
    const t = GUIDE.find((x) => x.id === id)!;
    return h("li", {}, h("button", { type: "button", onclick: () => go(id) }, h("strong", {}, t.title), h("span", {}, t.about)));
  })))));
  const none = h("p", { class: "hint", hidden: true });
  const body = h("div", { class: "help-body", tabindex: 0, role: "region", "aria-labelledby": "guide-title", onscroll: () => { if (!find.value.trim()) last.at = body.scrollTop; } }, overview, ...parts.map((p) => p.el), none);
  const links = parts.map((p) => h("button", { type: "button", onclick: () => go(p.t.id) }, p.t.title));
  const nav = h("nav", { "aria-label": "Topics" }, h("button", { type: "button", class: "guide-all", onclick: () => go(null) }, "All topics"),
    ...groups.map((g) => h("div", {}, h("p", {}, g.title), ...links.filter((_, i) => g.topics.includes(parts[i].t.id)))));
  const main = h("div", { class: "guide-main" }, nav, body), said = h("p", { class: "visually-hidden", role: "status" });

  /** Shows a topic, or the overview, and ends a search. */
  function go(topic: string | null, entry?: string): void {
    find.value = "";
    last = { topic, at: 0 };
    show();
    const part = parts.find((p) => p.t.id === topic), to = entry === undefined ? undefined : part?.entries[part.t.entries.findIndex((e) => e.title === entry)];
    to?.scrollIntoView();
    (to ?? part?.el.querySelector<HTMLElement>("h3") ?? body).focus({ preventScroll: true });
  }
  /**
   * Shows what was chosen, or with words in the search box every entry of the guide that holds all of them. A match in the title
   * of a topic shows all of it.
   */
  function show(): void {
    const wanted = find.value.toLowerCase().split(/\s+/).filter(Boolean), searching = wanted.length > 0;
    let count = 0;
    parts.forEach((p, i) => {
      for (const e of p.entries) {
        const text = `${p.t.title} ${e.textContent}`.toLowerCase();
        e.hidden = !wanted.every((w) => text.includes(w));
        if (!e.hidden) count++;
      }
      const found = p.entries.some((e) => !e.hidden);
      p.el.hidden = searching ? !found : p.t.id !== last.topic;
      p.beside.hidden = searching;
      links[i].disabled = !found;
      if (!searching && p.t.id === last.topic) links[i].setAttribute("aria-current", "page"); else links[i].removeAttribute("aria-current");
    });
    overview.hidden = searching || last.topic !== null;
    main.classList.toggle("at-overview", !overview.hidden);
    none.hidden = count > 0;
    none.textContent = said.textContent = count ? "" : `Nothing was found for “${find.value.trim()}”. Try another word.`;
    if (count && searching) said.textContent = `${count} ${count === 1 ? "part" : "parts"} of the guide found.`;
    body.scrollTop = searching ? 0 : last.at;
    paint(wanted);
  }
  /** Colors the words that were found, where the browser can do that without changing the text. */
  function paint(wanted: string[]): void {
    if (typeof Highlight === "undefined") return;
    CSS.highlights.delete(SEARCH);
    const ranges: Range[] = [], walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n && wanted.length; n = walk.nextNode()) for (const w of wanted) {
      const text = n.textContent!.toLowerCase();
      for (let at = text.indexOf(w); at >= 0; at = text.indexOf(w, at + w.length)) { const r = new Range(); r.setStart(n, at); r.setEnd(n, at + w.length); ranges.push(r); }
    }
    if (ranges.length) CSS.highlights.set(SEARCH, new Highlight(...ranges));
  }

  const find = h("input", { type: "search", id: SEARCH, placeholder: "Such as repeat or pitch pipe", autocomplete: "off", spellcheck: "false", oninput: show });
  const dialog = h("dialog", { class: "help guide", "aria-labelledby": "guide-title", onclose: () => { paint([]); dialog.remove(); } },
    h("div", { class: "guide-top" }, h("h2", { id: "guide-title" }, "User guide"), h("label", { class: "field", for: SEARCH }, "Search all topics", find)), said, main,
    h("form", { method: "dialog" }, h("button", { class: "strong" }, "Close")));
  suit(dialog);
  root.append(dialog);
  dialog.showModal();
  show();
  body.focus({ preventScroll: true });
}
