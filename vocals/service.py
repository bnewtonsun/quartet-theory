"""Hands songs to Synthesizer V and takes the sung tracks back, for the app. The rules are in contract/README.md under "Vocals service".

It works in the folder Barbershop in the user folder. `app/serve.py` puts it at /api/vocals on the app's own address."""
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import zipfile
from fractions import Fraction
from pathlib import Path

from lxml import etree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from add_tracks import FOLDER, NAMES, SOUNDS, Refused, add  # noqa: E402
from build_song import build  # noqa: E402
from find_studio import find_mac_program, find_program, find_studio, installed_voices, own_voices, remembered_projects  # noqa: E402
from learning_tracks import PARTS, file_name as safe, make_tracks, recipes  # noqa: E402
from downloads import Downloads  # noqa: E402
from follow import follow_track, read_notes  # noqa: E402
from harmonysite import Site  # noqa: E402
from library import SOUNDS as PLAYABLE, Library, Refusal  # noqa: E402
from sing_with_plugin import Failed, song_length, ready as plugin_ready, sing_all  # noqa: E402
from write_project import STYLE, write_project  # noqa: E402

CONTRACT, LIBRARY = "0.21", "0.33"
PIPE = "vocals/pitch-pipe.mp3"  # in the project that the app sends for the learning tracks
LOOK_AGAIN = 20  # seconds, since someone may install Synthesizer V while the app is open
SCRIPT = HERE / "synthv/barbershop-sing.lua"
SCRIPT_VERSION = int(re.search(r"^local VERSION = (\d+)", SCRIPT.read_text(encoding="utf-8"), re.M)[1])
REMARKS = {"unknown words": "Not in the dictionary, so perhaps misread on the page. Synthesizer V guesses how to say them",
           "misread words": "Probably misread on the page, so the app sings what the others sing there",
           "words sung as they are spelled": "Not in the dictionary, so the app sings them as they are spelled"}
PATHS = {".mp3": "audio/mpeg", ".json": "application/json"}
MAX_MEGABYTES = 300
SETTLED, SETTLED_AGAIN = 3, 10  # seconds that the files must stay as they are. Longer when only some of them are new
SINGER = re.compile(rf"(?<![a-z])({'|'.join(NAMES.values())})(?![a-z])", re.I)


class Pace:
    """How far a part is that the plugin sings. The plugin does not say, so this goes by the time that a part of an earlier
    song took, for each second of music. Near the end it slows down, so that the bar never has to stop or go back."""
    FIRST = .6  # what four parts at the same time took on one computer, for one that has not sung yet

    def __init__(self, file, length):
        self.file, self.length, self.began, self.done = file, max(length, 1), None, False
        known = (read_json(file) or {}).get("pace")
        self.pace = known if isinstance(known, (int, float)) and known > 0 else self.FIRST

    def start(self): self.began = time.monotonic()

    def finished(self):
        self.done, self.pace = True, max(time.monotonic() - self.began, .1) / self.length
        try: self.file.write_text(json.dumps(dict(pace=round(self.pace, 3))), encoding="utf-8")
        except OSError: pass  # only an estimate

    def share(self):
        if self.done: return 100
        if self.began is None: return 0
        part = (time.monotonic() - self.began) / (self.pace * self.length)
        return int(100 * (part if part < .8 else .98 - .18 * math.exp(-(part - .8) / .18)))


class Problem(Exception):
    """A request that is refused, with a sentence for the person."""

    def __init__(self, status, code, message, **more):
        super().__init__(message)
        self.status, self.code, self.more = status, code, more


def not_singable(problems):
    """What to do about a song that breaks the rules, in words. The problems themselves are for the log."""
    at = next((p for p in problems if p.lengths), None) or next((p for p in problems if p.number), None)
    if not at: return Problem(422, "not-singable", "This song could not be prepared for singing, and the app can't tell which measure is the reason. Settle the places that are marked under Check, then try again.")
    if at.lengths:
        beats = lambda x: f"{float(x):.2f}".rstrip("0").rstrip(".")
        what = " and ".join(f"the {NAMES.get(voice, voice).lower()} has {beats(total)} beats instead of {beats(full)}" for voice, total, full in at.lengths)
        return Problem(422, "not-singable", f"This song can't be sung yet. In measure {at.number}, {what}, counted in quarter notes. The scanner probably misread a length.", measureId=at.measure, cause="lengths")
    part = f" of the {NAMES[at.voice].lower()}" if at.voice in NAMES else ""
    return Problem(422, "not-singable", f"This song can't be sung, because the app could not prepare measure {at.number}{part}. The note lengths there add up, so this is most likely a fault in the app and not in your song. "
                   "Claude can't fix that from here. An update of the app has to.", measureId=at.measure, cause="app")


