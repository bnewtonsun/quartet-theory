# Quartet Theory

Reads barbershop sheet music, names the chords, and plays and explains them.

The app is four subsystems, plus an optional AI check, that share only what is in `contract/`. `app/` is the one place that uses more than one of them:

| Folder | Job | Status |
| --- | --- | --- |
| `contract/` | File formats, the reader service, samples and a checker | Version 0.9, see [its README](contract/README.md) |
| `reader/` | PDF, scan, MIDI or MusicXML to notes | Reads PDFs and page images, see [its README](reader/README.md) |
| `checker/` | Optional. An AI such as Claude compares the notes with the page and records corrections | First version, see [its README](checker/README.md) |
| `analyzer/` | Notes to keys, chords, spellings and progressions | First version, see [its README](analyzer/README.md) |
| `viewer/` | Interactive score, playback, circle of fifths, corrections, PDF export | First version, see [its README](viewer/README.md) |
| `app/` | The web page that puts the other parts together, and `serve.py`, which runs it on a PC | First version |
| `vocals/` | Optional. Sung tracks for all four parts through a local Synthesizer V, and learning tracks from them | First version, see [its README](vocals/README.md) |
| `assistant/` | Optional. Lets the Claude app on the same PC read and correct the open song | First version, see [its README](assistant/README.md) |
| `desktop/` | Optional. The app in a window of its own on Windows, with an installer | First version, see [its README](desktop/README.md) |

## Use the app on Windows

The desktop version comes as a ZIP with an installer. It needs 64-bit Windows 10 or 11, but no administrator rights. Everything
the app needs is in it, about 600 MB once installed, so it works without the internet.

- **Windows or a virus scanner may warn about it.** The installer is not signed yet, so Windows calls it unrecognized. Only go on
  with a copy that came from this project.
- **Nothing else is needed.** The Claude check needs a person's own Anthropic key, and singing needs Synthesizer V Studio 2 Pro.
  Both are optional.
- **To remove it,** use Settings > Apps in Windows. It asks whether to remove the settings too. Songs stay.

## Privacy

This is the privacy policy of Quartet Theory. The app has no accounts of its own, no ads and no tracking, and its makers receive
nothing from it unless you write to them.

- **Your music.** PDFs, scans, songs, corrections and learning tracks are read and kept on your PC, in the folders you choose. The
  app keeps its own settings on your PC too.
- **Synthesizer V, if you have it.** To find your voices, the app reads the list of voices that Synthesizer V keeps on your PC, and the
  projects you opened last there. That stays on your PC too.
