"""Looks for Synthesizer V Studio 2 on this computer, and says whether it can work with the app."""
import json
import os
import plistlib
import re
import sys
import time
from pathlib import Path
from xml.etree import ElementTree

NEEDED = (2, 1, 1)  # the first version whose scripts can write pitch lines
NAME = re.compile(r"Synthesizer V Studio\b(?: (\d+))?", re.I)
PROGRAM = "synthv-studio.exe"
MOST_PROJECTS, MOST_BYTES = 60, 30_000_000
PAUSE, SETTLED = 5, 3  # seconds between two rounds of writing the list of voices, and after which one has ended
SHOP = 20  # voices in alphabetical order that are surely the shop's part of that list. It has more than 100
ONLY_IN_CLOUD = 0x1000 | 0x400000  # Windows marks such files as offline, or as fetched when they are read
NOT_HERE = 0x40000000  # macOS marks files so that are only in iCloud or another online folder (SF_DATALESS)
UNINSTALL = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"


def numbers(version): return tuple(int(n) for n in re.findall(r"\d+", version or "")[:3])


def installed_programs():
    """(name, version, folder) for everything that Windows lists as installed."""
    import winreg
    for root, view in ((winreg.HKEY_LOCAL_MACHINE, winreg.KEY_WOW64_64KEY), (winreg.HKEY_LOCAL_MACHINE, winreg.KEY_WOW64_32KEY), (winreg.HKEY_CURRENT_USER, 0)):
        try: listing = winreg.OpenKey(root, UNINSTALL, 0, winreg.KEY_READ | view)
        except OSError: continue
        with listing:
            for i in range(winreg.QueryInfoKey(listing)[0]):
                facts = {}
                try:
                    with winreg.OpenKey(listing, winreg.EnumKey(listing, i), 0, winreg.KEY_READ | view) as key:
                        for field in ("DisplayName", "DisplayVersion", "InstallLocation"):
                            try: facts[field] = str(winreg.QueryValueEx(key, field)[0])
                            except OSError: facts[field] = ""
                except OSError: continue
                yield facts["DisplayName"], facts["DisplayVersion"], facts["InstallLocation"].strip('" ')


def file_version(path):
    """The version that a Windows program carries in its file, or ""."""
    import ctypes
    library, path = ctypes.WinDLL("version"), str(path)
    size = library.GetFileVersionInfoSizeW(path, None)
    data, value, length = ctypes.create_string_buffer(size or 1), ctypes.c_void_p(), ctypes.c_uint()
    if not size or not library.GetFileVersionInfoW(path, 0, size, data) or not library.VerQueryValueW(data, "\\", ctypes.byref(value), ctypes.byref(length)): return ""
    high, low = (ctypes.c_uint32 * 4).from_address(value.value)[2:4]
    return f"{high >> 16}.{high & 0xFFFF}.{low >> 16}"


def look_on_windows(programs=None, folders=None, version_of=None):
    """The versions of Synthesizer V Studio that are there, as text. An empty text is one whose version cannot be read."""
    if programs is None: programs = installed_programs()
    if folders is None: folders = [Path(os.environ[v]) for v in ("ProgramW6432", "ProgramFiles") if os.environ.get(v)]
    version_of, found, seen = version_of or file_version, [], set()
    for name, version, folder in programs:
        kind = NAME.match(name)
        if not kind or folder and not (Path(folder) / PROGRAM).is_file(): continue  # a voice, a plugin, or files that were deleted by hand
        if not folder and not version: continue
        if folder: seen.add(Path(folder).resolve())
        found.append(agree(version, kind[1]))
    for folder in {f.resolve() for base in folders for f in base.glob("Synthesizer V Studio*") if (f / PROGRAM).is_file()} - seen:
        found.append(agree(version_of(folder / PROGRAM), (NAME.match(folder.name) or [None, None])[1]))
    return found


def mac_programs(folders=None):
    """[(version, the .app)] of Synthesizer V Studio on a Mac. An empty text is a version that cannot be read."""
    found = []
    for app in sorted(a for f in folders or (Path("/Applications"), Path.home() / "Applications") for deep in ("*.app", "*/*.app") for a in f.glob(deep)):
        kind = NAME.match(app.stem)
        if not kind: continue
        try: about = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        except (OSError, ValueError, plistlib.InvalidFileException): continue  # not a program, or one that is half deleted
        found.append((agree(str(about.get("CFBundleShortVersionString") or about.get("CFBundleVersion") or ""), kind[1]), app))
    return found


def look_on_a_mac(folders=None): return [version for version, _ in mac_programs(folders)]


def find_mac_program(folders=None):
    """The .app that opens a project, or None."""
    good = [(numbers(v), app) for v, app in mac_programs(folders) if numbers(v) >= NEEDED]
    return max(good)[1] if good else None


def find_program(programs=None, folders=None, version_of=None):
    """The program itself, or None. A project is opened with it, since Windows may give .svp files to an older version."""
    if programs is None: programs = installed_programs()
    if folders is None: folders = [Path(os.environ[v]) for v in ("ProgramW6432", "ProgramFiles") if os.environ.get(v)]
    version_of, there = version_of or file_version, {}
    for name, version, folder in programs:
        kind = NAME.match(name)
        if kind and folder and (Path(folder) / PROGRAM).is_file(): there[Path(folder).resolve()] = agree(version, kind[1])
    for folder in {f.resolve() for base in folders for f in base.glob("Synthesizer V Studio*") if (f / PROGRAM).is_file()} - set(there):
        there[folder] = agree(version_of(folder / PROGRAM), (NAME.match(folder.name) or [None, None])[1])
    good = [(numbers(v), f / PROGRAM) for f, v in there.items() if numbers(v) >= NEEDED]
    return max(good)[1] if good else None


