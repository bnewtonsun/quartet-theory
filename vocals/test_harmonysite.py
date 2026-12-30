"""Tracks from a chorus's website, with a pretend HarmonySite that answers as the real one does, and from the Downloads folder."""
import io
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from email.message import Message
from pathlib import Path

import pytest

import harmonysite
import library
import service as vocals_service
from downloads import Downloads
from harmonysite import Careful, Site, clean, label, trusted
from keeper import Keeper
from library import Refusal, cloud_folders
from test_service import ask, studio  # noqa: F401

HOME, SECRET, SONG = "https://www.example.org", "s3cret pässword", "ab" * 32
OKAY = {"@attributes": {"status": "okay"}}


def wrong(text): return {"@attributes": {"status": "error"}, "error": text}


class Answer(io.BytesIO):
    length = 0

    def __init__(self, body, kind="application/json", name=None):
        super().__init__(body)
        self.headers = Message()
        self.headers["Content-Type"] = kind
        if name: self.headers["Content-Disposition"] = f'attachment; filename="{name}"'


class Pretend:
    """The site, as an opener for harmonysite.py."""

    def __init__(self, api=True, headers=True, rows=(), way=0, titles=False, songs=True):
        self.api, self.headers, self.rows, self.asked, self.page, self.way, self.visited, self.titles, self.songs = api, headers, list(rows), [], 500, way, False, titles, songs

    def __call__(self): return self

    def open(self, request, timeout):
        at = urllib.parse.urlsplit(request.full_url)
        what, login = dict(urllib.parse.parse_qsl(at.query)), (request.get_header("Authorization") or "").encode("latin-1").decode()
        self.asked.append((at.path, what, login))
        if at.path == "/dbaction.php":
            assert "^" in what["id"], "the address is used as the site gives it"
            if not (login == f"sam:::{SECRET}", self.visited, what.get("token") == "T1")[self.way]: return Answer(b"<!DOCTYPE html>Not Logged In", "text/html")
            row = next(r for r in self.rows if r["id"] == what["id"].split("^")[0])
            return Answer(row["sound"], row.get("type", "audio/mpeg"), row.get("file"))
        if self.api is not True:
            if self.api is None: raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, io.BytesIO())
            return Answer(self.api)
        return Answer(json.dumps(self.answer(what, login)).encode())

    def answer(self, what, login):
        if what["endpoint"] == "discover": return OKAY | dict(discover=dict(Name="The Examples"))
        if what["endpoint"] == "authorise": self.visited = (what["username"], what["password"]) == ("sam", SECRET)
        if what["endpoint"] == "authorise": return OKAY | dict(token="T1") if (what["username"], what["password"]) == ("sam", SECRET) else wrong("Invalid login")
        if not (self.headers and login) and what.get("token") != "T1": return wrong("No token specified")
        if self.headers and login and login != f"sam:::{SECRET}": return wrong("Invalid username or password")
        # As the real site does, it gives the number of a song and the short names of choices, unless told to be friendly.
        names = list(dict.fromkeys(r["Song"] for r in self.rows))
        if what["table"] == "rep":
            if not self.songs: return wrong("You do not have access to this table")
            everything = [dict(id=str(i + 11), Song=f"{n} ", Category="general") for i, n in enumerate(names)]
        else:
            assert (what["table"], what["Category"], what["output"]) == ("repfiles", "learning", "json")
            everything = [{k: v for k, v in r.items() if k not in ("sound", "file", "type")} | ({} if self.titles else dict(Song=str(names.index(r["Song"]) + 11))) for r in self.rows]
        first = int(what["startrec"]) - 1
        rows = everything[first:first + min(int(what["n"]), self.page)]
        return OKAY | dict(records={"@attributes": dict(available=str(len(everything)), count=str(len(rows)))} | ({} if not rows else dict(record=rows if len(rows) > 1 else rows[0])))


