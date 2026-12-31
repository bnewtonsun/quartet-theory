# Desktop version

This page is about Windows first. The Mac has [a part of its own](#mac) below.

The app in a window of its own on Windows: no browser tab, no black window. `Barbershop.exe`, named after the project's first days, is small. It shows the pages of
`app/` through WebView2, the browser part that belongs to Windows, and runs `app/serve.py` out of sight. It holds no music logic.

- Everything it needs comes with it. `runtime.py` puts a folder `python` together from the official Python, signed by its makers, the
  libraries in `reader/windows/requirements.lock` and the models that read music, each checked against a hash. Nothing is downloaded or
  installed when the app starts, and no script runs. Virus scanners distrust programs that do that.
- It uses the ZIP version's address, and asks before it closes a copy that is already running. Two at once would mix up the songs
  sent to Synthesizer V.
- `serve.py --tied` ends when the window's program ends, however that happens.
- Page and window talk through `app/src/desktop.ts` and `src/MainWindow.cs`: files opened from a folder, and whether a file was saved.
- Song files are opened and saved with the browser's own windows for choosing files (`app/src/songfile.ts`), because only their handles let Save write to the same
  file again. A double-click gives the page a handle that can only read. The first Save then asks the person. Exported files go through `Save` in `src/MainWindow.cs`.
- Its own files are in `%LOCALAPPDATA%\BarbershopReader`: `desktop/` (settings, as a browser keeps them), `desktop-window.txt` (where the
  window was) and `desktop-log.txt` (what `serve.py` said).

## Build

```sh
cd app && npm ci && npx vite build && cd ..
python desktop/build.py app/dist "Quartet Theory Setup.exe"   # needs the .NET SDK and NSIS, on Linux or Windows
python desktop/build.py app/dist <folder>                 # the ZIP to hand out, named after the version
```

The version number is the newest one in `app/changes.json`. `Barbershop.exe` has its own, in `Barbershop.csproj`, and stays the same file until `src/` or the icon changes. The starting screen, `starting.html`, is a file beside it and can change without a new one. The installer is not signed, so Windows shows a warning when someone
downloads and opens it.

## Icon

The icon is drawn in `app/index.html`, and in `icon/small.svg` for 44 pixels and less. `node desktop/icon/make.mjs` makes `barbershop.ico`,
the Store's logos, the logo in `starting.html` and the picture in the installer (`installer.bmp`) from them.

Saved songs have the same icon, and a double-click opens them. With the installed and the Store version on one PC, Windows can't tell which
one a song belongs to: it shows a white page and asks, until the person chooses one for good or removes the other.

## Microsoft Store

`python desktop/store/build.py app/dist <new folder>` makes the folder, and `python desktop/store/pack.py <that folder> <file>.msix`
turns it into a Store package. `.github/workflows/store.yml`
tests one, signed only for the test PC. `store/pictures.mjs` takes the pictures
for the Store page. The Store version keeps its reading parts and settings in `%LOCALAPPDATA%\Packages\<its name>\LocalCache\Data`, which Windows removes with the app.

## Mac

`mac/` holds the window for a Mac with macOS 14 or later. It is made with Electron, which has the same browser engine as
WebView2, so the pages behave the same on both.

- `mac/preload.cjs` gives the page the same `chrome.webview` as WebView2 does. The page, `starting.html` and `app/src/desktop.ts` don't know which window they are in. A new
  message between page and window has to go into both `src/MainWindow.cs` and `mac/main.cjs`. Electron can't give the page a handle for a double-clicked song, so `mac/preload.cjs` makes
  one that reads and writes through `mac/main.cjs`.
- `runtime.py` puts Python together for both systems, from the same lock file and the same models. Two libraries have a slightly older version on a
  Mac, because the newest are not made for macOS 14 or for Intel chips. `INSTEAD` there names them. Raising a version in the lock file means looking there too.
- Macs with an Apple chip and with an Intel chip each get a download of their own, built on a Mac of that kind.
- What the services ask the system is decided where it is asked, by `os.name` or `sys.platform`: `vocals/find_studio.py`, `sing_with_plugin.py`,
  `plugin_host.py`, `library.py`, `service.py`, `reader/service.py` and `assistant/claude_app.py`.
- `vocals/host/mac` builds the audio host from the same `Host.cpp` as the DLL.
- The words of the help are written for Windows. `viewer/src/computer.ts` changes the ones that differ on a Mac.
- Its own files are in `~/Library/Application Support/Quartet Theory`.

```sh
python desktop/mac/build.py app/dist "Quartet Theory.dmg"   # only on a Mac with Xcode's command line tools and CMake
python desktop/mac/build.py app/dist <folder>               # the one to hand out, named after the version
```

Without a certificate, a Mac opens the app only after its owner allows it under System Settings, Privacy & Security. `mac/build.py` says how to sign it and
have Apple check it. The program is never changed after it was signed, so nothing may write inside the app.

`node desktop/icon/mac.mjs` makes `mac/icon.icns`. `.github/workflows/mac.yml` builds the app on a real Mac and uses it there, with the same `test/window.mjs` as on
Windows. `test/mac.mjs` holds what is done in another way there.

## Test

`.github/workflows/desktop.yml` builds the installer, then installs and uses it on a real Windows PC with `test/window.mjs`. Its log
holds pictures of the screen, as lines that begin with `PICTURE`. `app/test/desktop.test.ts` tests the page's side on any computer.
