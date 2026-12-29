# Desktop version

The app in a window of its own on Windows: no browser tab, no black window. `Barbershop.exe`, named after the project's first days, is small. It shows the pages of
`app/` through WebView2, the browser part that belongs to Windows, and runs `app/serve.py` out of sight. It holds no music logic.

- Everything it needs comes with it. `runtime.py` puts a folder `python` together from the official Python, signed by its makers, the
  libraries in `reader/windows/requirements.lock` and the models that read music, each checked against a hash. Nothing is downloaded or
  installed when the app starts, and no script runs. Virus scanners distrust programs that do that.
- It uses the ZIP version's address, and asks before it closes a copy that is already running. Two at once would mix up the songs
  sent to Synthesizer V.
- `serve.py --tied` ends when the window's program ends, however that happens.
- Page and window talk through `app/src/desktop.ts` and `src/MainWindow.cs`: files opened from a folder, and whether a file was saved.
- Its own files are in `%LOCALAPPDATA%\BarbershopReader`: `desktop/` (settings, as a browser keeps them), `desktop-window.txt` (where the
  window was) and `desktop-log.txt` (what `serve.py` said).

## Build

```sh
cd app && npm ci && npx vite build && cd ..
python desktop/build.py app/dist "Quartet Theory Setup.exe"   # needs the .NET SDK and NSIS, on Linux or Windows
python desktop/build.py app/dist <folder>                 # the ZIP to hand out, named after the version
```

The version number is the newest one in `app/changes.json`. `Barbershop.exe` has its own, in `Barbershop.csproj`, and stays the same file until `src/` or the icon changes. The installer is not signed, so Windows shows a warning when someone
downloads and opens it.

## Icon

The icon is drawn in `app/index.html`, and in `icon/small.svg` for 44 pixels and less. `node desktop/icon/make.mjs` makes `barbershop.ico`
and the Store's logos from them.

Saved songs have the same icon, and a double-click opens them. With the installed and the Store version on one PC, Windows can't tell which
one a song belongs to: it shows a white page and asks, until the person chooses one for good or removes the other.

## Microsoft Store

`python desktop/store/build.py app/dist <new folder>` makes the folder, and `python desktop/store/pack.py <that folder> <file>.msix`
turns it into a Store package. `.github/workflows/store.yml`
tests one, signed only for the test PC. `store/pictures.mjs` takes the pictures
for the Store page. The Store version keeps its reading parts and settings in `%LOCALAPPDATA%\Packages\<its name>\LocalCache\Data`, which Windows removes with the app.

## Test

`.github/workflows/desktop.yml` builds the installer, then installs and uses it on a real Windows PC with `test/window.mjs`. Its log
holds pictures of the screen, as lines that begin with `PICTURE`. `app/test/desktop.test.ts` tests the page's side on any computer.