def row(given, song, name, recording="", ending=".mp3", **more):
    return dict(id=str(given), Song=song, Name=name, Recording=recording or {}, Link={}, RawLink={}, Video={}, DropboxFile={}, sound=f"sound {given}".encode(),
                Filename=f"{HOME}/dbaction.php?action=DownloadFile&dbase=repfiles&fldname=Filename&api=1&id={given}^{song.replace(' ', '_')}-{name}{ending}") | more


ROWS = [row(1, "Aura Lee", "Tenor", "part missing"), row(2, "Aura Lee", "Bari Left", "stereo - one part on one side, the other parts on the other side"), row(3, "Aura Lea", "Full Mix"),
        row(4, "Home Song", "Notes", ending=".pdf"), row(5, "Home Song", "Dance", Filename={}, Video="abcdefghijk"), row(6, "Home Song", "Lead", Filename={}, Link="https://files.example.net/lead.mp3"),
        row(7, "Home Song", "Bass", Filename={}, Link=f"{HOME}/dbaction.php?action=DownloadFile&dbase=repfiles&fldname=Link&api=1&id=7^bass.mp3"), row(8, "Home Song", "Nothing", Filename={})]


class Safe:
    """Keeps passwords as keeper.py does on a Mac."""
    works = True

    def __init__(self): self.held = {}
    def write(self, address, username, password): self.held[address, username] = password; return "kept"
    def read(self, address, username, secret): return self.held.get((address, username))
    def remove(self, address, username, secret): self.held.pop((address, username), None)


@pytest.fixture
def signed_in(tmp_path):
    there, safe = Pretend(rows=ROWS), Safe()
    site = Site(tmp_path, safe, there)
    assert site.look("example.org/members?x=1") | dict(canKeep=1) == dict(address="https://example.org", name="The Examples", answers=True, username=None, signedIn=False, canKeep=1)
    site.sign_in(" sam ", SECRET, True)
    return site, there, safe


def test_addresses_are_taken_as_people_write_them():
    for given in ("www.example.org", " http://www.example.org/dbpage.php?pg=home", "https://WWW.Example.org:443/"): assert clean(given) == HOME
    for given in ("", None, "example", "localhost", "127.0.0.1", "[::1]", "a b.org", "file:///etc", "https://x.org:port"):
        with pytest.raises(Refusal): clean(given)


@pytest.mark.parametrize("name,recording,wanted", [("Tenor", "part missing", "Tenor Missing"), ("Tenor", "loud", "Tenor Predominant"), ("Bari", "single part only", "Bari Solo"), ("No Lead", "part missing", "No Lead"),
                                                   ("Bass", "stereo - one part on one side", "Bass"), ("Full Mix", "full mix", "Full Mix"), ("Sam's version", "part missing", "Sam's version")])
def test_a_track_gets_a_name_that_says_what_it_is(name, recording, wanted): assert label(name, recording) == wanted


def test_the_tracks_of_the_open_song_are_listed(signed_in):
    site, there, _ = signed_in
    songs = {s["title"]: s for s in site.songs("Aura Lee")["songs"]}
    assert {t: s["fits"] for t, s in songs.items()} == {"Aura Lea": None, "Aura Lee": True, "Home Song": False}
    assert [t["name"] for t in songs["Aura Lee"]["tracks"]] == ["Tenor Missing", "Bari Left"]
    assert [(t["name"], t.get("link")) for t in songs["Home Song"]["tracks"]] == [("Notes", ROWS[3]["Filename"]), ("Dance", "https://www.youtube.com/watch?v=abcdefghijk"), ("Lead", "https://files.example.net/lead.mp3"), ("Bass", None)]
    asked = len(there.asked)
    site.songs("Home Song")
    assert len(there.asked) == asked, "the list is used again"
    site.songs("Home Song", again=True)
    assert len(there.asked) > asked


