# Quartet Workshop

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
| `desktop/` | Optional. The app in a window of its own on Windows, with an installer | First version, see [its README](desktop/README.md) |

## Use the app on Windows

The desktop version comes as a ZIP with an installer. It needs 64-bit Windows 10 or 11, but no administrator rights. The first
start downloads the parts that read music, about 1 GB, and takes several minutes. After that it works without the internet.

- **Windows or a virus scanner may warn about it.** The installer is not signed yet, so Windows calls it unrecognized. Only go on
  with a copy that came from this project.
- **Nothing else is needed.** The Claude check needs a person's own Anthropic key, and singing needs Synthesizer V Studio 2 Pro.
  Both are optional.
- **To remove it,** use Settings > Apps in Windows. It asks whether to remove the downloaded parts too. Songs stay.

## Privacy

The app has no accounts and collects nothing. Music is read on the PC itself. Two things use the internet:

- The first start, and an update that needs new parts, download them from GitHub and the Python Package Index.
- The optional Claude check, only when a person starts one, sends pictures of the music and its notes to Anthropic with that
  person's own key.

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

`app/changes.json` lists every version, newest first, and is the only place where the number is written. The app shows it in its Help menu.

- An entry whose `date` is null is being prepared. A change that a person using the app would notice adds a sentence there, in plain words. If the top entry has a date, add a new one above it with the next number.
- To make a version: set its date, run `npx vite build` in `app/`, merge, and run `python reader/windows/package.py app/dist <folder>`. This makes `Quartet Workshop 0.9.zip` and never replaces a version that is in the folder already.
- The desktop version is the one to hand out: `python desktop/build.py app/dist <folder>` makes `Quartet Workshop 0.9 installer.zip` in the same way.
- With a file name instead of a folder, both make a test copy, also without a date.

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

Quartet Workshop is free software under the [GNU Affero General Public License](LICENSE), version 3 or later. Whoever passes the app
on, changed or not, has to offer its source code too. What it is built from, with credits, is in
[app/licenses/credits.txt](app/licenses/credits.txt). A build puts the full list of licenses in `app/dist/licenses.txt`, and the app
shows it under Help, About.

`python tools/public_copy.py <folder>` makes the copy of this repository that is meant for the public, without its history. It leaves
out what is still an experiment and stops when it finds a key, an email address or a private link.