def agree(version, named):
    """The version, unless it does not fit the number in the program's name and so counts something else."""
    if named and numbers(version)[:1] != (int(named),): return ""
    return ".".join(map(str, numbers(version)))


def user_folder():
    """Where Synthesizer V Studio 2 keeps a person's own files, such as scripts."""
    if os.name == "nt": base = Path(os.environ.get("APPDATA") or Path.home() / "AppData/Roaming")
    else: base = Path.home() / "Library/Application Support"
    return base / "Dreamtonics/Synthesizer V Studio 2"


def installed_voices(home=None):
    """The versions of each installed voice, as [{"200", "201"}, ...]. Which name belongs to which folder is not in any file that other programs can read."""
    out = []
    try: folders = [f for f in ((home or user_folder()) / "databases").iterdir() if f.is_dir()]
    except OSError: return out
    for folder in folders:
        try: versions = {v.name for v in folder.iterdir() if v.name.isdigit() and any(v.glob("*.dnni"))}
        except OSError: continue
        if versions: out.append(versions)
    return out


def own_voices(home=None, now=None):
    """[(name, languages)] of the voices in the person's Synthesizer V account, installed or not.

    At each start, the program writes a file about every voice to databases/meta: first those of the account, then the rest of the shop in
    alphabetical order. Nothing in the files tells the two apart, so this goes by the time each was written. That is how version 2.3.1 does
    it, and it is not documented, so a list that looks different gives no voices rather than wrong ones."""
    files = []
    try:
        for path in ((home or user_folder()) / "databases/meta").glob("*.json"): files.append((path.stat().st_mtime_ns, path))
    except OSError: return []
    files.sort()
    if not files or (now or time.time()) - files[-1][0] / 1e9 < SETTLED: return []
    # Files from an earlier start are left over from voices that are gone.
    last = max((i for i in range(1, len(files)) if files[i][0] - files[i - 1][0] > PAUSE * 1e9), default=0)
    files = files[last:]
    if len({when for when, _ in files}) < len(files): return []  # copied, or on a disk that does not keep the time well enough
    voices = []
    for _, path in files:
        try:
            about = json.loads(path.read_text(encoding="utf-8").rstrip("\0"))
            voices.append((str(about["name"]), [str(x) for x in about["languages"]]))
        except (OSError, ValueError, KeyError, TypeError): return []
    order = [re.sub(r"\W", "", name).casefold() for name, _ in voices]
    starts = [0, *(i for i in range(1, len(order)) if order[i] < order[i - 1])]
    length, start = max((end - begin, -begin) for begin, end in zip(starts, [*starts[1:], len(order)]))
    if length < SHOP: return []
    start = -start
    while start and order[start - 1].startswith("choirvoices"): start -= 1  # the shop's part begins with these
    return voices[:start]


def remembered_projects(home=None):
    """The projects that the program lists as recently opened, and its own safety copies, newest first. They name the voices they use."""
    home, paths = home or user_folder(), []
    try: paths += [Path(item.get("path")) for item in ElementTree.parse(home / "settings/settings.xml").iter("FileItem") if item.get("path")]
    except (OSError, ElementTree.ParseError): pass
    found = {}
    for path in [*paths, *(home / "recovery").glob("**/*.svp")]:
        try: facts = path.stat()
        except (OSError, ValueError): continue
        # Reading a file that is only in the cloud would download it.
        if path.suffix.lower() == ".svp" and facts.st_size < MOST_BYTES and not getattr(facts, "st_file_attributes", 0) & ONLY_IN_CLOUD and not getattr(facts, "st_flags", 0) & NOT_HERE: found[path] = facts.st_mtime
    return sorted(found, key=found.get, reverse=True)[:MOST_PROJECTS]


def find_studio(look=None, home=None):
    """dict(found, version, scripts, problem). `problem` is None when the app can work with it."""
    home, needed = home or user_folder(), ".".join(map(str, NEEDED))
    versions = (look or (look_on_windows if os.name == "nt" else look_on_a_mac if sys.platform == "darwin" else list))()
    good = [v for v in versions if not v or numbers(v) >= NEEDED]
    # An unusual installation can still be told by the folder that the program made, but not when only an older one is there.
    if good or not versions and os.path.isdir(home):  # is_dir fails when a virus scanner refuses the folder
        version = max(good, key=numbers, default="")
        return dict(found=True, version=version or None, scripts=home / "scripts", problem=None)
    if versions:
        version = max(versions, key=numbers)
        return dict(found=True, version=version, scripts=None, problem=dict(code="too-old", message=f"Synthesizer V Studio {version} is installed, and the app needs Synthesizer V Studio 2 Pro, version {needed} or newer."))
    return dict(found=False, version=None, scripts=None, problem=dict(code="missing", message="Synthesizer V Studio 2 Pro was not found on this computer."))