@pytest.mark.parametrize("how,wanted", [(dict(), ["Aura Lee", "Home Song"]), (dict(titles=True), ["Aura Lee", "Home Song"]), (dict(songs=False), ["Aura Lee", "Song number 12"])])
def test_songs_have_their_titles(tmp_path, how, wanted):
    """The site gives numbers. The titles are in the table of songs, or, for a login that may not see it, in the names of the files."""
    file = f"{HOME}/dbaction.php?action=DownloadFile&dbase=repfiles&fldname=Filename&api=1&id=1^Aura_Lee-Bari_Left_16585933469326.mp3"
    site = Site(tmp_path, Safe(), Pretend(rows=[row(1, "Aura Lee", "Bari Left", "stereo", Filename=file), row(2, "Home Song", "Bass", "missing")], **how))
    site.look(HOME)
    site.sign_in("sam", SECRET, False)
    songs = site.songs("Aura Lee")["songs"]
    assert [s["title"] for s in songs] == wanted and [s["fits"] for s in songs] == [True, False]
    path, name = site.download("1")
    assert name == "Aura Lee - Bari Left.mp3" and [t["name"] for t in songs[1]["tracks"]] == ["Bass Missing"]


def test_close_titles_are_suggested_and_all_are_in_order(tmp_path):
    titles = ["The Sweet River", "Zebra Song", "An Apple", "river", "Sweet River (Smith)", "Old River Medley", "Évening", "Banana"]
    site = Site(tmp_path, Safe(), Pretend(rows=[row(i, t, "Lead") for i, t in enumerate(titles)]))
    site.look(HOME)
    site.sign_in("sam", SECRET, False)
    fits = lambda title: {s["title"]: s["fits"] for s in site.songs(title)["songs"]}
    assert list(fits("")) == ["An Apple", "Banana", "Évening", "Old River Medley", "river", "The Sweet River", "Sweet River (Smith)", "Zebra Song"] and not any(f is not False for f in fits("").values())
    found = fits("Sweet River")
    assert found["The Sweet River"] is True and [t for t, f in found.items() if f is None] == ["river", "Sweet River (Smith)"]
    assert [t for t, f in fits("Bananas").items() if f is None] == ["Banana"] and all(f is False for f in fits("The One of My").values())


def test_long_lists_and_single_rows_are_read_whole(tmp_path):
    for count, page in ((1, 500), (7, 3), (6, 3), (0, 500)):
        there = Pretend(rows=[row(i, f"Song {i}", "Lead") for i in range(count)])
        there.page = page
        site = Site(tmp_path / str(count), Safe(), there)
        site.look(HOME)
        site.sign_in("sam", SECRET, False)
        assert len(site.songs("")["songs"]) == count


def test_a_site_whose_server_drops_the_login_gives_a_token(tmp_path):
    there = Pretend(headers=False, rows=ROWS)
    site = Site(tmp_path, Safe(), there)
    site.look(HOME)
    assert site.sign_in("sam", SECRET, False)["signedIn"] and site.songs("")["songs"]
    with pytest.raises(Refusal, match="did not accept") as why: site.sign_in("sam", "something else", False)
    assert "something else" not in str(why.value) and not site.about()["signedIn"]


@pytest.mark.parametrize("api", [None, b"<html>Page not found</html>", json.dumps(wrong("The API is not enabled")).encode(), b"[]"])
def test_a_site_that_does_not_answer_programs_is_noticed_before_any_login(tmp_path, api):
    there = Pretend(api=api)
    site = Site(tmp_path, Safe(), there)
    assert site.look(HOME)["answers"] is False
    assert not any(login for _, _, login in there.asked)


def test_the_password_is_nowhere_but_in_the_safe(signed_in, tmp_path, capsys):
    site, there, safe = signed_in
    assert safe.held == {("https://example.org", "sam"): SECRET}
    assert not any(SECRET in p.read_text() or "pässword" in p.read_text() for p in tmp_path.rglob("*") if p.is_file()) and SECRET not in json.dumps(site.about(), ensure_ascii=False)
    assert not any(SECRET in json.dumps(what, ensure_ascii=False) for _, what, _ in there.asked), "nor in an address"
    again = Site(tmp_path, safe, there)
    assert again.about()["signedIn"] and again.songs("Aura Lee")["songs"]
    there.open = lambda request, timeout: (_ for _ in ()).throw(ValueError(f"Invalid header value {SECRET}"))
    with pytest.raises(Refusal) as why: again.songs("", again=True)
    assert SECRET not in str(why.value) and why.value.__suppress_context__
    with pytest.raises(Refusal): again.sign_in("sam", "two\nlines", True)
    assert again.sign_out() | dict(canKeep=1) == dict(address="https://example.org", name="The Examples", answers=True, username=None, signedIn=False, canKeep=1)
    assert not safe.held and not Site(tmp_path, safe, there).about()["signedIn"]


