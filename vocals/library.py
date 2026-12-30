"""Finds the learning tracks of a song in the folders where a person keeps them. The rules are in contract/README.md under "Learning tracks".

Tracks that the app made say in their tags which song they belong to, so they are found again under any name and in any folder.
Others are found by the title in their name, their tags or their folder. Where that is not certain, the app asks, and the answer is kept.
Nothing here ever deletes a file. The only ones that it moves are those whose names the app needs for new tracks: they go into a folder "Earlier"."""
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path

from learning_tracks import MARK, file_name

SOUNDS = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".wav": "audio/wav", ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg"}
MOST = 20_000  # files that are looked at, in case someone chooses a folder with everything in it
ONLINE_ONLY = 0x400000  # Windows downloads such a file, for example from OneDrive, as soon as anyone reads from it
NOT_HERE = 0x40000000  # the same on a Mac, for example from iCloud
LIKE = 0.82  # how alike two titles have to be before the app asks whether they are the same song

VOICES = {"tenor": "T", "lead": "L", "baritone": "R", "bari": "R", "bass": "B"}
KINDS = {"missing": "missing", "minus": "missing", "without": "missing", "no": "missing", "but": "missing", "left": "left", "right": "right",
         "predominant": "predominant", "predom": "predominant", "dominant": "predominant", "prominent": "predominant", "heavy": "predominant",
         "solo": "solo", "only": "solo", "alone": "solo", "isolated": "solo", "mix": "mix", "full": "mix", "all": "mix", "balanced": "mix"}
FILLERS = {"part", "parts", "track", "tracks", "learning", "voice", "voices", "vocal", "vocals", "others", "other", "channel", "ear", "side", "in", "on", "the", "stereo", "mono", "mp3"}
EARLIER, MADE = "Earlier", re.compile(r"Made \d{4}-\d\d-\d\d, ")  # inside the folder of a song: the sets that newer ones took the place of, each in a folder of its own
ORDER = ("mix", "solo", "left", "right", "predominant", "missing", "part", "other")


def words(text): return re.findall(r"[^\W_]+", re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text).casefold())


def what_it_is(said):
    """(singer id or None, kind) for words such as "Bari Left". None when they say something else, such as a part of a title."""
    if not said or not all(w in VOICES or w in KINDS or w in FILLERS for w in said): return None
    singers, kinds = {VOICES[w] for w in said if w in VOICES}, [KINDS[w] for w in said if w in KINDS]
    if not singers: return (None, "mix") if "mix" in kinds else None
    if len(singers) > 1: return (None, "mix") if singers == set("TLRB") and "missing" not in kinds else (None, "other")
    kind = next((k for k in ("missing", "predominant") if k in kinds), None) or next((k for k in kinds if k in ("left", "right", "solo")), "part")
    return singers.pop(), kind


def parse(stem):
    """(title, singer id or None, kind) of a file name such as "01 Aura Lee - Bari-Left". The title is empty when the name has none."""
    stem = re.sub(r"^\s*(0\d|\d{1,3}\s*[.)_-])[\s._-]*(?=\S)", "", stem)
    if " " not in stem: stem = stem.replace("_", " ")
    pieces = [m for m in re.finditer(r"(?:(?!\s[-–—]+\s)[^_()\[\]])+", stem) if words(m[0])]
    for side in (-1, 0):
        rest, said = list(pieces), []
        while rest and all(w in VOICES or w in KINDS or w in FILLERS for w in words(rest[side][0])): said.insert(0 if side else len(said), rest.pop(side))
        while said and not (it := what_it_is([w for m in said for w in words(m[0])])): rest.insert(len(rest) if side else 0, said.pop(0 if side else -1))
        if said: return stem[rest[0].start():rest[-1].end()].strip(" -–—") if rest else "", *it
    # "Aura Lee Tenor": the longest end of the name that says what the track is
    found = list(re.finditer(r"[^\s_-]+", stem))
    for i, m in enumerate(found):
        if it := what_it_is(words(stem[m.start():])): return stem[:m.start()].strip(" _-"), *it
    return stem.strip(), None, "other"


def bare(title):
    """A title without what people write differently: capitals, accents, marks, spaces, and "The" at the start."""
    plain = "".join(c for c in unicodedata.normalize("NFKD", title.casefold().replace("&", " and ")) if not unicodedata.combining(c))
    return "".join(re.findall(r"[^\W_]+", re.sub(r"^\s*(the|an?)\s+", "", plain)))


