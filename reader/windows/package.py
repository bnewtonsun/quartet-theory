"""Packs the app's built web pages, the reader and the vocals service into one ZIP for a Windows PC.

Usage: python reader/windows/package.py <folder with the built web pages> <output.zip, or a folder>

In a folder, the ZIP is named after the version on top of app/changes.json, and a version that is there already is not replaced.
"""
import hashlib, json, pathlib, sys, zipfile

HERE = pathlib.Path(__file__).resolve().parent
READER = HERE.parent
ROOT = READER.parent
TOP = "Quartet Theory"
START = "Start Quartet Theory.bat"


def version():
    """The newest version in app/changes.json. Its date is None while it is being prepared."""
    return json.loads((ROOT / "app/changes.json").read_text(encoding="utf-8"))[0]


def contents(pages):
    """Every file of the app: its name in the package, and where it is now."""
    pages = pathlib.Path(pages)
    if not (pages / "index.html").is_file(): raise SystemExit(f"There is no index.html in {pages}")
    files = {START: HERE / START}
    files |= {f"reader/{f.name}": f for f in READER.glob("*.py") if not f.name.startswith("test_")}
    files |= {f"reader/{folder}/{f.name}": f for folder in ("shapes", "wordlist") for f in (READER / folder).iterdir()}
    files |= {f"reader/windows/{name}": HERE / name for name in ("start.ps1", "requirements.lock")}
    files |= {name: ROOT / name for name in ("app/serve.py", "assistant/service.py", "assistant/claude_app.py", "assistant/files.py", "assistant/plugin.py", "assistant/server.py", "contract/assistant-tools.json")}
    for folder, kinds in (("vocals", ("*.py", "*.json", "*.gz", "*.LICENSE", "synthv/barbershop-sing.lua", "host/singing_host.dll")), ("contract", ("validate.py", "edits.py", "song.py", "performance.py", "signature.py", "transpose.py", "performance.json", "schemas/*.json"))):
        files |= {f.relative_to(ROOT).as_posix(): f for kind in kinds for f in (ROOT / folder).glob(kind) if not f.name.startswith(("test_", "pretend_"))}
    files |= {f"app/dist/{f.relative_to(pages).as_posix()}": f for f in pages.rglob("*") if f.is_file()}
    return files


def build_name(files):
    """The text for app/build.txt: the version, its day, and a code for exactly what is in it."""
    code = hashlib.sha256()
    for name in sorted(files): code.update(name.encode() + b"\0" + hashlib.sha256(files[name].read_bytes()).digest())
    new = version()
    return f"{new['version']} ({new['date'] or 'test copy'}, {code.hexdigest()[:8]})"


def package(pages, target):
    files, target, new = contents(pages), pathlib.Path(target), version()
    if target.is_dir():
        if not new["date"]: raise SystemExit(f"Version {new['version']} has no date in app/changes.json yet. Add it, build the pages again and merge that first.")
        target = target / f"Quartet Theory {new['version']}.zip"
        if target.exists(): raise SystemExit(f"{target} exists already. Add a new version to app/changes.json instead of replacing it.")
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for name in sorted(files): z.write(files[name], f"{TOP}/{name}")
        z.writestr(f"{TOP}/app/build.txt", build_name(files) + "\n")
    print(target)


if __name__ == "__main__": package(*sys.argv[1:3])
