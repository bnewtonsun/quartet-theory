"""Builds the desktop version for the Mac. It is for Macs with the same kind of chip, Apple or Intel, as the one it runs on. Needs Xcode's command line tools, CMake, Python 3.13 and the internet.

Usage: python desktop/mac/build.py <folder with the built web pages> <output.dmg, or a folder>

In a folder, the disk image is named after the version on top of app/changes.json. A version that is there already is not replaced.

Without more, the app is signed for nobody in particular: a Mac runs it only after its owner allows it in System Settings. With MAC_SIGNER, the
name of a "Developer ID Application" certificate in the keychain, it is signed with that. With MAC_NOTARY as well, the name of a profile that
`xcrun notarytool store-credentials` made, Apple checks it, and it opens like any other app.
"""
import json, os, pathlib, platform, plistlib, re, shutil, subprocess, sys, tempfile, time

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path[:0] = [str(ROOT / "reader/windows"), str(HERE.parent)]
import package, runtime  # noqa: E402

NAME, IDENTITY = "Quartet Theory", "io.github.bnewtonsun.quartet-theory"  # macOS knows the app and its settings by this, so it never changes
CHIP = platform.machine()  # arm64 is Apple's own, x86_64 is Intel's
OLDEST = "14.0"  # the reading libraries need it
FOR_MACS = "https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-darwin-{}.zip"
ELECTRON = {"arm64": (FOR_MACS.format("arm64"), "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e"), "x86_64": (FOR_MACS.format("x64"), "5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f")}
JUCE = ("https://github.com/juce-framework/JUCE.git", "7.0.12")
FUSES = b"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"  # Electron's own mark before its switches: https://www.electronjs.org/docs/latest/tutorial/fuses
OFF = (0, 2, 3)  # running as plain Node, NODE_OPTIONS, and --inspect: nobody should use the app's signature to run other programs
MACHINE_CODE = (b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe")


def run(*command, **more): return subprocess.run([str(c) for c in command], check=True, **more)


def files_of_the_app(pages):
    """What the app is made of, without what belongs to Windows."""
    contents = package.contents(pages)
    for name in (package.START, "reader/windows/start.ps1", "reader/windows/requirements.lock", "vocals/host/singing_host.dll"): del contents[name]
    return contents


def juce_modules(work):
    if os.environ.get("JUCE_MODULES"): return pathlib.Path(os.environ["JUCE_MODULES"])
    run("git", "clone", "--quiet", "--depth", 1, "--branch", JUCE[1], JUCE[0], work / "juce")
    return work / "juce/modules"


def singing_host(work):
    """The audio host for the Synthesizer V plugin."""
    made = work / "host"
    run("cmake", "-S", ROOT / "vocals/host/mac", "-B", made, f"-DJUCE_MODULES={juce_modules(work)}", "-DCMAKE_BUILD_TYPE=Release", f"-DCMAKE_OSX_ARCHITECTURES={CHIP}", "-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0", stdout=subprocess.DEVNULL)
    run("cmake", "--build", made, "--parallel", stdout=subprocess.DEVNULL)
    return made / "libsinging_host.dylib"


def about(plist, **more):
    now = plistlib.loads(plist.read_bytes())
    now.update(more)
    plist.write_bytes(plistlib.dumps(now))


def window(app, number, build):
    """Electron under the app's own name, with the pages' window in it."""
    with tempfile.TemporaryDirectory() as work:
        archive = pathlib.Path(work) / "electron.zip"
        archive.write_bytes(runtime.fetch(*ELECTRON[CHIP]))
        run("ditto", "-x", "-k", archive, work)  # keeps the links inside, which Python's own unpacking does not
        shutil.copytree(pathlib.Path(work) / "Electron.app", app, symlinks=True)
        licenses = app / "Contents/Resources/licenses"
        licenses.mkdir()
        for name in ("LICENSE", "LICENSES.chromium.html"): shutil.copy(pathlib.Path(work) / name, licenses)
    contents = app / "Contents"
    (contents / "MacOS/Electron").rename(contents / "MacOS" / NAME)
    for helper in list((contents / "Frameworks").glob("Electron Helper*.app")):
        name = helper.stem.replace("Electron", NAME)
        own = helper.with_name(f"{name}.app")
        helper.rename(own)
        (own / "Contents/MacOS" / helper.stem).rename(own / "Contents/MacOS" / name)
        kind = re.sub(r"\W", "", name.removeprefix(NAME)).lower()
        about(own / "Contents/Info.plist", CFBundleName=name, CFBundleDisplayName=name, CFBundleExecutable=name, CFBundleIdentifier=f"{IDENTITY}.{kind}")
    resources = contents / "Resources"
    (resources / "default_app.asar").unlink()
    (resources / "electron.icns").unlink()
    shutil.copy(HERE / "icon.icns", resources / "icon.icns")
    own = resources / "app"
    own.mkdir()
    for name in ("main.cjs", "preload.cjs", "server.cjs"): shutil.copy(HERE / name, own)
    shutil.copy(HERE.parent / "src/starting.html", own)
    (own / "package.json").write_text(json.dumps(json.loads((HERE / "package.json").read_text()) | dict(version=build)))
    known = plistlib.loads((contents / "Info.plist").read_bytes())
    known.pop("ElectronAsarIntegrity", None)
    for name in [n for n in known if n.endswith("UsageDescription")]: del known[name]
    why = "Quartet Theory opens and saves songs where you keep them, and looks for your learning tracks."
    known |= dict(CFBundleName=NAME, CFBundleDisplayName=NAME, CFBundleExecutable=NAME, CFBundleIdentifier=IDENTITY, CFBundleIconFile="icon.icns", CFBundleShortVersionString=number, CFBundleVersion=build,
                  LSMinimumSystemVersion=OLDEST, LSApplicationCategoryType="public.app-category.music", NSHumanReadableCopyright="Copyright 2026 the Quartet Theory contributors. GNU AGPL 3.0 or later.",
                  **{f"NS{place}UsageDescription": why for place in ("DocumentsFolder", "DownloadsFolder", "DesktopFolder", "RemovableVolumes", "NetworkVolumes")},
                  UTExportedTypeDeclarations=[dict(UTTypeIdentifier=f"{IDENTITY}.project", UTTypeDescription="Quartet Theory project", UTTypeConformsTo=["public.data"], UTTypeTagSpecification={"public.filename-extension": ["barbershop"]})],
                  CFBundleDocumentTypes=[
                      dict(CFBundleTypeName="Quartet Theory project", CFBundleTypeRole="Editor", LSHandlerRank="Owner", LSItemContentTypes=[f"{IDENTITY}.project"], CFBundleTypeIconFile="icon.icns"),
                      dict(CFBundleTypeName="Sheet music", CFBundleTypeRole="Viewer", LSHandlerRank="Alternate", LSItemContentTypes=["com.adobe.pdf"])])
    (contents / "Info.plist").write_bytes(plistlib.dumps(known))
    switch_off(contents / "Frameworks/Electron Framework.framework/Versions/A/Electron Framework")


def switch_off(file):
    data = bytearray(file.read_bytes())
    at = data.find(FUSES) + len(FUSES)
    if data.count(FUSES) != 1 or data[at] != 1: raise SystemExit("Electron's switches are not where they were. Look at the page about its fuses.")
    for n in OFF:
        if n >= data[at + 1]: raise SystemExit("Electron has fewer switches than expected.")
        data[at + 2 + n] = ord("0")
    file.write_bytes(data)


def is_program(file):
    if file.is_symlink() or not file.is_file(): return False
    with open(file, "rb") as f: return f.read(4) in MACHINE_CODE


def sign(app):
    """From the inside out, since each signature covers what is inside."""
    who = os.environ.get("MAC_SIGNER") or "-"
    def one(*files, rights=None):
        more = ["--entitlements", HERE / rights] if rights else []
        run("codesign", "--force", "--sign", who, "--options", "runtime", *(["--timestamp"] if who != "-" else []), *more, *files, stderr=subprocess.DEVNULL if who == "-" else None)
    inside = app / "Contents/Resources/files"
    programs = [f for f in inside.rglob("*") if is_program(f)]
    python = inside / "python/bin/python3.13"
    one(*[f for f in programs if f != python])
    one(python, rights="python.plist")
    frameworks = app / "Contents/Frameworks"
    for framework in sorted(frameworks.glob("*.framework")): one(*[f for f in (framework / "Versions/A").rglob("*") if is_program(f) and f.name != framework.stem], framework)
    for helper in sorted(frameworks.glob("*.app")): one(helper, rights="window.plist")
    one(app, rights="window.plist")
    run("codesign", "--verify", "--deep", "--strict", app)


def notarize(file):
    run("xcrun", "notarytool", "submit", file, "--keychain-profile", os.environ["MAC_NOTARY"], "--wait")


def assemble(pages, work):
    """The finished app, signed."""
    number = package.version()["version"]
    build = ".".join((re.findall(r"\d+", number) + ["0"] * 3)[:3])
    app = work / "image" / f"{NAME}.app"
    app.parent.mkdir()
    window(app, number, build)
    contents, files = files_of_the_app(pages), app / "Contents/Resources/files"
    for name, source in contents.items():
        (files / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, files / name)
    host = files / "vocals/host/libsinging_host.dylib"
    host.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(singing_host(work), host)
    more = {f"desktop/mac/{f.name}": f for f in HERE.iterdir() if f.is_file()} | {"desktop/runtime.py": HERE.parent / "runtime.py", "vocals/host/mac/CMakeLists.txt": ROOT / "vocals/host/mac/CMakeLists.txt", "vocals/host/Host.cpp": ROOT / "vocals/host/Host.cpp"}
    (files / "app/build.txt").write_text(package.build_name(contents | more) + "\n", encoding="utf-8")
    runtime.build(files / "python", CHIP)
    sign(app)
    return app


def build(pages, target):
    if os.environ.get("MAC_NOTARY") and not os.environ.get("MAC_SIGNER"): raise SystemExit("Apple checks only what is signed. Set MAC_SIGNER too.")
    target = pathlib.Path(target).resolve()
    with tempfile.TemporaryDirectory() as folder:
        work = pathlib.Path(folder)
        app = assemble(pages, work)
        if os.environ.get("MAC_NOTARY"):
            run("ditto", "-c", "-k", "--keepParent", app, work / "app.zip")
            notarize(work / "app.zip")
            run("xcrun", "stapler", "staple", app)
        (app.parent / "Applications").symlink_to("/Applications")
        for wait in (5, 15, 45, None):  # now and then the system still looks at the new files
            try: run("hdiutil", "create", "-quiet", "-volname", NAME, "-srcfolder", app.parent, "-format", "ULFO", "-fs", "HFS+", "-ov", target); break
            except subprocess.CalledProcessError:
                if wait is None: raise
                time.sleep(wait)
        if os.environ.get("MAC_SIGNER"): run("codesign", "--sign", os.environ["MAC_SIGNER"], "--timestamp", target)
        if os.environ.get("MAC_NOTARY"):
            notarize(target)
            run("xcrun", "stapler", "staple", target)
    print(target)


def release(pages, folder):
    new = package.version()
    if not new["date"]: raise SystemExit(f"Version {new['version']} has no date in app/changes.json yet. Add it, build the pages again and merge that first.")
    target = pathlib.Path(folder) / f"{NAME} {new['version']} for Mac{'' if CHIP == 'arm64' else ' with Intel chip'}.dmg"
    if target.exists(): raise SystemExit(f"{target} exists already. Add a new version to app/changes.json instead of replacing it.")
    build(pages, target)


if __name__ == "__main__": (release if pathlib.Path(sys.argv[2]).is_dir() else build)(*sys.argv[1:3])
