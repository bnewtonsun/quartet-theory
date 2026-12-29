/** The user guide in the menu. It is part of the app, so it opens without the internet. */
import { h } from "./dom.ts";
import { type Block, prose } from "./prose.ts";

export interface Entry { title: string; body: Block[] }
export interface Topic { id: string; title: string; entries: Entry[] }

/** What the app sends and reads has to agree with "Privacy" in README.md. Words in quotation marks are on the screen. */
export const GUIDE: Topic[] = [
  { id: "start", title: "Getting started", entries: [
    { title: "What the app does", body: [
      "Quartet Theory reads barbershop sheet music and shows you how its chords work. It names every chord, numbers each singer's place in it, and plays and explains it. It also helps you find your first note, practice with learning tracks and save a copy of the music with the chords written in.",
      "Everything runs on your PC. You need no account, and no internet except for the optional work with Claude."] },
    { title: "Your first five minutes", body: [{ steps: [
      "Pick a PDF of barbershop sheet music. If you have none at hand, **Find free barbershop music** on the start screen opens the free sheet music of the Barbershop Harmony Society in your browser. Download a song there.",
      "Choose **Open a song** and pick the PDF. Reading takes about a minute a page, and more on a slow PC.",
      "Click any note. You hear its chord, and the panel on the right shows who sings what.",
      "Choose **One by one** in the panel to hear the chord built from the bottom up, or **Explain aloud** to have it explained.",
      "Press the space bar to play the song. Press it again to stop."] }] },
    { title: "What is optional", body: [
      ["**Claude**, an AI made by Anthropic, can compare the notes with the printed page, or make changes that you ask for. See “Check with Claude” and “Connect Claude”.",
        "**Synthesizer V Studio 2 Pro**, a singing program that you buy separately, can sing the four parts. The Sing tab appears only when it is found on your PC.",
        "Everything else works without either of them."]] },
  ] },
  { id: "open", title: "Opening music", entries: [
    { title: "What you can open", body: [
      ["**PDF files**, from a notation program or a scanner.", "**Pictures of a page**, as PNG or JPEG.", "**Songs you saved** in this app. Their names end in .barbershop.", "**MusicXML files** from a notation program, also compressed ones (.mxl)."],
      "Open the menu with the three lines at the top and choose **Open**, or drop the file anywhere on the window. MIDI files can be saved but not opened."] },
    { title: "How long reading takes", body: [
      "The app reads a PDF or a picture page by page. Expect about a minute a page, and more on a slow PC. A window shows how far it is, and you can cancel. Save the song afterward, so that it never has to be read again."] },
    { title: "Getting a good reading", body: [
      ["The app is made for barbershop music as it is usually printed: two staves, with tenor and lead on the upper one and baritone and bass on the lower one.",
        "A PDF from a notation program reads best. For paper, a straight, sharp scan is better than a photo.",
        "Handwritten music, faint copies and pages full of pencil marks give more mistakes.",
        "Repeats, numbered verses, codas, tempo words and loudness marks are read too, but look them over."],
      "No reading is perfect. The app marks the notes it doubts, but a wrong note can also go unmarked. See “Checking and correcting”."] },
  ] },
  { id: "screen", title: "Reading the screen", entries: [
    { title: "The music", body: [
      ["**The name above the staff** is the chord. It stays in force until the next name.",
        "**The blue number beside a note** is its place in the chord: 1 is the root, 3 the third, 5 the fifth, ♭7 the seventh of a barbershop seventh.",
        "**An orange name with a question mark** is a best guess. Click the chord to see what else it could be.",
        "**An orange ring** marks a note that the reader doubts. It waits for you in the Check tab.",
        "**A dashed blue ring** marks a note that was corrected, and blue words were corrected too.",
        "**Green behind a note** shows how loud it should be in its chord: the deeper the green, the louder."],
      "Use **−** and **+** at the bottom to change the size of the music, or hold Ctrl and turn the mouse wheel over it. Drag the border of the panel to make it wider or narrower, and double-click the border for the usual width."] },
    { title: "The original page", body: [
      "**Original page** at the top shows the printed page beside the music. The chosen chord is marked there. While the song plays, a blue band moves along and the pages turn by themselves. Use **−** and **+** above the page to change its size, or hold Ctrl and turn the mouse wheel. Drag an enlarged page to move it, and click the percentage to fit it to the width again. The button is there when the song came from a PDF or a picture."] },
    { title: "The tabs on the right", body: [
      ["**Chord** explains the chord you chose.", "**Check** lists the notes to look at. The number on it says how many questions are open.", "**First pitch** helps you find your first note from the pitch pipe.",
        "**Sing** has the song sung by Synthesizer V. It is there only when that program is found.", "**Tracks** plays the learning tracks of the song."]] },
  ] },
  { id: "chords", title: "Understanding chords", entries: [
    { title: "Hear and see one chord", body: [
      "Click a note. The Chord tab shows each singer's note, its number and its name in the chord, and then says in words how the chord is built and what it does in the key. Above that, choose how you want to hear it:",
      ["**Chord**: all four notes together.", "**One by one**: from the lowest note up, and then together.", "**Explain aloud**: a voice names the chord and each singer's part in it."],
      "“Outside the chord” and × mean that a note only passes through. “Role in the key” uses Roman numerals: I is the home chord, V7 the seventh chord that leads back to it.",
      "Choose **Unselect**, press Escape or click an empty place to let go of the chord."] },
    { title: "The circle of fifths", body: [
      "Neighbors on the circle are a fifth apart. Barbershop harmony often moves around it one step at a time toward the home key, which has a ring around it. The red path shows the last few chords, and the larger a circle, the more often the song uses that root. Click a root to go to its next chord in the song."] },
    { title: "Chord runs", body: [
      "“Chord runs in this song” lists places where the harmony follows a known pattern, such as several steps around the circle of fifths. Click one to hear it by itself and have it explained."] },
    { title: "Balance: how loud each note should be", body: [
      "Some notes of a chord should be stronger than others, so that the chord rings and the melody stays clear. **Show** under Balance colors the notes by that, and the Chord tab says why. **Hear** plays them that way. The order comes from published barbershop advice, and the amounts are our own estimate. Your director and your ears decide."] },
    { title: "Change the name of a chord", body: [
      "The same notes can often have more than one name. The app chooses by the bass note, the key and the chords around it. If you know better, open **Change this name** in the Chord tab, and pick one of the other names or set the root and the kind yourself. The chords around it are then worked out again. You can go back to the app's name at any time."] },
  ] },
  { id: "play", title: "Playing a song", entries: [
    { title: "The controls at the bottom", body: [
      ["**Play** starts and stops the song. Drag the slider to go to another place. While it plays, the chord and the words being sung light up.",
        "**Tenor, Lead, Baritone, Bass** turn a part off and on. Double-click a part to hear it alone.",
        "**Transpose** moves the whole song up or down. See “Transpose a song”.",
        "**Tempo** sets the speed in beats a minute.",
        "**Sound** chooses voices, piano or organ. **Sung tracks** is there too when Synthesizer V has sung the song.",
        "**Marks** follows printed signs such as rit., a tempo and mf. Turn it off for a steady tempo and loudness. It is there only when the song has such marks."]] },
    { title: "Transpose a song", body: [
      "Under **Transpose** at the bottom, **−** and **+** move the whole song by a half step, up to an octave. The key that you get stands between them, and **Original key** takes you back. The song sounds the same, only higher or lower, as if you had started from another note on the pitch pipe.",
      ["The music is written anew with the right key signature. Every note moves by the same number of letters and of half steps, so B up a whole step is C♯ and never D♭, and chords keep their shape on the page.",
        "Playing, the pitch pipe, new singing, and the clean copy, MusicXML and MIDI files all follow the new key.",
        "**Original page** and “Original pages with chords (PDF)” stay in the song's original key, because they show the printed page. The app says so there.",
        "Singing and learning tracks that you already have keep their key, and the app names it. Sing the song again to hear it in the new key. New learning tracks get a folder of their own, with the key in its name.",
        "Notes are easiest to compare with the printed page in the original key. Your corrections count in every key.",
        "Saving the project keeps the key you chose."]] },
    { title: "Order of singing", body: [
      "Repeats, endings, D.S., D.C., Coda and Fine are followed, and each verse gets its own words. If the song goes to the wrong place, correct it under “Repeats, tempo and loudness” (see “Checking and correcting”)."] },
  ] },
  { id: "check", title: "Checking and correcting", entries: [
    { title: "Answer the questions", body: [
      "The Check tab lists the places that the reader doubts. Open one to see three things: the printed measure, the notes as they are now, and other possible readings. Compare them with the page, and use **Hear it** if that helps.",
      ["**Commit this recommendation** keeps the note as it is now.", "**Commit this alternative** changes it to the other reading.", "**All of these match the page** settles several notes at once.", "**Skip** leaves the question for later. You never have to answer them all."],
      "Go by what is printed, not by what sounds usual. Arrangers write unusual chords on purpose."] },
    { title: "Correct a note that nobody asked about", body: [{ steps: [
      "Click the note in the music.", "In the Chord tab, press **Fix** beside the singer.", "Under “None of these?”, move the note with **Higher**, **Lower**, **♯** and **♭**, or change its length, its singer or its word.", "Listen, and press **Commit this alternative**. A new word is saved with **Change**."] },
      "“There is no note here” removes a note, and “Add a missing note” adds one. When a singer has no note in a chord, **Add** in the Chord tab does the same."] },
    { title: "Correct the words", body: [
      "Click a word in the music, or choose **Fix the words** in the Chord tab. You see all the words of one singer in that measure, with a column for each verse. Write one syllable for each note, and leave a note empty when the syllable before it is held.",
      "Each singer can have words of their own. The printed words often stand there once for several singers, so a singer may have none here and still sing them. If a singer sings the wrong ones, choose that singer at the top and write the right ones, or press the name of another singer beside **Same words as**. Then commit them. To make a singer hold a syllable while the others go on to a new word, type _ on that note. No Claude key is needed for any of this."] },
    { title: "Correct repeats, tempo and loudness", body: [
      "Click a chord in the measure and choose **Repeats, tempo and loudness**. Tick the signs that are printed there. The app shows at once in which order the song is then sung. In the same place you can add or remove marks such as rit. or mf."] },
    { title: "A measure that doesn't add up", body: [
      "If a singer's notes are longer or shorter than the measure, Check asks about it. Choose the lengths until the line below says that they add up. This matters most if you want the song sung, because the four parts would drift apart there."] },
    { title: "Undo", body: [
      "Open **Settled** at the end of the Check tab, choose the place, and press **Undo my answer**. Changes by Claude have lists of their own there, each with an **Undo** button. The reading of the page itself is always kept, so nothing is lost."] },
  ] },
  { id: "claude-check", title: "Check with Claude", entries: [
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
  { id: "first", title: "First pitch", entries: [
    { title: "Find your first note from the pitch pipe", body: [{ steps: [
      "Open the First pitch tab, and choose your part under “I sing”.",
      "Press **Blow** to hear the key note. You can also click any note on the picture of the pipe. Choose whether the pipe goes from E to E or from A to A.",
      "Hum the key note where it is comfortable for you. Then choose one of the three ways below, and press **Practice**."] },
      "In a practice, the app gives you a silent moment to hear your note in your head, and then plays it so that you can check. “Time for each” sets how long the silence is."] },
    { title: "Three ways to get there", body: [
      ["**Straight to your note** goes from the key note to yours in one step. It names the interval, and a well-known tune that begins with it if there is one.",
        "**Build the chord** adds one singer after another, as in a bell chord. Each finds a note by listening to the others.",
        "**Back up from home** starts at the first chord on the key note, and goes back from there to the beginning of the song."],
      "Tick a part under “Use do re mi to find the note” if that singer would rather walk up or down the scale than jump."] },
    { title: "Sing it yourself", body: [
      "Tick **Leave out my note, so that I can sing it**, and the other three hold the chord for you. If the app has the wrong key, choose another under “Key”. The pitch pipe at the start of learning tracks follows that choice."] },
  ] },
  { id: "sing", title: "Singing with Synthesizer V", entries: [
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
      "The singing appears as **Sung tracks** under Sound. Save the song to keep it. If you correct notes or want another tempo later, press **Sing it again** so that the singing matches. The tempo stands beside that button. In the Synthesizer V program, send the song again instead. “About how it is sung” lists anything that could not be sung as written."] },
  ] },
  { id: "tracks", title: "Learning tracks", entries: [
    { title: "Make them", body: [
      "Once the song has been sung, choose **Make learning tracks** in the Tracks tab, or use the last step in the Sing tab. You get 17 MP3 files: the full mix, and four for each part.",
      ["**Solo**: the part by itself.", "**Missing**: only the other three, so that you can sing yours.", "**Predominant**: the part louder than the others.", "**Left**: the part in the left ear and the others in the right."],
      "Each track begins with the key note on a pitch pipe. If it is the wrong note, choose the key in the First pitch tab first, and make the tracks again."] },
    { title: "Play them", body: [
      "The Tracks tab lists the tracks of the open song. Click one to play it. When you change to another, it goes on from the same place. The slider between left and right changes how much you hear of each ear's channel. The chord and the words light up in the music while a track plays."] },
    { title: "Mix your own", body: [
      "Under “Mix your own”, each voice has a slider that you can move while it plays. This needs the four solo tracks, or the singing in the song."] },
    { title: "Use tracks that you already have", body: [
      "Tracks that others made work too. Choose **Add tracks**, or name the folder where you keep them under **Settings**. The app goes by the title and the file name, and asks when it is not sure. If it chose the wrong ones, open “Not the right tracks?”. Changing a folder never moves or deletes a file.",
      "The Tracks tab and Settings also work without Synthesizer V."] },
  ] },
  { id: "connect", title: "Connect Claude", entries: [
    { title: "Ask in your own words", body: [
      "The Claude app on your PC can work on the song that is open here. It uses your normal Claude plan and no key. Set it up once with **Connect Claude** in the menu. Then keep this app open, start a new chat in the Claude app on this PC, and ask.",
      "What you set up is a plugin. The Claude app knows it only after you quit it completely and start it again."] },
    { title: "What you can ask", body: [
      ["**About the music**: “Why is this chord a seventh?”", "**Small changes**: “Swap the lead and the baritone in measure 12.” Each one shows in the music at once, and is listed in Check with an Undo button.",
        "**A folder**: “Make song files from everything in Documents, Sheet music.” Claude opens one song after another, compares it with the page, and saves a song file beside it. At the end it says which measures are still doubtful.",
        "**Bigger changes**: “Remove the key change.” These make a new version, and your song stays as it was."]] },
    { title: "Before you rely on a bigger change", body: [
      "Claude can misjudge what sounds good. The app checks the new notes for range, crossed parts and incomplete chords, but only singers can say whether they are good. Sing it through first, and treat it as an idea to try and not as a finished arrangement. An arrangement that belongs to someone else needs their permission before you change it."] },
    { title: "What Claude gets to see", body: [
      "When you ask, Claude gets the notes, words and chords it needs, and pictures of the printed page. In a folder that you name, it also gets the names of the folders and music files. This goes to Anthropic as part of your chat. Nothing is sent until you ask."] },
  ] },
  { id: "save", title: "Saving and sharing", entries: [
    { title: "What Save offers", body: [
      ["**Project**: everything, with the original pages, your corrections and any singing. Save this one to go on later.",
        "**Original pages with chords (PDF)**: the pages as they were, with chord names and numbers added. Nothing that is printed is covered or removed.",
        "**Clean new copy (PDF)**: the music drawn again, with its title, credits and copyright notice.",
        "**MusicXML**: for notation programs such as MuseScore.",
        "**MIDI**: one track for each part, with the words."],
      "Songs are not saved by themselves. The app warns you before you open another song or close the window."] },
    { title: "Before you share", body: [
      "Saving a copy does not give you the right to pass it on. If a song or an arrangement is under copyright, ask the owner before you share it. See “Copyright and AI”."] },
  ] },
  { id: "keys", title: "Keyboard", entries: [
    { title: "Shortcuts", body: [
      ["**Space** plays and stops the song.", "**Left and right arrow** go to the chord before or after, when the music is active. Click it once first.", "**Enter** plays the chosen chord again.", "**Escape** stops the sound and lets go of the chord. It also closes a window like this one.", "**Tab** goes from one control to the next."]] },
  ] },
  { id: "problems", title: "If something goes wrong", entries: [
    { title: "The song was read badly", body: [
      ["Try a better scan, or a PDF straight from the notation program.", "Check that the page has two staves with two parts on each. Other layouts can end up with the wrong singers.", "If a few measures are wrong, correct them in Check. If many are, a check with Claude can save time."]] },
    { title: "There is no sound", body: [
      ["Make sure that the parts at the bottom are turned on. A part that is off is crossed out.", "Look at the volume in Windows, and at which speaker or headphones it uses.", "If “Sung tracks” is chosen under Sound, try another sound."]] },
    { title: "There is no Sing tab", body: [
      "The app did not find Synthesizer V Studio 2 Pro, or its features are switched off. “About” in the menu says which. You can change it under **Settings**."] },
    { title: "The song can't be sung", body: [
      "The message names the measure and the part. If the notes there don't add up, choose **Fix it myself** or, with your own key, **Have Claude fix it**. If a note stays silent in the singing, “About how it is sung” says where. Singing the song again often helps."] },
    { title: "Claude doesn't find the app", body: [
      ["Keep this app open with a song in it.", "In the Claude app, open Customize, then Plugins, and see whether Quartet Theory is there and turned on. If not, add it again with **Connect Claude** in the menu.", "Quit the Claude app completely, start it again, and ask in a new chat. Closing its window may not be enough: if Claude still has an icon near the clock, right-click it and choose Quit.", "Update the Claude app. If an ordinary chat still doesn't find this app, try a Cowork task.", "If you moved this app or changed PCs, save the plugin again and replace the old one."]] },
    { title: "A virus scanner stops the app", body: [
      "New programs are sometimes stopped only because few people have them yet. Go on only with a copy from the Microsoft Store or from this project. If a part was removed, the app says which. Restore it in your virus scanner, or install the app again. Your songs stay."] },
    { title: "Report a problem or suggest something", body: [
      "Open **About** in the menu and choose **Report a problem or suggest something**. It leads to a page on GitHub, which needs a free account. Name the version that “About” shows. Everyone can read what is written there, so leave out private details, and don't attach music that is under copyright."] },
  ] },
  { id: "rights", title: "Copyright and AI", entries: [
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
/** Where the person was reading, for the next time. */
let lastAt = 0;

/** Opens the guide where it was left. */
export function openGuide(root: HTMLElement): void {
  const parts = GUIDE.map((t) => ({ t, el: h("section", { class: "topic", id: `guide-${t.id}`, tabindex: -1, "aria-labelledby": `guide-${t.id}-title` }, h("h3", { id: `guide-${t.id}-title` }, t.title)),
    entries: t.entries.map((e) => h("section", { class: "entry" }, h("h4", {}, e.title), ...prose(e.body))) }));
  for (const p of parts) p.el.append(...p.entries);
  const none = h("p", { class: "hint", hidden: true });
  const body = h("div", { class: "help-body", tabindex: 0, role: "region", "aria-labelledby": "guide-title", onscroll: () => { if (!find.value) lastAt = body.scrollTop; } }, ...parts.map((p) => p.el), none);
  const links = parts.map((p) => h("button", { type: "button", onclick: () => { p.el.scrollIntoView(); p.el.focus({ preventScroll: true }); mark(p.t.id); } }, p.t.title));
  const mark = (id: string): void => links.forEach((l, i) => { if (parts[i].t.id === id) l.setAttribute("aria-current", "true"); else l.removeAttribute("aria-current"); });
  const said = h("p", { class: "visually-hidden", role: "status" });

  /** Shows only the entries that hold every word that was typed. A match in the title of a topic shows all of it. */
  function search(): void {
    const wanted = find.value.toLowerCase().split(/\s+/).filter(Boolean), has = (el: HTMLElement, more = ""): boolean => wanted.every((w) => `${more} ${el.textContent}`.toLowerCase().includes(w));
    let count = 0;
    parts.forEach((p, i) => {
      for (const e of p.entries) { e.hidden = !has(e, p.t.title); if (!e.hidden) count++; }
      p.el.hidden = links[i].disabled = p.entries.every((e) => e.hidden);
    });
    none.hidden = count > 0;
    none.textContent = said.textContent = count ? "" : `Nothing was found for “${find.value.trim()}”. Try another word.`;
    if (count && wanted.length) said.textContent = `${count} ${count === 1 ? "part" : "parts"} of the guide found.`;
    body.scrollTop = wanted.length ? 0 : lastAt;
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

  const find = h("input", { type: "search", id: SEARCH, placeholder: "Such as repeat or pitch pipe", autocomplete: "off", spellcheck: "false", oninput: search });
  const dialog = h("dialog", { class: "help guide", "aria-labelledby": "guide-title", onclose: () => { seen.disconnect(); paint([]); dialog.remove(); } },
    h("div", { class: "guide-top" }, h("h2", { id: "guide-title" }, "User guide"), h("label", { class: "field", for: SEARCH }, "Search", find)), said,
    h("div", { class: "guide-main" }, h("nav", { "aria-label": "Topics" }, ...links), body),
    h("form", { method: "dialog" }, h("button", { class: "strong" }, "Close")));
  // The topic that crosses a line near the top is the one being read.
  const seen = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) mark(e.target.id.replace("guide-", "")); }, { root: body, rootMargin: "-15% 0px -85% 0px" });
  root.append(dialog);
  dialog.showModal();
  for (const p of parts) seen.observe(p.el);
  mark(GUIDE[0].id);
  body.scrollTop = lastAt;
  body.focus({ preventScroll: true });
}
