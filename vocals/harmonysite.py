"""Gets learning tracks from the website of a chorus that is made with HarmonySite, with the member's own login. The rules are in
contract/README.md under "Tracks from the web".

It uses the interface that HarmonySite offers to programs. That is off until the administrator of a site asks for it. Where it is off,
nothing is read from the site's pages: the person downloads in the browser, and downloads.py finds the files.
A password goes only to the site it belongs to, over https. It is kept by keeper.py, and no message or log ever holds it."""
import http.cookiejar
import json
import os
import re
import secrets
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from difflib import SequenceMatcher
from pathlib import Path

from keeper import Keeper
from library import SOUNDS, Refusal, alike, bare, what_it_is, words

FILES, SONGS = "repfiles", "rep"  # HarmonySite's tables of the files that belong to songs, and of the songs
PAGE, MOST = 500, 20_000  # rows in one answer, and altogether
SUGGESTED = 5  # titles, when none is that of the open song
SMALL = set("a an and at by for from in i is it me my of on or our the to we with you your medley".split())  # words that say little about which song it is
FRESH = 600  # seconds that a list is used again
WAIT = 30  # seconds for an answer
MAX_MEGABYTES = 300
RECORDINGS = (("loud", "Predominant"), ("part predominant", "Predominant"), ("single", "Solo"), ("missing", "Missing"), ("part missing", "Missing"))
KINDS = {kind: ending for ending, kind in reversed(SOUNDS.items())} | {"audio/mp3": ".mp3", "audio/x-m4a": ".m4a", "audio/x-wav": ".wav", "audio/wave": ".wav"}


class Off(Exception): """The site does not answer programs."""


class NotSignedIn(Exception): """The site did not take the login."""


def host_of(address): return (urllib.parse.urlsplit(address).hostname or "").removeprefix("www.")


def clean(address):
    """https://<host> for what a person types or copies from the browser."""
    text = str(address or "").strip()
    try:
        at = urllib.parse.urlsplit(text if "://" in text else f"https://{text}")
        host, port = at.hostname or "", at.port
    except ValueError: host, port = "", None
    if at_fault(host): raise Refusal("Enter the address of your chorus's website, such as www.ourchorus.org.")
    return f"https://{host}{f':{port}' if port and port not in (80, 443) else ''}"


def at_fault(host): return not re.fullmatch(r"(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]", host)


def trusted():
    """The certificates that this computer trusts, and the usual ones, because the Python in the app does not find a Mac's own."""
    context = ssl.create_default_context()
    try:
        import certifi
        context.load_verify_locations(certifi.where())
    except (ImportError, OSError): pass
    context.verify_flags &= ~ssl.VERIFY_X509_STRICT  # virus scanners that look into https make certificates that miss a formality
    return context


class Careful(urllib.request.HTTPRedirectHandler):
    """Follows a site to other places, but only over https, and never takes the login along."""

    def redirect_request(self, request, answer, code, message, headers, to):
        if urllib.parse.urlsplit(to).scheme != "https": raise urllib.error.URLError("not over https")
        new = super().redirect_request(request, answer, code, message, headers, to)
        if new and host_of(to) != host_of(request.full_url):
            for kept in (new.headers, new.unredirected_hdrs): kept.pop("Authorization", None)
        return new


def open_with(context): return urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), Careful())


def text_of(value): return value.strip() if isinstance(value, str) else ""  # an empty field comes as {}


def listed(value): return value if isinstance(value, list) else [value] if isinstance(value, dict) else []  # a single row comes without a list


def token_in(answer):
    if not isinstance(answer, dict): return ""
    return next((v for k, v in answer.items() if k.lower() == "token" and isinstance(v, str) and v), "") or next((t for v in answer.values() if (t := token_in(v))), "")


def ending_of(name): return Path(name.rsplit("^", 1)[-1]).suffix.lower()


def near(one, other):
    """How close two titles are, or 0 when it is not worth asking. Goes further than `alike`, since here it only costs a look: "Caroline" and "Sweet Caroline"."""
    a, b = ({w for w in words(t.replace("'", "").replace("’", "")) if w not in SMALL} for t in (one, other))
    return SequenceMatcher(None, bare(one), bare(other)).ratio() if alike(one, other) or a and b and (a <= b or b <= a) else 0