def alike(one, other):
    """Whether two titles could be the same song, so that it is worth asking."""
    a, b = bare(one), bare(other)
    if not a or not b: return False
    if SequenceMatcher(None, a, b).ratio() >= LIKE or bare(re.sub(r"[(\[].*?[)\]]", "", one)) == bare(re.sub(r"[(\[].*?[)\]]", "", other)) != "": return True
    short, long = sorted((words(one), words(other)), key=len)
    return len(short) > 1 and any(long[i:i + len(short)] == short for i in range(len(long) - len(short) + 1))


def read_tags(path):
    """The title and the song mark in the ID3 tag at the start of an MP3 file."""
    out = {}
    with open(path, "rb") as f:
        head = f.read(10)
        if head[:3] != b"ID3" or head[3:4] not in (b"\3", b"\4"): return out
        number = lambda b, bits: sum(x << bits * (3 - i) for i, x in enumerate(b))
        bits = 7 if head[3] == 4 else 8
        data = f.read(min(number(head[6:10], 7), 1 << 17))
    at = (number(data[:4], bits) + (0 if bits == 7 else 4)) if head[5] & 0x40 else 0
    while at + 10 < len(data) and data[at]:
        name, size = data[at:at + 4], number(data[at + 4:at + 8], bits)
        body, at = data[at + 10:at + 10 + size], at + 10 + size
        if name not in (b"TIT2", b"TXXX") or not body or body[0] > 3: continue
        texts = body[1:].decode(("latin-1", "utf-16", "utf-16-be", "utf-8")[body[0]], "replace").replace("\ufeff", "").split("\0")
        if name == b"TIT2": out["title"] = texts[0].strip()
        elif texts[0] == MARK and len(texts) > 1: out["song"] = texts[1].strip()
    return out