def show(path):
    """Open a file or folder as a double click would."""
    if os.name == "nt": os.startfile(path)
    else: subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def open_project(path):
    """Open a project in Synthesizer V Studio 2 itself. An older version beside it could own the file type."""
    program = find_program() if os.name == "nt" else None
    if program: subprocess.Popen([str(program), str(path)], cwd=Path(program).parent)  # it stays open, and must not keep the app's folder in use
    elif sys.platform == "darwin" and (app := find_mac_program()): subprocess.Popen(["open", "-a", str(app), str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else: show(path)


def voices_in(project):
    """{track name: the voice it sings with} for the tracks of a Synthesizer V project that have one."""
    out = {}
    for track in project["tracks"]:
        for ref in [track["mainRef"], *track.get("groups", [])]:
            voice = ref.get("database") or {}
            if voice.get("name") and not ref.get("isInstrumental"): out.setdefault(track["name"], voice)
    return out


def digest(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def song_code(data):
    """The code of a song file, worked out as the script does."""
    code = 7
    for byte in data: code = (code * 31 + byte) % 10007
    return code


def replace(source, target):
    """Windows refuses this for a moment while another program reads the file."""
    for wait in (.1, .3, 1, None):
        try: return os.replace(source, target)
        except PermissionError:
            if wait is None: raise
            time.sleep(wait)


def read_json(path):
    try: return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError): return None


class Vocals:
    """One song at a time is with Synthesizer V, because the script reads one song file."""

    def __init__(self, home=None, find=find_studio, opener=show, pause=1.0, project_opener=None, installed_voices=installed_voices, remembered=remembered_projects, own_voices=own_voices):
        self.home = Path(home or Path.home() / "Barbershop")
        self.exports, self.starter = self.home / "Exports", self.home / "Starter.svp"
        self.private = self.home / "App data"  # the song that was sent, and its finished tracks
        self.library = Library(self.private, self.home / "Learning tracks")
        self.site = Site(os.environ.get("BARBERSHOP_DATA") or self.private)  # with the app's own settings, so that both are removed together
        self.downloads = Downloads()
        self.timings = {}
        self.find_studio, self.opener, self.pause = find, opener, pause
        self.installed_voices, self.remembered, self.own_voices, self.voices_seen, self.there = installed_voices, remembered, own_voices, float("-inf"), []
        self.project_opener = project_opener or (open_project if opener is show else opener)
        self.known = (None, 0.0)
        self.lock, self.seen = threading.RLock(), (None, 0.0)
        kept = read_json(self.private / "handoff.json")
        self.handoff = kept if isinstance(kept, dict) and kept.get("contractVersion") in ("0.9", "0.13", "0.14", "0.17", "0.18", "0.19", CONTRACT) and (self.private / "song.json").exists() else None
        if self.handoff:  # the app was closed while it was mixing
            self.handoff["contractVersion"] = CONTRACT
            if self.handoff["state"] == "mixing": self.handoff.update(state="waiting", tried=None)
            self.handoff.pop("singing", None)
        self.making = None  # the learning tracks that were asked for last
        kept = read_json(self.private / "voices.json")
        self.voices = kept if isinstance(kept, dict) else {}
        for field in ("known", "chosen", "read", "others"): self.voices.setdefault(field, {})
        for left in [*self.private.glob("learning-*"), *self.private.glob("singing-*")]: shutil.rmtree(left, ignore_errors=True)
        threading.Thread(target=self.watch, daemon=True).start()

    def keep(self):
        self.private.mkdir(parents=True, exist_ok=True)
        draft = self.private / "handoff.part"
        draft.write_text(json.dumps(self.handoff, indent=1), encoding="utf-8")
        replace(draft, self.private / "handoff.json")

    @property
    def learning(self): return self.library.folder

    # The program and the script

    def studio(self):
        if self.known[0] is None or time.monotonic() - self.known[1] > LOOK_AGAIN: self.known = (self.find_studio(), time.monotonic())
        return self.known[0]

    def scripts(self): return self.studio()["scripts"]

    def installed(self):
        """Every copy of the script that Synthesizer V finds, since a person may have put it in a folder of their own."""
        folder = self.scripts()
        return sorted(folder.rglob(SCRIPT.name)) if folder and os.path.isdir(folder) else []  # is_dir fails when a virus scanner refuses the folder

    def install(self):
        folder = self.scripts()
        if not folder: return
        for target in self.installed() or [folder / SCRIPT.name]:
            if target.exists() and target.read_bytes() == SCRIPT.read_bytes(): continue
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(SCRIPT, target)

    def learned(self, title, song=""):
        """The learning tracks of a song: the ones being made, or all that were made earlier. None when there are none."""
        with self.lock:
            if self.making and title and safe(self.making["title"]) == safe(title) and self.making["state"] != "done":
                return {k: v for k, v in self.making.items() if k != "title"}
        folder = self.library.folder_for(title, song)
        count = len(list(folder.glob("*.mp3"))) if title and folder.is_dir() else 0
        return dict(state="done", folder=str(folder), count=count) if count >= len(recipes()) else None

    # The voices

    def keep_voices(self):
        self.private.mkdir(parents=True, exist_ok=True)
        draft = self.private / "voices.part"
        draft.write_text(json.dumps(self.voices, indent=1, ensure_ascii=False), encoding="utf-8")
        replace(draft, self.private / "voices.json")

    def learn_voices(self, project):
        """Remember every voice in a project, and use it for the singers that have none yet. Returns how many there are."""
        found = voices_in(project)
        self.voices["known"].update({v["name"]: v for v in found.values()})
        for singer, name in NAMES.items():
            if name in found: self.voices["chosen"].setdefault(singer, found[name]["name"])
        return len(found)

    def look_for_voices(self):
        """Learns the voices in the projects in the app's own folder, and in those that the synthesizer remembers, when they are new or have changed."""
        news = False
        with self.lock:
            if time.monotonic() - self.voices_seen > LOOK_AGAIN:
                self.voices_seen = time.monotonic()
                self.there = self.installed_voices()
                news = self.look_in_remembered()
                news = self.look_in_account() or news
            for path in [*([self.starter] if self.starter.exists() else []), *sorted(self.home.glob("Songs/*.svp"))]:
                try: facts = path.stat()
                except OSError: continue
                stamp = [facts.st_size, facts.st_mtime_ns]
                if self.voices["read"].get(str(path)) == stamp: continue
                self.voices["read"][str(path)], news = stamp, True
                try: self.learn_voices(read_json(path))
                except (AttributeError, KeyError, TypeError): pass  # not a project, or one of a kind that this does not know
            if news: self.keep_voices()

    def look_in_remembered(self):
        """The person may have used voices there that are gone, so only versions that are installed count. Returns whether anything is new."""
        news, versions = False, set().union(*self.there)
        for path in self.remembered():
            try:
                facts = path.stat()
                stamp = [facts.st_size, facts.st_mtime_ns, sorted(versions)]
                if self.voices["read"].get(f"remembered {path}") == stamp: continue
                self.voices["read"][f"remembered {path}"], news = stamp, True
                found = voices_in(read_json(path)).values()
            except (OSError, AttributeError, KeyError, TypeError): continue
            for voice in found:
                if str(voice.get("version")) not in versions: continue
                if voice.get("language") != "english": self.voices["others"][voice["name"]] = voice.get("language", "")
                elif int(voice["version"]) > int(self.voices["known"].get(voice["name"], {}).get("version") or 0): self.voices["known"][voice["name"]] = voice
        return news

    def look_in_account(self):
        """Learns the voices that Synthesizer V lists as the person's own. Returns whether anything is new."""
        if not self.there: return False
        news, version = False, max(set().union(*self.there), key=int)  # Synthesizer V takes the version that is there when another one is asked for
        for name, languages in self.own_voices():
            if name in self.voices["known"] or name in self.voices["others"] or not languages: continue
            news = True
            if "english" not in languages: self.voices["others"][name] = languages[0]
            else: self.voices["known"][name] = dict(name=name, language="english", languageOverride="", backendType="SVR3" if int(version) >= 200 else "SVR2AI", version=version)
        return news

    def choose_voices(self, wanted):
        """`wanted` holds the name of a known voice for some singers."""
        with self.lock:
            if not isinstance(wanted, dict) or not all(isinstance(v, str) and v in self.voices["known"] and k in NAMES for k, v in wanted.items()):
                raise Problem(422, "unknown-voice", "This voice is not known yet. Add a Synthesizer V project that uses it.")
            self.voices["chosen"].update(wanted)
            self.keep_voices()

    def add_voices(self, file):
        try: count = self.learn_voices(json.loads(file.read_text(encoding="utf-8")))
        except (ValueError, AttributeError, KeyError, TypeError): raise Problem(415, "unsupported-file", "This is not a Synthesizer V project. Choose a file that ends with .svp.")
        if not count: raise Problem(422, "no-voices", "No track in this project has a voice yet. Choose a voice for a track in Synthesizer V, save the project, and add it again.")
        with self.lock: self.keep_voices()

    def cast(self, h):
        """The chosen voice of each singer. Refuses when one has none."""
        chosen = {v: self.voices["known"].get(self.voices["chosen"].get(v)) for v in h["voices"]}
        without = [NAMES.get(v, v) for v, voice in chosen.items() if not voice]
        if without: raise Problem(422, "no-voices", f"Choose a voice for {' and '.join(without)} first.")
        return chosen

    def write(self, h):
        """The project of the song that was sent, with the chosen voices. Changes made by hand are never lost."""
        chosen = self.cast(h)
        path, made = self.home / "Songs" / f"{safe(h['title'])}.svp", h.get("project") or {}
        key = [h["id"], {v: voice["name"] for v, voice in chosen.items()}]
        if path.exists() and made.get("key") == key and digest(path) != self.voices.get("written", {}).get(path.name): return path  # changed by hand
        self.renew(h)
        if path.exists() and (h.get("project") or {}) == dict(key=key, style=STYLE): return path
        project = write_project(read_json(self.private / "song.json"), chosen, self.exports, safe(h["title"]))
        path.parent.mkdir(parents=True, exist_ok=True)
        draft = path.with_suffix(".part")
        draft.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
        ours = self.voices.setdefault("written", {})
        try:
            if path.exists() and digest(path) != ours.get(path.name):
                n = next(n for n in range(1, 1000) if not path.with_stem(f"{path.stem} (earlier {n})").exists())
                replace(path, path.with_stem(f"{path.stem} (earlier {n})"))
            replace(draft, path)
        except PermissionError:
            draft.unlink(missing_ok=True)
            raise Problem(409, "busy", f"{path.name} could not be written. Close it in Synthesizer V and try again.")
        ours[path.name] = digest(path)
        self.keep_voices()
        h["project"] = dict(key=key, style=STYLE)
        self.keep()
        return path

    def about(self, title="", song=""):
        self.look_for_voices()
        studio, receipt, copies = self.studio(), read_json(self.home / "received.json") or {}, self.installed()
        new = SCRIPT.read_bytes()
        script = "missing" if not copies or any(c.read_bytes() != new for c in copies) else "ready" if receipt.get("script") == SCRIPT_VERSION else "installed"
        learned = self.learned(title, song)
        more = {"version": studio["version"], "problem": studio["problem"], "scriptsFolder": studio["scripts"] and str(studio["scripts"]), "plugin": not studio["problem"] and plugin_ready()}
        return dict(contractVersion=CONTRACT, synthesizer=dict(found=studio["found"], script=script, **{k: v for k, v in more.items() if v}),
                    folders=dict(exports=str(self.exports), learning=str(self.learning), starter=str(self.starter)), hasStarter=self.starter.exists(),
                    voices=dict(known=sorted(self.voices["known"], key=str.casefold), chosen={k: v for k, v in self.voices["chosen"].items() if v in self.voices["known"]},
                                installed=len(self.there), others=sorted(set(self.voices["others"]) - set(self.voices["known"]), key=str.casefold)),
                    **({"learning": learned} if learned else {}), **({"handoff": self.public()} if self.handoff else {}))

    def set_up(self):
        for folder in (self.home, self.exports): folder.mkdir(parents=True, exist_ok=True)
        try: self.learning.mkdir(parents=True, exist_ok=True)
        except OSError: pass  # on a drive that is not there now, and not needed for singing
        try: self.install()
        except OSError as e: raise Problem(500, "internal", f"The script could not be put into the scripts folder of Synthesizer V: {e.strerror or e}.")
        return self.about()

    # Sending a song

    def public(self):
        h, receipt = self.handoff, read_json(self.home / "received.json") or {}
        out = {k: h[k] for k in ("contractVersion", "id", "title", "scoreSha256", "state", "voices", "found", "remarks", "revision", "problem", "singing") if k in h}
        if (now := h.get("singing") or {}).get("state") == "singing": out["singing"] = now | dict(shares={v: p.share() for v, p in self.paces.items()})
        # Synthesizer V may have run an older song file, or the script from before receipts, so tracks also count as an arrival.
        return out | dict(received=receipt.get("code") == h["code"] or bool(h.get("project")) or h["state"] in ("mixing", "done"))

    def prepare(self, work):
        """Builds the song file from the project in the folder `work`. Returns its bytes and the remarks."""
        try: problems, report = build(work / "project.barbershop", work / "song.json")
        except (Exception, SystemExit):
            traceback.print_exc()
            raise Problem(422, "not-singable", "This song could not be prepared for singing. Check the notes that are marked as doubtful, then try again.")
        if problems:
            print("\n".join(problems), file=sys.stderr)
            raise not_singable(problems)
        return (work / "song.json").read_bytes(), [f"{REMARKS.get(what) or what[0].upper() + what[1:]}: {', '.join(items)}." for what, items in report.items()]

    def hand_over(self, data):
        """Puts the song file where the script looks for it."""
        (self.home / "song.part").write_bytes(data)
        replace(self.home / "song.part", self.home / "song.json")

    def renew(self, h):
        """Builds the song file of the song that was sent once more. The one that is kept can come from an older version of the app, with
        other rules for words and sounds, because a song stays sent when the app is closed and updated."""
        if not (self.private / "project.barbershop").exists(): return
        work = self.private / f"new-{secrets.token_hex(4)}"
        work.mkdir(parents=True)
        try:
            shutil.copyfile(self.private / "project.barbershop", work / "project.barbershop")
            data, remarks = self.prepare(work)
            if data == (self.private / "song.json").read_bytes(): return
            replace(work / "song.json", self.private / "song.json")
            h.update(code=song_code(data), remarks=remarks)
            for old in ("doubts", "project"): h.pop(old, None)
            self.keep()
            self.hand_over(data)
        finally: shutil.rmtree(work, ignore_errors=True)

    def send(self, project, title):
        """`project` is a file that this may move away."""
        self.set_up()
        work = self.private / f"new-{secrets.token_hex(4)}"
        work.mkdir(parents=True)
        try:
            os.replace(project, work / "project.barbershop")
            data, remarks = self.prepare(work)
            song = json.loads(data)
            with self.lock:
                for name in ("project.barbershop", "song.json"): replace(work / name, self.private / name)
                for old in self.private.glob("tracks-*"): shutil.rmtree(old, ignore_errors=True)
                self.handoff = dict(contractVersion=CONTRACT, id=secrets.token_urlsafe(16), title=title, scoreSha256=song["scoreSha256"], state="waiting",
                                    voices=[p["voice"] for p in song["parts"]], found=[], revision=0, sent=time.time(), code=song_code(data), tried=None, remarks=remarks)
                self.keep()
                self.hand_over(data)
                return self.public()
        finally: shutil.rmtree(work, ignore_errors=True)

    # Singing with the plugin

    def sing(self, h):
        """Start singing the song that was sent. The recordings go where exports go, so the rest is the same as for those."""
        with self.lock:
            if (h.get("singing") or {}).get("state") == "singing": raise Problem(409, "busy", "This song is being sung already.")
            if self.studio()["problem"] or not plugin_ready(): raise Problem(422, "no-plugin", "The plugin of Synthesizer V Studio 2 was not found on this computer. Install it with the installer of Synthesizer V.")
            voices = self.cast(h)
            self.renew(h)
            project = write_project(read_json(self.private / "song.json"), voices, self.exports, safe(h["title"]))
            mine = h["singing"] = dict(state="singing")
            h.pop("problem", None)
            self.paces = {v: Pace(self.private / "pace-side-by-side.json", song_length(project)) for v in h["voices"]}
        threading.Thread(target=self.sing_now, args=(h, mine, project, self.paces), daemon=True).start()
        return self.public()

    def sing_now(self, h, mine, project, paces):
        ids, work = {NAMES.get(v, v): v for v in h["voices"]}, self.private / f"singing-{secrets.token_hex(4)}"
        stopped = lambda: self.handoff is not h or h.get("singing") is not mine

        def tell(name, done):
            with self.lock: paces[ids[name]].finished() if done else paces[ids[name]].start()
        problem, remarks = None, []
        try:
            made, missing = sing_all(project, safe(h["title"]), work, stopped, tell)
            if stopped(): return
            remarks = [self.unheard(name, notes) for name, notes in missing.items()]
            self.exports.mkdir(parents=True, exist_ok=True)
            for path in made.values():
                os.utime(path)
                replace(path, self.exports / path.name)
        except Failed as why: problem = str(why)
        except Exception:
            traceback.print_exc()
            problem = "The singing stopped with an error."
        finally: shutil.rmtree(work, ignore_errors=True)
        with self.lock:
            if stopped(): return
            if problem: h["singing"] = dict(state="failed", problem=problem)
            else:
                h.pop("singing")
                h["remarks"] = [r for r in h["remarks"] if r not in h.get("doubts", [])] + remarks
                h["doubts"] = remarks

    def unheard(self, name, notes):
        """Which notes of a part are missing in the singing, by measure."""
        song = read_json(self.private / "song.json")
        with zipfile.ZipFile(self.private / "project.barbershop") as z:
            score = next(x for x in ("corrected/score.musicxml", "score.musicxml") if x in z.namelist())
            numbers = {m.get("id"): m.get("number") for m in etree.fromstring(z.read(score)).iter("measure")}
        starts = [(Fraction(m["at"]), numbers.get(m["measureId"])) for m in song["order"]]
        begins = {n["id"]: Fraction(n["at"]) for p in song["parts"] for n in p["notes"]}
        places = {}
        for _, id, word in notes: places.setdefault([number for at, number in starts if at <= begins[id]][-1], []).append(word if word not in "+-" else "")
        said = [f"{number}" + (f" ({', '.join(filter(None, words))})" if any(words) else "") for number, words in list(places.items())[:8]]
        return (f"{name}: {len(notes)} note{'s' if len(notes) > 1 else ''} could not be heard, in measure{'s' if len(said) > 1 else ''} {', '.join(said)}"
                + (" and later" if len(places) > 8 else "") + ". Listen there, or let the plugin sing the song again.")

    # Taking the tracks back

    def recordings(self, h):
        """The newest file of each singer that was written after the song was sent."""
        out = {}
        try: files = [(f, f.stat()) for f in self.exports.iterdir() if f.suffix.lower() in SOUNDS]
        except OSError: return out
        singers = {NAMES.get(v, v).lower(): v for v in h["voices"]}
        # The mix of all tracks can be there too. Its name is the start of the others, or ends with "Master".
        stems = [f.stem for f, _ in files]
        files = [(f, x) for f, x in files if not re.search(r"(?<![a-z])(master|mixdown)$", f.stem, re.I)
                 and not any(re.match(rf"{re.escape(f.stem)}[ _-]", s) and SINGER.search(s[len(f.stem):]) for s in stems)]
        for f, facts in sorted(files, key=lambda x: x[1].st_mtime_ns):
            named = SINGER.findall(f.stem)  # the program puts the name of the track last, and a title can hold one too
            if named and named[-1].lower() in singers and facts.st_mtime >= h["sent"] - 1 and facts.st_size > 1000:
                out[singers[named[-1].lower()]] = (f, [f.name, facts.st_size, facts.st_mtime_ns])
        return out

    def look(self, now=time.monotonic):
        """One look at the folder. Returns the files to mix once they are complete and nobody writes to them any more."""
        with self.lock:
            h = self.handoff
            if not h: return None
            files = self.recordings(h)
            found = [v for v in h["voices"] if v in files]
            if found != h["found"]:
                h["found"] = found
                self.keep()
            key = [files[v][1] for v in found]
            if self.seen[0] != (h["id"], key): self.seen = ((h["id"], key), now())
            if len(found) < len(h["voices"]) or key == h["tried"]: return None
            some_old = any(k in (h["tried"] or []) for k in key)
            if now() - self.seen[1] < (SETTLED_AGAIN if some_old else SETTLED): return None
            return h, key, {v: files[v][0] for v in found}

    def watch(self):
        while True:
            try:
                ready = self.look()
                if ready: self.take(*ready)
            except Exception: traceback.print_exc()
            time.sleep(self.pause)

    def update(self, h, **facts):
        """False when a newer song has taken this one's place."""
        with self.lock:
            if self.handoff is not h: return False
            h.update(facts)
            self.keep()
            return True

    def take(self, h, key, files):
        with self.lock:
            if self.handoff is not h: return
            before = h["state"]
            h.pop("problem", None)
            self.update(h, state="mixing", tried=key)
        work = self.private / f"work-{secrets.token_hex(4)}"
        stems = work / "stems"
        stems.mkdir(parents=True)
        try:
            try:
                for voice, f in files.items(): shutil.copyfile(f, stems / f"{NAMES.get(voice, voice)}{f.suffix.lower()}")
            except PermissionError:  # still being written
                self.update(h, state=before, tried=None)
                return
            add(self.private / "project.barbershop", stems, self.private / "song.json", work / "sung.barbershop")
            revision = h["revision"] + 1
            with zipfile.ZipFile(work / "sung.barbershop") as z:
                for name in z.namelist():
                    if name.startswith(FOLDER): z.extract(name, work / "out")
            target = self.private / f"tracks-{h['id']}-{revision}"
            with self.lock:
                if self.handoff is not h: return
                replace(work / "out" / FOLDER, target)
            self.update(h, state="done", revision=revision)
        except Refused as why: self.fail(h, str(why))
        except Exception:
            traceback.print_exc()
            self.fail(h, "The tracks could not be mixed. Export them again as WAV files.")
        finally: shutil.rmtree(work, ignore_errors=True)

    def fail(self, h, why): self.update(h, state="failed", problem=dict(code="wrong-tracks", message=why))

    # The learning tracks

    def learn(self, project, title, artist, collection, key=""):
        """Start making the learning tracks from the singing in a saved project."""
        song = hashlib.sha256(self.score(project)).hexdigest()
        folder, work = self.library.folder_for(title, song), self.private / f"learning-{secrets.token_hex(4)}"
        with self.lock:
            if self.making and self.making["state"] == "making": raise Problem(409, "busy", f"The learning tracks of \"{self.making['title']}\" are still being made. Try again when they are ready.")
            mine = self.making = dict(title=title, state="making", folder=str(folder), count=0)
        try:
            with zipfile.ZipFile(project) as z:
                for name in z.namelist():
                    if name == PIPE or name.startswith(FOLDER) and not name.endswith("/"): z.extract(name, work)
            sung = work / FOLDER
            parts = (read_json(sung / "tracks.json") or {}).get("parts", {})
            singers = {NAMES.get(v, v): v for v in parts}
            missing = [p for p in PARTS if p not in singers]
            if len(missing) == len(PARTS): raise Problem(422, "no-singing", "This song has no singing yet. Send it to Synthesizer V and export the four voices first.")
            if missing: raise Problem(422, "no-singing", f"There is no singing for {' and '.join(missing)} yet. Export that voice from Synthesizer V first.")
            files = {p: sung / Path(parts[v]["file"]).name for p, v in singers.items() if p in PARTS}
            starts = {p: parts[v]["songStart"] for p, v in singers.items() if p in PARTS}
            levels = {NAMES[p["voice"]]: p["level"] for p in (read_json(sung / "song.json") or {}).get("parts", []) if "level" in p and p["voice"] in NAMES}
            originals = self.originals(sung)
        except (OSError, zipfile.BadZipFile, AttributeError, KeyError, TypeError): given = Problem(422, "no-singing", "The singing in this song could not be read. Export the four voices from Synthesizer V again.")
        except Problem as problem: given = problem
        else: given = None
        if given:
            shutil.rmtree(work, ignore_errors=True)
            with self.lock: self.making = None
            raise given
        threading.Thread(target=self.make, args=(mine, work, originals or files, starts, not originals, artist, collection, work / PIPE if (work / PIPE).is_file() else None, song, key, levels if len(levels) == len(PARTS) else None), daemon=True).start()
        return self.learned(title, song)

    @staticmethod
    def score(project):
        """The score as the reader wrote it. Corrections do not change it, so it tells songs apart."""
        try:
            with zipfile.ZipFile(project) as z: return z.read("score.musicxml")
        except (OSError, zipfile.BadZipFile, KeyError): raise Problem(422, "no-singing", "The singing in this song could not be read. Export the four voices from Synthesizer V again.")

    def originals(self, sung):
        """The exports that this singing was made from, which sound a little better. None when they have changed or are gone."""
        with self.lock: h = self.handoff
        if not h or not h["revision"]: return None
        ours, files = self.private / f"tracks-{h['id']}-{h['revision']}", self.recordings(h)
        try:
            if {f.name: f.read_bytes() for f in ours.iterdir()} != {f.name: f.read_bytes() for f in sung.iterdir()}: return None
        except OSError: return None
        if [files[v][1] for v in h["voices"] if v in files] != h["tried"]: return None
        return {NAMES.get(v, v): f for v, (f, _) in files.items()}

    def make(self, mine, work, files, starts, mixed, artist, collection, pipe, song, key, levels):
        """All the tracks go into their folder together, so that it never holds only some of them. The ones before are kept."""
        def tell(count):
            with self.lock: mine["count"] = count
        folder, now = Path(mine["folder"]), dict(state="done")
        try:
            made = make_tracks(mine["title"], files, work / "made", artist, collection, starts=starts, mixed=mixed, pipe=pipe, tell=tell, song=song, levels=levels)
            self.library.bring(made, folder, song, key)
        except PermissionError: now = dict(state="failed", problem=f"The new learning tracks could not be put into {folder}. One of the tracks there may be open in a player. Close it and try again. The tracks you had are still there.")
        except Exception as why:
            traceback.print_exc()
            now = dict(state="failed", problem=f"The learning tracks could not be made. {why}"[:400])
        finally: shutil.rmtree(work, ignore_errors=True)
        with self.lock: mine.update(now)

    # Opening things on the computer

    def open(self, what, title="", song="", tracks=""):
        with self.lock: h = self.handoff
        opener = self.opener
        if what == "song":
            if not h: raise Problem(404, "not-found", "Send a song first.")
            with self.lock: path = self.write(h)
            opener = self.project_opener
        elif what == "starter":
            opener = self.project_opener
            if not self.starter.exists(): raise Problem(404, "not-found", f"There is no project at {self.starter} yet.")
            # A song keeps its own copy, so changes made by hand for it are there next time.
            path = self.home / "Songs" / f"{safe(h['title']) if h else 'Song'}.svp"
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.exists(): shutil.copyfile(self.starter, path)
        elif what == "exports": path = self.exports
        elif what == "learning": path = Path(learned["folder"]) if (learned := self.learned(title, song)) else self.learning
        elif what == "tracks":
            try: path = self.library.place(tracks)
            except FileNotFoundError: raise Problem(404, "not-found", "These tracks are not there any more.")
        elif what == "scripts": path = SCRIPT.parent
        else: raise Problem(404, "not-found", "There is nothing here.")
        try: opener(path)
        except OSError: raise Problem(500, "internal", f"Your computer could not open {path}. Open it by hand.")

    # Answering the app

    def find(self, given):
        with self.lock:
            if not self.handoff or self.handoff["id"] != given: raise Problem(404, "not-found", "Another song has been sent to Synthesizer V since then. Send this one again.")
            return self.handoff

    def answer(self, method, url, size, stream):
        """(status, body, content type or None) for a request under /api/vocals. Raises Problem. `stream` holds `size` bytes."""
        at = urllib.parse.urlsplit(url)
        steps = [urllib.parse.unquote(s) for s in at.path.split("/")[3:]]
        ask = {k: v[0] for k, v in urllib.parse.parse_qs(at.query).items()}
        if steps[:1] == ["library"]:
            try: return self.about_library(method, steps[1:], ask, size, stream)
            except Refusal as why: raise Problem(422, "not-possible", str(why))
            except FileNotFoundError: raise Problem(404, "not-found", "This track is not there any more.")
        match method, steps:
            case "GET", []:
                with self.lock: return 200, self.about(ask.get("title", ""), ask.get("song", "")), None
            case "POST", ["set-up"]: return 200, self.set_up(), None
            case "POST", ["open", what]:
                self.open(what, ask.get("title", ""), ask.get("song", ""), ask.get("set", ""))
                return 204, None, None
            case "POST", ["voices"]:
                upload = self.receive(stream, size)
                try: self.choose_voices(read_json(upload))
                finally: upload.unlink(missing_ok=True)
                return 200, self.about(), None
            case "POST", ["voices", "project"]:
                upload = self.receive(stream, size)
                try: self.add_voices(upload)
                finally: upload.unlink(missing_ok=True)
                return 200, self.about(), None
            case "POST", ["handoffs"]:
                upload = self.receive(stream, size)
                try: return 201, self.send(upload, ask.get("title") or "Song"), None
                finally: upload.unlink(missing_ok=True)
            case "POST", ["learning"]:
                upload = self.receive(stream, size)
                try: return 202, self.learn(upload, ask.get("title") or "Song", ask.get("artist", ""), ask.get("collection", ""), ask.get("key", "")), None
                finally: upload.unlink(missing_ok=True)
            case "GET", ["handoffs", given]:
                self.find(given)
                with self.lock: return 200, self.public(), None
            case "POST", ["handoffs", given, "sing"]: return 202, self.sing(self.find(given)), None
            case "POST", ["handoffs", given, "stop"]:
                with self.lock:
                    self.find(given).pop("singing", None)
                    return 200, self.public(), None
            case "GET", ["handoffs", given, "tracks"]:
                folder = self.tracks(given)
                return 200, sorted(f.name for f in folder.iterdir()), None
            case "GET", ["handoffs", given, "tracks", name]:
                folder = self.tracks(given)
                if name not in {f.name for f in folder.iterdir()}: raise Problem(404, "not-found", "There is no such track.")
                return 200, (folder / name).read_bytes(), PATHS.get(Path(name).suffix, "application/octet-stream")
            case "POST", ["handoffs", given, "recordings"]:
                h, name = self.find(given), Path(ask.get("fileName", "").replace("\\", "/")).name
                named = SINGER.findall(Path(name).stem)
                if Path(name).suffix.lower() not in SOUNDS or not named:
                    raise Problem(415, "unsupported-file", f"{name or 'This file'} is not a WAV, FLAC or MP3 file with {', '.join(NAMES.get(v, v) for v in h['voices'])} in its name.")
                upload = self.receive(stream, size)
                try:
                    self.exports.mkdir(parents=True, exist_ok=True)
                    replace(upload, self.exports / f"{safe(Path(name).stem)}{Path(name).suffix.lower()}")
                finally: upload.unlink(missing_ok=True)
                return 204, None, None
        raise Problem(404, "not-found", "There is nothing here.")

    def about_library(self, method, steps, ask, size, stream):
        """The same for a request under /api/vocals/library."""
        title, song = ask.get("title", ""), ask.get("song", "")
        now = lambda: (200, dict(contractVersion=LIBRARY, **self.library.about(title, song)), None)
        match method, steps:
            case "GET", []: return now()
            case "GET", ["folders"]: return 200, self.library.browse(ask.get("path", "")), None
            case "GET", ["files", given]:
                path = self.library.path(given)
                try: return 200, path.read_bytes(), PLAYABLE[path.suffix.lower()]
                except FileNotFoundError: raise
                except OSError: raise Refusal(f"{path.name} can't be read. If it is in a cloud folder, check your internet connection and whether the cloud program is running.")
            case "POST", ["files", given, "timing"]:
                path = self.library.path(given)
                upload = self.receive(stream, size)
                try: body = upload.read_bytes()
                finally: upload.unlink(missing_ok=True)
                return 200, self.timing(path, body), None
            case "POST", ["folders"]:
                upload = self.receive(stream, size)
                try: self.library.settle(read_json(upload))
                finally: upload.unlink(missing_ok=True)
                return now()
            case "POST", ["sets", given, "yes" | "no" as said]:
                self.library.answer(given, song, said == "yes")
                return now()
            case "POST", ["sets", given, "choose"]:
                self.library.choose(song, ask.get("key", ""), self.library.place(given))
                return now()
            case "POST", ["tracks"]:
                upload = self.receive(stream, size)
                try: self.library.add(upload, ask.get("fileName", ""), title or "Song", song)
                finally: upload.unlink(missing_ok=True)
                return 204, None, None
            case "GET", ["site"]: return 200, self.site.about(), None
            case "POST", ["site"]: return 200, self.site.look(self.said(stream, size).get("address")), None
            case "POST", ["site", "sign-in"]:
                said = self.said(stream, size)
                return 200, self.site.sign_in(said.get("username"), said.get("password"), said.get("stay") is True), None
            case "POST", ["site", "sign-out"]: return 200, self.site.sign_out(), None
            case "GET", ["site", "tracks"]: return 200, self.site.songs(title, ask.get("again") == "yes"), None
            case "POST", ["site", "tracks", given]:
                if not song: raise Refusal("Open the song first.")
                path, name = self.site.download(given)
                try: self.library.add(path, name, title or "Song", song)
                finally: path.unlink(missing_ok=True)
                return 204, None, None
            case "GET", ["downloads"]: return 200, self.downloads.new(), None
            case "POST", ["downloads"]: return 200, self.downloads.watch(), None
            case "POST", ["downloads", given]:
                if not song: raise Refusal("Open the song first.")
                path = self.downloads.path(given)
                self.library.add(path, path.name, title or "Song", song)
                self.downloads.taken(path)
                return 200, self.downloads.new(), None
        raise Problem(404, "not-found", "There is nothing here.")

    @staticmethod
    def said(stream, size):
        """A short JSON body. It never touches the disk, because it can hold a password."""
        if not size or size > 1 << 16: raise Problem(415, "unsupported-file", "This is not a request that the app knows.")
        body = b""
        while len(body) < size and (piece := stream.read(size - len(body))): body += piece
        try: said = json.loads(body)
        except ValueError: said = None
        if not isinstance(said, dict): raise Problem(415, "unsupported-file", "This is not a request that the app knows.")
        return said

    def timing(self, path, body):
        """Where the notes of a song are in a learning track. The answers are kept until the app is closed."""
        key = path, path.stat().st_mtime_ns, hashlib.sha256(body).digest()
        if key not in self.timings:
            try: notes = read_notes(body)
            except ValueError as why: raise Problem(422, "not-possible", str(why))
            track = self.library.track(path, path.parent)
            try: pairs = follow_track(path, notes, track["singer"], track["kind"])
            except RuntimeError: pairs = None  # a damaged file, which the player will say
            self.timings[key] = dict(follows=pairs is not None, points=[[round(x, 3) for x in p] for p in pairs or []])
        return self.timings[key]

    def tracks(self, given):
        h = self.find(given)
        folder = self.private / f"tracks-{given}-{h['revision']}"
        if not h["revision"] or not folder.is_dir(): raise Problem(404, "not-found", "The tracks are not ready.")
        return folder

    def receive(self, stream, size):
        if size is None or not size: raise Problem(415, "unsupported-file", "The file is empty.")
        if size > MAX_MEGABYTES * 10**6: raise Problem(413, "too-large", f"This file is larger than {MAX_MEGABYTES} MB.")
        self.private.mkdir(parents=True, exist_ok=True)
        path, left = self.private / f"upload-{secrets.token_hex(4)}", size
        with open(path, "wb") as f:
            while left > 0 and (piece := stream.read(min(left, 1 << 20))):
                f.write(piece)
                left -= len(piece)
        if left:
            path.unlink()
            raise ConnectionError("the browser went away")
        return path
