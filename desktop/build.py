"""Builds the installer of the desktop version. Works on Linux and on Windows.

Usage: python desktop/build.py <folder with the built web pages> <output.exe, or a folder>

In a folder, the installer is put in a ZIP named after the version on top of app/changes.json, because some programs do not
let people download an .exe. A version that is there already is not replaced.
Needs Python 3.13, the .NET SDK (8 or later) and NSIS (`apt install dotnet-sdk-8.0 nsis`), and the internet for the parts in runtime.py.
"""
import hashlib, pathlib, re, shutil, subprocess, sys, tempfile, zipfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "reader/windows"))
import package  # noqa: E402
sys.path.insert(0, str(HERE))
import runtime  # noqa: E402

SAME = HERE / "Barbershop.sha256"  # of the program that was handed out last
PROGRAM = ("Barbershop.exe", "Barbershop.exe.config", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")


def assemble(pages, files, work):
    """Puts everything that the desktop version consists of into the folder `files`. Returns the version, also as four numbers."""
    number = package.version()["version"]
    parts = (re.findall(r"\d+", number) + ["0"] * 4)[:4]
    # The same files as the ZIP version, except for what starts that one and installs its Python. This version brings its Python along.
    contents = package.contents(pages) | {"app/starting.html": HERE / "starting.html"}
    name_of_build = package.build_name(contents | {"desktop/runtime.py": HERE / "runtime.py"})
    for name in (package.START, "reader/windows/start.ps1", "reader/windows/requirements.lock"): del contents[name]
    for name, source in contents.items():
        (files / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, files / name)
    (files / "app/build.txt").write_text(name_of_build + "\n", encoding="utf-8", newline="\n")
    runtime.build(files / "python")
    subprocess.run(["dotnet", "build", str(HERE / "Barbershop.csproj"), "-c", "Release", "--nologo", "-v", "quiet", "-o", str(work / "program")], check=True)
    for name in PROGRAM: shutil.copy(work / "program" / name, files)
    shutil.copy(work / "program/runtimes/win-x64/native/WebView2Loader.dll", files)
    return number, parts


def build(pages, target, same=None):
    """With `same`, Barbershop.exe has to have that checksum."""
    with tempfile.TemporaryDirectory() as work:
        files = pathlib.Path(work) / "files"
        number, parts = assemble(pages, files, pathlib.Path(work))
        made = hashlib.sha256((files / "Barbershop.exe").read_bytes()).hexdigest()
        if same and made != same: raise SystemExit(f"Barbershop.exe is not the file from before. If src/ or the icon changed on purpose, raise the version in Barbershop.csproj, build again, put the new checksum into {SAME.name}, and have the new file approved: {made}")
        makensis = shutil.which("makensis") or r"C:\Program Files (x86)\NSIS\makensis.exe"
        values = dict(VERSION=number, NUMBER=".".join(parts), BUILD=(files / "app/build.txt").read_text(encoding="utf-8").strip(), FILES=files, ICON=HERE / "barbershop.ico", SIDE=HERE / "installer.bmp", TARGET=pathlib.Path(target).resolve())
        subprocess.run([makensis, "-V2", "-WX", "-INPUTCHARSET", "UTF8", *(f"-D{k}={v}" for k, v in values.items()), str(HERE / "installer.nsi")], check=True)


def release(pages, folder):
    new = package.version()
    if not new["date"]: raise SystemExit(f"Version {new['version']} has no date in app/changes.json yet. Add it, build the pages again and merge that first.")
    name = f"Quartet Theory {new['version']} installer"
    target = pathlib.Path(folder) / f"{name}.zip"
    if target.exists(): raise SystemExit(f"{target} exists already. Add a new version to app/changes.json instead of replacing it.")
    with tempfile.TemporaryDirectory() as work:
        program = pathlib.Path(work) / f"{name}.exe"
        build(pages, program, SAME.read_text().split()[0])
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z: z.write(program, program.name)
    print(target)


if __name__ == "__main__": (release if pathlib.Path(sys.argv[2]).is_dir() else build)(*sys.argv[1:3])