def test_another_site_forgets_the_login_and_a_wrong_address_does_not(signed_in):
    site, there, safe = signed_in
    there.open, before = lambda request, timeout: (_ for _ in ()).throw(urllib.error.URLError("no such host")), there.open
    with pytest.raises(Refusal, match="can't be reached"): site.look("www.typo.example.com")
    assert site.about()["address"] == "https://example.org" and safe.held
    there.open = before
    site.look("other.example.net")
    assert not safe.held and not site.about()["signedIn"]


def test_the_login_stays_with_its_site():
    request = urllib.request.Request(f"{HOME}/file", headers={"Authorization": "sam:::x", "User-Agent": "QuartetTheory"})
    go = lambda to: Careful().redirect_request(request, None, 302, "Found", {}, to)
    assert go("https://example.org/a").get_header("Authorization") == "sam:::x"
    assert go("https://files.example.net/a").get_header("Authorization") is None and go("https://files.example.net/a").get_header("User-agent")
    with pytest.raises(urllib.error.URLError): go("http://www.example.org/a")


def test_a_track_goes_to_the_open_song(studio, tmp_path):  # noqa: F811
    there = Pretend(rows=[*ROWS, row(9, "Aura Lee", "Lead", type="text/html"), row(10, "Aura Lee", "Bass", sound=b"")])
    studio.site = Site(tmp_path / "data", Safe(), there)
    where = f"title=Aura%20Lee&song={SONG}"
    post = lambda path, said=None: ask(studio, "POST", f"/library{path}?{where}", json.dumps(said).encode() if said else b"")
    assert ask(studio, "GET", "/library/site")["address"] is None
    assert post("/site", dict(address=HOME))["answers"]
    with pytest.raises(vocals_service.Problem, match="did not accept"): post("/site/sign-in", dict(username="sam", password="no", stay=True))
    assert post("/site/sign-in", dict(username="sam", password=SECRET, stay=True))["signedIn"]
    assert len(ask(studio, "GET", f"/library/site/tracks?{where}")["songs"]) == 3
    for given in ("1", "2", "3", "1"): post(f"/site/tracks/{given}")
    [mine] = ask(studio, "GET", f"/library?{where}")["sets"][:1]
    found = {(t["name"], t["kind"], t.get("voice")) for s in ask(studio, "GET", f"/library?{where}")["sets"] for t in s["tracks"]}
    assert found == {("Aura Lee - Tenor Missing", "missing", "T"), ("Aura Lee - Bari Left", "left", "R"), ("Aura Lea - Full Mix", "mix", None)}
    assert (Path(mine["folder"]) / "Aura Lee - Tenor Missing.mp3").read_bytes() == b"sound 1"
    for given in ("9", "10"):
        with pytest.raises(vocals_service.Problem, match="did not hand over"): post(f"/site/tracks/{given}")
    for given in ("4", "77"):
        with pytest.raises(vocals_service.Problem) as why: post(f"/site/tracks/{given}")
        assert why.value.status == 404
    assert not list((tmp_path / "data").glob("download-*"))
    with pytest.raises(vocals_service.Problem): ask(studio, "POST", "/library/site", b"no json")