- **The optional Claude check.** Only when you start one, the app sends pictures of the music, with any names or notes printed or
  written on them, the notes and words it read, and the hint you type for Claude, if any, to Anthropic, with your own Anthropic key. The connection is encrypted. What Anthropic
  does with them is in [its privacy policy](https://www.anthropic.com/legal/privacy) and your agreement with Anthropic. Without a
  check, it sends nothing.
- **The Claude app, if you connect it.** Only when you ask Claude about your songs there, the app hands it the notes, words and
  chords it needs, and pictures of the printed page. When you ask it to work in a folder, the app also gives it the names of the
  folders, sheet music and song files in there, opens the music, and saves song files beside it. It names no other files. All of this
  goes to Anthropic as part of your chat, under your own Claude account. For this, the app itself talks only to programs on your PC. The plugin that you add to
  Claude is kept in your Claude account. It holds the place of the app on your PC, which can include your Windows user name.
- **Your chorus's website, if you use it.** Only when you ask for learning tracks from a website made with HarmonySite, the app
  connects to the address you enter. It sends your user name and password for that website there and nowhere else, always over an
  encrypted connection, and downloads the list of tracks and the tracks you choose. If you stay signed in, your computer keeps the
  password locked for your account, with the data protection of Windows or in the keychain of a Mac. "Sign out" removes it. The
  address and your user name are in the app's settings. None of this goes into a song file. What the website records about your
  visit is up to your chorus and HarmonySite.
- **Your Downloads folder.** Only after you ask the app to watch it, or open a website from the Tracks tab, it looks for new sound
  files in there, until you close it. It copies those you choose, and changes nothing in the folder.
- **Your Anthropic key.** If you enter one, the app keeps it in its settings on your PC, where your Windows account protects it. It
  is not encrypted beyond that. It is sent only to Anthropic, and "Forget the key" removes it.
- **Microsoft.** The window is drawn by Microsoft Edge WebView2, a part of Windows. If a PC lacks it, the app asks before it
  downloads it from Microsoft. Microsoft handles its own data under
  [its privacy statement](https://www.microsoft.com/privacy/privacystatement).

You can see, change and delete all of this yourself, because it is on your PC. Uninstalling the Microsoft Store version removes the
settings and the key. The installer from this project asks whether to remove them. Your songs stay in either case.

- **Feedback, if you send some.** The form for problems, suggestions and your experience opens in your browser and is run by
  Google, under [its privacy policy](https://policies.google.com/privacy). What you write there, or in an email, goes to the developer.
  The app adds nothing to it. The form asks whether you may be quoted, with or without your name. Without your yes, you are not
  quoted. Your email address is optional and only for a reply.

## Feedback and questions

- **To report a problem**, also with what the Claude check suggested, **or to suggest something**, use the
  [feedback form](https://docs.google.com/forms/d/e/1FAIpQLScUBRUKBBerJb7L66_kozxhcwS_H02aptb-W-8GkXPSXcEn3Q/viewform).
  You need no account. The app opens the same form under "About".
- **For questions to the developer**, write to <QuartetTheoryApp@gmail.com>.
- You can also [open an issue](https://github.com/bnewtonsun/quartet-theory/issues/new/choose). Everyone can read issues.

## Run the app from its source

Needs [Node](https://nodejs.org) 22.18 or later. It runs in the browser. PDFs go to the reader service at the address the app came
from.

```sh
cd app
npm install
npm run dev       # opens at http://localhost:5173
```

Opening a PDF needs the reader service, and singing needs the vocals service. `python app/serve.py` runs both, see
[reader/README.md](reader/README.md) and [vocals/README.md](vocals/README.md). Without it,
`python contract/stub_reader.py` stands in and answers every PDF with the sample score.

`npm run build` writes a folder, `app/dist`, that any static host can serve, such as Cloudflare Pages. After a build,
`npm test` drives the page in Chromium. `npx playwright install chromium` fetches that browser the first time.

## Versions

`app/changes.json` lists every version, newest first, and is the only place where the number is written. The app shows it in its menu, under What's new.

- An entry whose `date` is null is being prepared. A change that a person using the app would notice adds a sentence there, in plain words. If the top entry has a date, add a new one above it with the next number.
- To make a version: set its date, run `npx vite build` in `app/`, merge, and run `python reader/windows/package.py app/dist <folder>`. This makes `Quartet Theory 0.9.zip` and never replaces a version that is in the folder already.
- The desktop version is the one to hand out: `python desktop/build.py app/dist <folder>` makes `Quartet Theory 0.9 installer.zip` in the same way.
- The one for the Mac is made on a Mac: `python desktop/mac/build.py app/dist <folder>` makes `Quartet Theory 0.27 for Mac.dmg`. Windows and Mac always get the same version, and both tests have to pass first.
- With a file name instead of a folder, all of them make a test copy, also without a date.

## Check the contract

```sh
pip install -r contract/requirements.txt
python -m pytest contract
python contract/validate.py contract/sample
python contract/validate.py contract/sample-project
```

## Read a PDF

```sh
pip install -r reader/requirements.txt
python reader/read.py song.pdf output/
```

This writes `score.musicxml` and `reading.json`. The first run downloads the free homr models. It needs no graphics card.
See [reader/README.md](reader/README.md) for how it works and how it is measured.

## License

Quartet Theory is free software under the [GNU Affero General Public License](LICENSE), version 3 or later. Whoever passes the app
on, changed or not, has to offer its source code too. What it is built from, with credits, is in
[app/licenses/credits.txt](app/licenses/credits.txt). A build puts the full list of licenses in `app/dist/licenses.txt`, and the app
shows it under About in its menu.

`python tools/public_copy.py <folder>` makes the copy of this repository that is meant for the public, without its history. It leaves
out what is still an experiment and stops when it finds a key, a private link or an email address other than the app's own.