def cloud_folders(home):
    """[(name, folder)] of the cloud services that keep a folder in step with this computer: OneDrive, Google Drive, Dropbox, Box and iCloud."""
    out = []
    env = lambda name: Path(os.environ[name]) if os.environ.get(name) else None
    try: out += [(p.name, p) for p in sorted(home.glob("OneDrive*"))]
    except OSError: pass
    out += [(p.name, p) for n in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial") if (p := env(n))]
    for place in (env("APPDATA"), env("LOCALAPPDATA"), home / ".dropbox"):  # Dropbox writes down where people put its folder
        if not place: continue
        try: accounts = json.loads((place / ("info.json" if place.name == ".dropbox" else "Dropbox/info.json")).read_text(encoding="utf-8"))
        except (OSError, ValueError): continue
        for account in accounts.values() if isinstance(accounts, dict) else ():
            if isinstance(account, dict) and isinstance(account.get("path"), str): out.append(("Dropbox", Path(account["path"])))
    out += [(n, home / f) for n, f in (("Dropbox", "Dropbox"), ("Google Drive", "Google Drive"), ("Google Drive", "My Drive"), ("Box", "Box"), ("iCloud Drive", "iCloudDrive"))]
    out += [("Google Drive", Path(d) / "My Drive") for d in getattr(os, "listdrives", lambda: [])()]
    if sys.platform == "darwin":
        out.append(("iCloud Drive", home / "Library/Mobile Documents/com~apple~CloudDocs"))
        # Their names go on with the account, such as "GoogleDrive-" and an email address
        try: out += [(p.name.split("-")[0].replace("GoogleDrive", "Google Drive"), p) for p in sorted((home / "Library/CloudStorage").iterdir()) if p.name[0] != "."]
        except OSError: pass
    there, seen = [], set()
    for name, path in out:
        try:
            if not path.is_dir() or (real := os.path.normcase(path.resolve())) in seen: continue
        except OSError: continue
        seen.add(real)
        there.append((name, path))
    return there


def move(source, target):
    """Never replaces a file. Windows refuses a move for a moment while another program reads the file."""
    if target.exists(): raise FileExistsError(target)
    for wait in (.1, .3, 1, None):
        try: return os.rename(source, target)
        except PermissionError:
            if wait is None: raise
            time.sleep(wait)


def is_earlier(folder): return folder.parent.name == EARLIER and MADE.match(folder.name) is not None


def code(text): return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()[:20]


class Refusal(Exception):
    """A sentence for the person."""


class Library:
    def __init__(self, private, usual):
        self.file, self.usual = Path(private) / "library.json", Path(usual)
        self.lock, self.tags, self.paths = threading.RLock(), {}, {}
        try: kept = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError): kept = {}
        self.kept = kept if isinstance(kept, dict) else {}
        for name, kind in (("also", list), ("yes", dict), ("no", dict), ("chosen", dict)):
            if not isinstance(self.kept.get(name), kind): self.kept[name] = kind()

    def keep(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        draft = self.file.with_suffix(".part")
        draft.write_text(json.dumps(self.kept, indent=1, ensure_ascii=False), encoding="utf-8")
        os.replace(draft, self.file)

    # The folders

    @property
    def folder(self):
        """Where new tracks go."""
        return Path(self.kept["folder"]) if isinstance(self.kept.get("folder"), str) else self.usual

    @property
    def also(self): return [Path(p) for p in self.kept["also"]]

    def check(self, given, new=False):
        path = Path(str(given).strip().strip('"'))
        if not path.is_absolute(): raise Refusal("Give the whole path of the folder, such as " + ("C:\\Music\\Learning tracks." if os.name == "nt" else f"{Path.home()}/Music/Learning tracks."))
        path = Path(os.path.normpath(path))
        if path == path.parent or path in (Path.home(), *Path.home().parents): raise Refusal(f"{path} holds much more than learning tracks. Choose a folder inside it.")
        try:
            if new:
                path.mkdir(parents=True, exist_ok=True)
                probe = path / f".quartet-{os.getpid()}"
                probe.write_bytes(b"")
                probe.unlink()
            elif not path.is_dir(): raise Refusal(f"There is no folder {path}.")
        except OSError: raise Refusal(f"The app cannot write to {path}. Choose another folder.")
        return path

    def settle(self, wanted):
        """Takes `folder`, where new tracks go, or `also`, all the other folders to look in. An old folder with tracks in it is still looked in."""
        if not isinstance(wanted, dict): raise Refusal("Choose a folder.")
        with self.lock:
            also = self.also
            if isinstance(wanted.get("also"), list): also = [p if (p := Path(str(x))) in also else self.check(x) for x in wanted["also"]]
            if "folder" in wanted:
                old, new = self.folder, self.check(wanted["folder"], new=True)
                if old != new and next(self.sounds(old), None): also.append(old)
                self.kept["folder"] = str(new)
            self.kept["also"] = [str(p) for p in dict.fromkeys(also) if p != self.folder]
            self.keep()

    @staticmethod
    def browse(given=""):
        """The folders inside one, for choosing. Without one, it starts in the user folder."""
        home = Path.home()
        path = Path(given) if given else home
        if not path.is_absolute(): raise Refusal("This folder cannot be opened.")
        try: inside = sorted((e.name for e in os.scandir(path) if e.is_dir() and e.name[0] not in ".$" and not getattr(e.stat(follow_symlinks=False), "st_file_attributes", 0) & 2), key=str.casefold)
        except OSError: raise Refusal(f"{path} cannot be opened.")
        places = [(home.name or "Home", home), *((n, home / n) for n in ("Desktop", "Documents", "Downloads", "Music"))]
        places += [(d, Path(d)) for d in getattr(os, "listdrives", lambda: [])()]
        if sys.platform == "darwin":
            places += [(p.name, p) for p in sorted(Path("/Volumes").glob("*"))]
        return dict(path=str(path), **({"parent": str(path.parent)} if path != path.parent else {}), folders=[dict(name=n, path=str(path / n)) for n in inside],
                    places=[dict(name=n, path=str(p)) for n, p in places if p.is_dir()], clouds=[dict(name=n, path=str(p)) for n, p in cloud_folders(home)])

    # What is in them

    @staticmethod
    def sounds(folder):
        for at, inside, files in os.walk(folder):
            inside[:] = sorted(d for d in inside if d[0] not in ".$")
            for name in sorted(files):
                if Path(name).suffix.lower() in SOUNDS and name[0] != ".": yield Path(at) / name

    def tags_of(self, path):
        try: facts = path.stat()
        except OSError: return {}
        stamp = (facts.st_size, facts.st_mtime_ns)
        if self.tags.get(path, (None,))[0] != stamp:
            tags = {}
            if path.suffix.lower() == ".mp3" and not getattr(facts, "st_file_attributes", 0) & ONLINE_ONLY and not getattr(facts, "st_flags", 0) & NOT_HERE:
                try: tags = read_tags(path)
                except (OSError, ValueError): pass
            self.tags[path] = stamp, tags
        return self.tags[path][1]

    def track(self, path, root):
        """What is known about one file: what it is, and every title that it could stand for."""
        tags = self.tags_of(path)
        title, singer, kind = parse(path.stem)
        tagged, singer2, kind2 = parse(tags.get("title", ""))
        if kind == "other" and kind2 != "other": singer, kind = singer2, kind2
        near = path.parent
        while near != root and root in near.parents and not parse(near.name)[0]: near = near.parent  # a folder such as "Tenor" inside that of the song
        folder = parse(near.name)[0] if near != root else ""
        name = title or tagged or folder or path.stem
        return dict(path=path, singer=singer, kind=kind, song=tags.get("song"), title=name, titles=[t for t in (title, path.stem, tagged, folder) if t],
                    set=code(f"{path.parent}|{bare(name)}|{tags.get('song', '')}"))

    def scan(self):
        """({set id: its tracks}, whether everything was looked at)"""
        out, seen = {}, set()
        for root in dict.fromkeys([self.folder, *self.also]):
            for path in self.sounds(root):
                if path in seen: continue
                if len(seen) >= MOST: return out, False
                seen.add(path)
                track = self.track(path, root)
                out.setdefault(track["set"], []).append(track)
                self.paths[code(str(path))] = path
        return out, True

    def fits(self, title, song, tracks):
        """True for the tracks of this song, None when the person has to say, and False for those of another."""
        given = tracks[0]["set"]
        if song in self.kept["yes"].get(given, []): return True
        if song in self.kept["no"].get(given, []): return False
        marked = tracks[0]["song"]
        if marked: return True if marked == song else None if any(bare(t) == bare(title) for t in tracks[0]["titles"]) else False
        same = {bare(title), bare(file_name(title))} - {""}
        titles = {t for track in tracks for t in track["titles"]}
        return True if any(bare(t) in same for t in titles) else None if any(alike(t, title) for t in titles) else False

    @staticmethod
    def public(tracks, ids=None, whole=False):
        first = tracks[0]
        out = dict(id=",".join(ids or [first["set"]]), title=first["title"], folder=str(first["path"].parent), count=len(tracks), **({"earlier": True} if is_earlier(first["path"].parent) else {}))
        if whole:
            place = lambda t: (ORDER.index(t["kind"]), "TLRB".find(t["singer"] or "T"), t["path"].name)
            out["tracks"] = [dict(id=code(str(t["path"])), name=t["path"].stem, kind=t["kind"], **({"voice": t["singer"]} if t["singer"] else {})) for t in sorted(tracks, key=place)]
        return out

    def about(self, title="", song=""):
        """The folders, and the sets of tracks for a song: those that are certain, those to ask about, and all others."""
        with self.lock:
            sets, everything = self.scan()
            mine, maybe, others = {}, [], []
            for given, tracks in sets.items():
                fit = self.fits(title, song, tracks) if title else False
                if fit: mine.setdefault(tracks[0]["path"].parent, []).append(given)
                elif is_earlier(tracks[0]["path"].parent) and song not in self.kept["no"].get(given, []): continue  # only of use with the song they were made for
                else: (others if fit is False else maybe).append(self.public(tracks))
            together = [self.public([t for g in ids for t in sets[g]], ids, whole=True) for ids in mine.values()]
            for s in together:
                if keys := [k for k, folder in self.kept["chosen"].get(song, {}).items() if folder == s["folder"]]: s["chosen"] = keys
            newest = {str(folder): max(self.tags[t["path"]][0][1] for g in ids for t in sets[g] if t["path"] in self.tags) for folder, ids in mine.items()} if any(map(is_earlier, mine)) else {}
            return dict(folder=str(self.folder), usual=self.folder == self.usual, also=[dict(path=str(p), found=p.is_dir()) for p in self.also], complete=everything,
                        sets=sorted(together, key=lambda s: (s.get("earlier", False), not Path(s["folder"]).is_relative_to(self.folder), -newest.get(s["folder"], 0) if s.get("earlier") else -s["count"])), maybe=maybe, others=sorted(others, key=lambda s: (bare(s["title"]), s["folder"])))

    def answer(self, ids, song, belongs):
        """Keeps what a person said about a set of tracks and a song."""
        if not song: raise Refusal("Open the song first.")
        with self.lock:
            for given in ids.split(","):
                for name, on in (("yes", belongs), ("no", not belongs)):
                    songs = [s for s in self.kept[name].get(given, []) if s != song] + [song] * on
                    if songs: self.kept[name][given] = songs
                    else: self.kept[name].pop(given, None)
            self.keep()

    def choose(self, song, key, folder):
        """Keeps which set a person listens to when the song is in this key. By its folder, since the id changes when a track is added."""
        if not song: raise Refusal("Open the song first.")
        with self.lock:
            self.kept["chosen"].setdefault(song, {})[key] = str(folder)
            self.keep()

    def path(self, given):
        """The file with this id. Only files that were found in the folders have one."""
        with self.lock:
            if given not in self.paths: self.scan()
            path = self.paths.get(given)
        if not path or not path.is_file(): raise FileNotFoundError(given)
        return path

    def place(self, ids):
        """The folder that holds a set."""
        with self.lock: tracks = self.scan()[0].get(ids.split(",")[0])
        if not tracks: raise FileNotFoundError(ids)
        return tracks[0]["path"].parent

    # New tracks

    def folder_for(self, title, song=""):
        """The folder for the tracks of a song. Another song with the same title gets a folder of its own."""
        with self.lock:
            for n in range(1, 1000):
                folder = self.folder / (file_name(title) + (f" ({n})" if n > 1 else ""))
                try: files = [p for p in folder.iterdir() if p.suffix.lower() in SOUNDS]
                except OSError: return folder
                tracks = [self.track(p, self.folder) for p in files]
                if not song or all(t["song"] in (None, song) or song in self.kept["yes"].get(t["set"], []) for t in tracks): return folder
            return folder

    def bring(self, made, folder, song="", key=""):
        """Puts newly made tracks into the folder of a song, all or none. Those that have their names now move to "Earlier". Others stay.
        The new ones are what a person wants to hear next, so they are chosen."""
        folder = Path(folder)
        wait, moved, aside = folder / f".new-{os.getpid()}-{time.monotonic_ns()}", [], None
        with self.lock:
            try:
                wait.mkdir(parents=True)
                for path in made: shutil.copyfile(path, wait / path.name)  # the folder can be on another drive
                old = [folder / p.name for p in made if (folder / p.name).exists()]
                if old:
                    belongs = any(song in self.kept["yes"].get(self.track(p, self.folder)["set"], []) for p in old)
                    aside = self.aside(folder, max(p.stat().st_mtime for p in old))
                    for path in old:
                        move(path, aside / path.name)
                        moved.append((path, aside / path.name))
                    if belongs:
                        for given in {self.track(p, self.folder)["set"] for _, p in moved}: self.answer(given, song, True)
                for path in made:
                    move(wait / path.name, folder / path.name)
                    moved.append((wait / path.name, folder / path.name))
            except OSError:
                for source, target in reversed(moved): move(target, source)
                if aside:
                    try: aside.rmdir(), aside.parent.rmdir()
                    except OSError: pass  # it holds other sets
                raise
            finally: shutil.rmtree(wait, ignore_errors=True)
            if song and self.kept["chosen"].get(song):
                try: self.choose(song, key, folder)
                except OSError: pass  # the tracks are there all the same

    @staticmethod
    def aside(folder, made):
        """A new folder for a set of tracks, named after the time they were made."""
        at = time.localtime(made)
        name = f"Made {time.strftime('%Y-%m-%d', at)}, {at.tm_hour % 12 or 12}.{at.tm_min:02} {'PM' if at.tm_hour >= 12 else 'AM'}"
        for n in range(1, 1000):
            path = folder / EARLIER / (name + (f" ({n})" if n > 1 else ""))
            if not path.exists(): break
        path.mkdir(parents=True)
        return path

    def add(self, upload, name, title, song):
        """Copies a track that a person has into the folder of a song. It never replaces another file."""
        name = Path(name.replace("\\", "/")).name
        if Path(name).suffix.lower() not in SOUNDS: raise Refusal(f"{name or 'This'} is not a sound file that the app can play. It takes MP3, M4A, WAV, FLAC and OGG.")
        folder, stem, ending = self.folder_for(title, song), file_name(Path(name).stem), Path(name).suffix.lower()
        with self.lock:
            try:
                folder.mkdir(parents=True, exist_ok=True)
                for n in range(1, 1000):
                    target = folder / f"{stem}{f' ({n})' if n > 1 else ''}{ending}"
                    if not target.exists():
                        shutil.copyfile(upload, target)
                        break
                    if target.read_bytes() == Path(upload).read_bytes(): break
            except OSError: raise Refusal(f"The track could not be put into {folder}.")
            self.answer(self.track(target, self.folder)["set"], song, True)