@pytest.mark.parametrize("way", [0, 1, 2, None])
def test_the_site_is_shown_the_login_in_the_way_it_takes(tmp_path, way):
    there = Pretend(rows=ROWS, way=way or 0)
    if way is None: there.answer, answer = (lambda what, login: wrong("Invalid login") if what["endpoint"] == "authorise" else answer(what, login)), there.answer
    site = Site(tmp_path, Safe(), there)
    site.look(HOME)
    site.sign_in("sam", SECRET, False)
    if way is None:
        there.way = 2
        with pytest.raises(Refusal, match="did not hand over") as why: site.download("1")
        assert SECRET not in str(why.value)
        return
    for given in ("1", "2"): assert site.download(given)[0].read_bytes() == f"sound {given}".encode()
    asked = [path for path, *_ in there.asked].count("/dbaction.php")
    assert asked == way + 2, "the way that worked is taken again"


def test_new_downloads_are_offered_and_copied(studio, tmp_path):  # noqa: F811
    folder = tmp_path / "Downloads"
    folder.mkdir()
    (folder / "old.mp3").write_bytes(b"old")
    studio.downloads = Downloads(lambda: folder)
    where = f"title=Aura%20Lee&song={SONG}"
    assert ask(studio, "GET", "/library/downloads") == dict(watching=False, files=[])
    assert ask(studio, "POST", "/library/downloads") == dict(watching=True, files=[])
    for name, data in (("Lead.mp3", b"lead"), ("half.mp3", b"ha"), ("half.mp3.part", b"ha"), ("begun.mp3", b""), ("letter.pdf", b"x")): (folder / name).write_bytes(data)
    [new] = ask(studio, "GET", "/library/downloads")["files"]
    assert new["name"] == "Lead.mp3"
    assert ask(studio, "POST", f"/library/downloads/{new['id']}?{where}")["files"] == [] and (folder / "Lead.mp3").exists()
    assert [t["kind"] for s in ask(studio, "GET", f"/library?{where}")["sets"] for t in s["tracks"]] == ["part"]
    with pytest.raises(vocals_service.Problem): ask(studio, "POST", f"/library/downloads/{library.code(str(folder / 'old.mp3'))}?{where}")
    studio.downloads = Downloads(lambda: tmp_path / "nowhere")
    with pytest.raises(vocals_service.Problem, match="Downloads folder"): ask(studio, "POST", "/library/downloads")


def test_cloud_folders_are_found(tmp_path, monkeypatch):
    for name in ("OneDrive", "OneDriveCommercial", "OneDriveConsumer", "APPDATA", "LOCALAPPDATA"): monkeypatch.delenv(name, raising=False)
    for name in ("OneDrive", "OneDrive - Choir", "Elsewhere/Dropbox", "app/Dropbox", "My Drive"): (tmp_path / name).mkdir(parents=True)
    (tmp_path / "app/Dropbox/info.json").write_text(json.dumps(dict(personal=dict(path=str(tmp_path / "Elsewhere/Dropbox")))))
    monkeypatch.setenv("APPDATA", str(tmp_path / "app"))
    monkeypatch.setenv("OneDrive", str(tmp_path / "OneDrive"))
    assert [n for n, _ in cloud_folders(tmp_path)] == ["OneDrive", "OneDrive - Choir", "Dropbox", "Google Drive"]


def test_this_computer_keeps_a_password():
    keeper = Keeper()
    assert keeper.works == (sys.platform in ("win32", "darwin"))
    address = "https://test.example.org"
    if not keeper.works:
        assert keeper.write(address, "sam", SECRET) is None and keeper.read(address, "sam", "x") is None
        return
    for password in (SECRET, "another"):
        kept = keeper.write(address, "sam", password)
        assert kept and password not in kept and Keeper().read(address, "sam", kept) == password
    keeper.remove(address, "sam", kept)
    if sys.platform == "darwin": assert keeper.read(address, "sam", kept) is None
    else: assert keeper.read(address, "sam", "bm90aGluZw==") is None


@pytest.mark.skipif(not os.environ.get("GITHUB_ACTIONS"), reason="needs the internet")
def test_a_safe_connection_can_be_made():
    """With the certificates that come with the app, also where the system's own can't be found."""
    context = trusted()
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    with harmonysite.open_with(context).open("https://pypi.org/simple/certifi/", timeout=30) as answer: assert answer.status == 200