def title_in(address, name):
    """The title in the name that HarmonySite gives to a file, such as "Home_Song-Tenor_16585933469326.mp3", or "" when there is none."""
    file = address.rsplit("^", 1)[1] if "^" in address else ""
    found = re.fullmatch(rf"(.+)-{re.escape(re.sub(r'\W+', '_', name))}_\d{{10,}}\.\w+", file)
    return found[1].replace("_", " ").strip() if found else ""


def label(name, recording):
    """What the file of a track is called after the song, so that the app knows what it is. "Tenor" and "part missing" give "Tenor Missing"."""
    said = what_it_is(words(name))
    more = next((m for start, m in RECORDINGS if recording.lower().startswith(start)), None)
    return f"{name} {more}" if said and said[1] == "part" and more else name


class Site:
    def __init__(self, folder, keeper=None, opener=None):
        self.file, self.keeper = Path(folder) / "harmonysite.json", keeper or Keeper()
        self.make_opener = opener or (lambda: open_with(trusted()))
        self.lock, self.work = threading.RLock(), Path(folder)
        self.password, self.token, self.rows, self.read_at, self.opener, self.way = None, None, None, 0.0, None, 0
        try: kept = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError): kept = {}
        self.kept = kept if isinstance(kept, dict) and isinstance(kept.get("address"), str) else {}

    def keep(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        draft = self.file.with_suffix(".part")
        draft.write_text(json.dumps(self.kept, indent=1, ensure_ascii=False), encoding="utf-8")
        os.replace(draft, self.file)

    def secret(self):
        """The password, or None when the person has to give it again."""
        if self.password is None and self.kept.get("secret"): self.password = self.keeper.read(self.kept["address"], self.kept.get("username", ""), self.kept["secret"])
        return self.password

    def about(self):
        with self.lock:
            k = self.kept
            return dict(address=k.get("address"), name=k.get("name") or host_of(k.get("address", "")) or None, answers=k.get("answers"), username=k.get("username"), signedIn=bool(k) and self.secret() is not None, canKeep=self.keeper.works)

    # Asking the site

    def ask(self, login=None, **what):
        """The site's answer to a question. Whatever goes wrong becomes a sentence without the address that was asked, since that can hold a login."""
        address = f"{self.kept['address']}/api?" + urllib.parse.urlencode({**what, "output": "json"})
        request = urllib.request.Request(address, headers={"User-Agent": "QuartetTheory", "Accept": "application/json"})
        # http.client writes headers as Latin-1, so this sends UTF-8
        if login: request.add_header("Authorization", ":::".join(login).encode().decode("latin-1"))
        self.opener = self.opener or self.make_opener()
        try:
            with self.opener.open(request, timeout=WAIT) as answer: body = answer.read(50 * 10**6)
        except urllib.error.HTTPError as why:
            why.close()
            if why.code in (401, 403) and login: raise NotSignedIn from None
            if why.code >= 500: raise Refusal(f"{self.kept['address']} has a problem at the moment. Try again later.") from None
            raise Off from None
        except urllib.error.URLError as why:
            if isinstance(why.reason, ssl.SSLError): raise Refusal(f"There is no safe connection to {self.kept['address']}, so the app did not go on.") from None
            raise Refusal(f"{self.kept['address']} can't be reached. Check the address and your internet connection.") from None
        except Exception: raise Refusal(f"{self.kept['address']} did not answer. Try again.") from None
        try: said = json.loads(body)
        except ValueError: raise Off from None
        if not isinstance(said, dict) or not isinstance(said.get("@attributes"), dict): raise Off
        if said["@attributes"].get("status") == "okay": return said
        fault = text_of(said.get("error")).lower()
        if "token" in fault: raise NotSignedIn("token")
        if re.search(r"\bapi\b", fault): raise Off
        raise NotSignedIn(fault and "login")

    def browse(self, **what):
        """Rows for the member. The site takes the login with each question. One whose server drops it gets it once, for a token."""
        login = self.kept.get("username", ""), self.password
        if not self.token:
            try: return self.ask(login, endpoint="browse", **what)
            except NotSignedIn as why:
                if str(why) != "token": raise
            self.enter()
        try: return self.ask(endpoint="browse", token=self.token, **what)
        except NotSignedIn:
            self.token = None
            raise

    # What the person does

    def look(self, address):
        """Goes to a site and finds out whether it answers programs. No login is sent for that."""
        with self.lock:
            address = clean(address)
            before = self.kept
            if before.get("address") != address:
                self.kept = dict(address=address)
                self.opener = None
            try:
                try: self.kept["name"] = text_of((self.ask(endpoint="discover").get("discover") or {}).get("Name"))[:100]
                except (NotSignedIn, Off): self.ask(endpoint="browse", table=FILES, n=1)
                answers = True
            except NotSignedIn as why: answers = str(why) == "token"
            except Off: answers = False
            except Refusal:
                if before.get("address") != address: self.kept, self.opener = before, None
                raise
            if before.get("address") not in (None, address): self.forget(before)
            self.kept["answers"] = answers
            self.keep()
            return self.about()

    def sign_in(self, username, password, stay):
        with self.lock:
            if not self.kept: raise Refusal("Enter the address of your chorus's website first.")
            username = username.strip() if isinstance(username, str) else ""
            if not username or not isinstance(password, str) or not password or re.search(r"[\x00-\x1f\x7f]", username + password): raise Refusal("Enter your user name and password.")
            self.forget(self.kept)
            self.kept["username"], self.password = username, password
            try: self.fetch()
            except Refusal:
                self.password = None
                self.keep()
                raise
            if stay and self.keeper.works and (secret := self.keeper.write(self.kept["address"], username, password)): self.kept["secret"] = secret
            self.keep()
            return self.about()

    def forget(self, kept):
        if secret := kept.pop("secret", None): self.keeper.remove(kept["address"], kept.get("username", ""), secret)
        self.password = self.token = self.rows = self.opener = None

    def sign_out(self):
        with self.lock:
            if self.kept:
                self.forget(self.kept)
                self.kept.pop("username", None)
                self.keep()
            return self.about()

    # The tracks

    def fetch(self):
        """Reads the list of learning tracks from the site."""
        if self.secret() is None: raise Refusal("Sign in to your chorus's site first.")
        try: rows = self.read(FILES, Category="learning")
        except NotSignedIn:
            self.password = self.token = None
            raise Refusal("The site did not accept this user name and password. Check both. If they work on the site itself, ask your administrator whether your login may use HarmonySite's API.") from None
        except Off:
            self.kept["answers"] = False
            self.keep()
            raise Refusal("This site does not let programs read its tracks. You can download them in your browser instead.") from None
        # A site names the song of a file by its number in the table of songs. One that gives the title right away is taken at its word.
        if any(text_of(r.get("Song")) for r in rows) and all(text_of(r.get("Song")).isdigit() for r in rows if text_of(r.get("Song"))):
            try: titles = {str(r.get("id")): text_of(r.get("Song")) for r in self.read(SONGS)}
            except (NotSignedIn, Off): titles = {}  # this login may see the files and not the songs
            for r in rows:
                if number := text_of(r.get("Song")): r["Song"] = titles.get(number) or title_in(text_of(r.get("Filename")), text_of(r.get("Name"))) or f"Song number {number}"
        self.rows, self.read_at = {t["id"]: t for r in rows if (t := self.track(r))}, time.monotonic()

    def read(self, table, **only):
        """All rows of a table that the member may see."""
        rows, start = [], 1
        while start <= MOST:
            records = self.browse(table=table, n=PAGE, startrec=start, **only).get("records") or {}
            got = listed(records.get("record"))
            rows += got
            start += len(got)
            there = str((records.get("@attributes") or {}).get("available", ""))
            if not got or not there.isdigit() or start > int(there): break
        return rows

    def track(self, row):
        """What is known about one row, or None when there is nothing to hear in it."""
        song, name, given = text_of(row.get("Song")), text_of(row.get("Name")) or "Track", str(row.get("id") or "")
        if not song or not given: return None
        name = label(name, text_of(row.get("Recording")))
        said = what_it_is(words(name)) or (None, "other")
        out = dict(id=given, song=song, name=name, voice=said[0], kind=said[1], get=None, link=None)
        for field in ("Filename", "DropboxFile", "Link"):
            address = text_of(row.get(field))
            if urllib.parse.urlsplit(address).scheme != "https": continue
            ending, own = ending_of(address), host_of(address) == host_of(self.kept["address"])
            if own and (ending in SOUNDS or not ending or field != "Filename" and len(ending) > 5) and not (field == "Link" and text_of(row.get("RawLink")).lower() == "yes"): return out | dict(get=address)
            return out | dict(link=address)
        if video := text_of(row.get("Video")):
            if re.fullmatch(r"[\w-]{6,20}", video): video = f"https://www.youtube.com/watch?v={video}"
            if video.startswith("https://"): return out | dict(link=video)
        return None

    def songs(self, title, again=False):
        """All songs of the site that have tracks. `fits` is true for the open one, and null for one that may be it."""
        with self.lock:
            if self.rows is None or again or time.monotonic() - self.read_at > FRESH: self.fetch()
            out = {}
            for t in self.rows.values(): out.setdefault(t["song"], []).append(t)
            same = {song for song in out if title and bare(song) == bare(title)}
            close = sorted((song for song in out if title and song not in same and near(song, title)), key=lambda song: -near(song, title))[:SUGGESTED]
            fits = lambda song: True if song in same else None if song in close else False
            public = lambda t: dict(id=t["id"], name=t["name"], **({"link": t["link"]} if t["link"] else {}))
            return dict(songs=[dict(title=song, fits=fits(song), tracks=[public(t) for t in tracks]) for song, tracks in sorted(out.items(), key=lambda s: bare(s[0]))])

    def enter(self):
        """Signs in to the site itself, which gives a token. The site then knows the member by the cookie of this visit too."""
        self.token = token_in(self.ask(endpoint="authorise", username=self.kept.get("username", ""), password=self.password))
        if not self.token: raise NotSignedIn

    def sound(self, track, way):
        """The open answer with a sound, or None when the site sends a page instead, such as the one that asks for a login.
        HarmonySite does not say how a program shows its login when it downloads, so there are three ways: 0 with the login
        itself, 1 as in a browser that has signed in, and 2 with the token."""
        address = track["get"]
        with self.lock:
            if way and not self.token: self.enter()
            if way == 2: address = address.replace("&id=", f"&{urllib.parse.urlencode(dict(token=self.token))}&id=", 1)
            opener, login = self.opener, (self.kept.get("username", ""), self.password)
        request = urllib.request.Request(urllib.parse.quote(address, safe=":/?&=%^~+,;@!$'()*#[]"), headers={"User-Agent": "QuartetTheory"})
        if way == 0: request.add_header("Authorization", ":::".join(login).encode().decode("latin-1"))
        answer = opener.open(request, timeout=WAIT)
        if not answer.headers.get_content_type().startswith("text/"): return answer
        answer.close()

    def download(self, given):
        """(file, name) of a track. The caller removes the file."""
        with self.lock:
            if self.secret() is None or self.rows is None: self.fetch()
            track = self.rows.get(given)
        if not track or not track["get"]: raise FileNotFoundError(given)
        self.work.mkdir(parents=True, exist_ok=True)
        path, done = self.work / f"download-{secrets.token_hex(4)}", 0
        elsewhere = Refusal(f"The website did not hand over “{track['name']}” as a sound file. Choose “Open the website” and download it there. The app then offers to add it.")
        try:
            for way in dict.fromkeys((self.way, 0, 1, 2)):
                try: answer = self.sound(track, way)
                except (Off, NotSignedIn): continue
                if answer: break
            else: raise elsewhere
            self.way = way
            with answer, open(path, "wb") as f:
                ending = next((e for e in (ending_of(answer.headers.get_filename() or ""), ending_of(track["get"]), KINDS.get(answer.headers.get_content_type(), "")) if e in SOUNDS), None)
                if not ending: raise elsewhere
                while piece := answer.read(1 << 20):
                    done += len(piece)
                    if done > MAX_MEGABYTES * 10**6: raise Refusal(f"“{track['name']}” is larger than {MAX_MEGABYTES} MB.")
                    f.write(piece)
                if not done: raise elsewhere
                if answer.length: raise OSError("it ended early")
        except BaseException as why:
            path.unlink(missing_ok=True)
            if isinstance(why, Refusal) or not isinstance(why, Exception): raise
            raise Refusal(f"“{track['name']}” could not be downloaded. Try again, or download it in your browser.") from None
        return path, re.sub(r"[/\\:]", "-", f"{track['song']} - {track['name']}{ending}")
