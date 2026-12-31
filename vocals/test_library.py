"""Finding learning tracks: by the mark in their tags, by all kinds of names, and by what a person answered."""
import json
import os
import urllib.parse
from datetime import datetime
from pathlib import Path

import pytest

import library
import service as vocals_service
from library import Library, Refusal, alike, parse
from learning_tracks import MARK, ffmpeg
from add_tracks import validate
from test_service import ask, studio  # noqa: F401

AURA, OTHER = "a" * 64, "b" * 64


@pytest.mark.parametrize("name, title, singer, kind", [
    ("Aura Lee - Bari-Left", "Aura Lee", "R", "left"), ("Aura Lee - No-Bass", "Aura Lee", "B", "missing"), ("Aura Lee - Full-Mix", "Aura Lee", None, "mix"),
    ("01 Aura Lee - Tenor missing", "Aura Lee", "T", "missing"), ("76 Trombones - Tenor", "76 Trombones", "T", "part"), ("Aura Lee Tenor Predominant", "Aura Lee", "T", "predominant"),
    ("Aura_Lee_Bass", "Aura Lee", "B", "part"), ("Tenor - Aura Lee", "Aura Lee", "T", "part"), ("Aura Lee - Bari - Left", "Aura Lee", "R", "left"), ("AuraLee-BariLeft", "AuraLee", "R", "left"),
    ("Take the Lead - Full-Mix", "Take the Lead", None, "mix"), ("Hello, Mary Lou (Tenor)", "Hello, Mary Lou", "T", "part"), ("Bari Solo", "", "R", "solo"),
    ("Lead_Me_On", "Lead Me On", None, "other"), ("Coney Island - Tenor left, others right", "Coney Island", "T", "left"), ("Lida Rose - All but Tenor", "Lida Rose", "T", "missing")])
def test_names_say_the_title_and_the_kind(name, title, singer, kind): assert parse(name) == (title, singer, kind)


def test_titles_that_are_worth_asking_about():
    assert alike("Aura Lee", "Aura Lea") and alike("Keep the Whole World Singing", "TEST - Keep the Whole World Singing") and alike("Adeline", "Adeline (Smith)")
    assert not alike("Angels", "Angels We Have Heard on High") and not alike("My Wild Irish Rose", "My Honey Rose") and not alike("?", "!")


def track(path, song="", title="", kind="mp3"):
    path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg("-f", "lavfi", "-i", "sine=duration=0.1", *(("-metadata", f"{MARK}={song}") if song else ()), *(("-metadata", f"title={title}") if title else ()), "-f", kind, path)
    return path


@pytest.fixture
def lib(tmp_path): return Library(tmp_path / "private", tmp_path / "Learning tracks")


def names(sets): return sorted(t["name"] for s in sets for t in s["tracks"])


def test_marked_tracks_are_found_under_any_name_and_in_any_folder(lib):
    track(lib.folder / "Renamed/x1.mp3", AURA)
    track(lib.folder / "Aura Lee/Aura Lee - Bari-Solo.mp3", OTHER)
    found = lib.about("Aura Lee", AURA)
    assert names(found["sets"]) == ["x1"] and [s["title"] for s in found["maybe"]] == ["Aura Lee"], "another song with this title is asked about"
    assert lib.about("Something else", AURA)["sets"] == found["sets"], "a new title does not matter"
    assert lib.folder_for("Aura Lee", AURA).name == "Aura Lee (2)" and lib.folder_for("Aura Lee", OTHER).name == "Aura Lee"


@pytest.mark.parametrize("version", (3, 4))
def test_tags_are_read_as_other_programs_write_them(tmp_path, version):
    plain = track(tmp_path / "a.mp3")
    ffmpeg("-i", plain, "-c", "copy", "-id3v2_version", version, "-metadata", "title=Aura Léé - Tenor", "-metadata", f"{MARK}={AURA}", tmp_path / "b.mp3")
    assert library.read_tags(tmp_path / "b.mp3") == dict(title="Aura Léé - Tenor", song=AURA)
    (tmp_path / "c.mp3").write_bytes((tmp_path / "b.mp3").read_bytes()[:40])
    library.read_tags(tmp_path / "c.mp3")  # a damaged file is no error


def test_other_tracks_are_found_by_title(lib):
    root = lib.folder
    track(root / "AURA LEE!/Tenor/tenor only.mp3")
    track(root / "all in one/The Aura-Lee (Bari).wav", kind="wav")
    track(root / "all in one/17.mp3", title="Aura Lee - Full Mix")
    track(root / "Aura Lea - Lead.mp3")
    track(root / "Lida Rose - Lead.mp3")
    (root / "Aura Lee - Bass.txt").write_text("no sound")
    found = lib.about("Aura Lee", AURA)
    assert names(found["sets"]) == ["17", "The Aura-Lee (Bari)", "tenor only"]
    kinds = {t["name"]: (t["kind"], t.get("voice")) for s in found["sets"] for t in s["tracks"]}
    assert kinds == {"17": ("mix", None), "The Aura-Lee (Bari)": ("part", "R"), "tenor only": ("solo", "T")}
    assert [s["title"] for s in found["maybe"]] == ["Aura Lea"] and [s["title"] for s in found["others"]] == ["Lida Rose"]
    assert validate.schema_problems("library", dict(contractVersion=vocals_service.LIBRARY, **found)) == []


def test_what_a_person_says_is_kept(lib):
    track(lib.folder / "Aura Lea - Lead.mp3")
    track(lib.folder / "Aura Lee - Bass.mp3")
    found = lib.about("Aura Lee", AURA)
    lib.answer(found["maybe"][0]["id"], AURA, True)
    lib.answer(found["sets"][0]["id"], AURA, False)
    again = Library(lib.file.parent, lib.usual).about("Aura Lee", AURA)
    assert names(again["sets"]) == ["Aura Lea - Lead"] and [s["title"] for s in again["others"]] == ["Aura Lee"] and not again["maybe"]
    assert names(lib.about("Aura Lee", OTHER)["sets"]) == ["Aura Lee - Bass"], "it counts for one song only"


def test_a_new_folder_leaves_everything_where_it_is(lib, tmp_path):
    old = track(lib.folder / "Aura Lee/Aura Lee - Bass.mp3")
    new = tmp_path / "Music/My tracks"
    lib.settle(dict(folder=str(new)))
    assert old.exists() and new.is_dir() and lib.folder == new and lib.also == [old.parent.parent]
    assert names(lib.about("Aura Lee", AURA)["sets"]) == ["Aura Lee - Bass"] and lib.folder_for("Aura Lee", AURA) == new / "Aura Lee"
    lib.settle(dict(also=[]))
    assert old.exists() and not lib.about("Aura Lee", AURA)["sets"]
    lib.settle(dict(folder=str(old.parent.parent)))
    assert lib.also == [], "an empty folder is not kept in the list"
    lib.settle(dict(also=[str(new)]))
    new.rmdir()
    lib.settle(dict(also=[str(new)]))  # a drive that is not connected stays in the list
    assert lib.about()["also"] == [dict(path=str(new), found=False)]
    (tmp_path / "file").write_text("")
    for wrong in ("tracks", "/", str(Path.home()), str(tmp_path / "file")):
        with pytest.raises(Refusal): lib.settle(dict(folder=wrong))
    with pytest.raises(Refusal): lib.settle(dict(also=[str(tmp_path / "nowhere")]))
    assert lib.folder == old.parent.parent


def test_folders_can_be_looked_through(tmp_path, monkeypatch):
    for home in ("HOME", "USERPROFILE"): monkeypatch.setenv(home, str(tmp_path))
    for name in ("Music/b", "Music/A", "Music/.hidden"): (tmp_path / name).mkdir(parents=True)
    home = Library.browse()
    # a Mac adds its disks after these
    assert home["path"] == str(tmp_path) and [p["name"] for p in home["places"]][:2] == [tmp_path.name, "Music"]
    inside = Library.browse(home["folders"][0]["path"])
    assert [f["name"] for f in inside["folders"]] == ["A", "b"] and inside["parent"] == str(tmp_path) and "parent" not in Library.browse(tmp_path.anchor)
    with pytest.raises(Refusal): Library.browse(str(tmp_path / "nowhere"))


def test_the_service_adds_plays_and_opens_tracks(studio, tmp_path):  # noqa: F811
    where = f"title=Aura%20Lee&song={AURA}"
    sound = track(tmp_path / "mine.mp3", OTHER).read_bytes()
    def add(name, data=sound): ask(studio, "POST", f"/library/tracks?{where}&fileName={urllib.parse.quote(name)}", data)
    for name in ("al bass.mp3", "../al bass.mp3", "al tenor.mp3"): add(name)
    add("al bass.mp3", track(tmp_path / "newer.mp3").read_bytes())
    [mine] = ask(studio, "GET", f"/library?{where}")["sets"]
    assert Path(mine["folder"]) == studio.learning / "Aura Lee" and names([mine]) == ["al bass", "al bass (2)", "al tenor"]
    status, body, kind = studio.answer("GET", f"/api/vocals/library/files/{next(t['id'] for t in mine['tracks'] if t['name'] == 'al tenor')}", 0, None)
    assert (status, body, kind) == (200, sound, "audio/mpeg")
    ask(studio, "POST", f"/open/tracks?set={urllib.parse.quote(mine['id'])}")
    assert studio.opened == [studio.learning / "Aura Lee"]
    gone = ask(studio, "POST", f"/library/sets/{urllib.parse.quote(mine['id'])}/no?{where}", b"")
    assert not gone["sets"] and validate.schema_problems("library", gone) == []
    with pytest.raises(vocals_service.Problem, match="not a sound file"): add("notes.pdf")
    for path in ("/library/files/nothing", "/library/nothing"):
        with pytest.raises(vocals_service.Problem) as why: ask(studio, "GET", path)
        assert why.value.status == 404
    moved = ask(studio, "POST", f"/library/folders?{where}", json.dumps(dict(folder=str(tmp_path / "New"))).encode())
    assert moved["folder"] == str(tmp_path / "New") == ask(studio, "GET", "")["folders"]["learning"] and not moved["usual"]


def test_nothing_is_read_from_a_file_that_is_only_online(lib, monkeypatch):
    path = track(lib.folder / "Aura Lee - Bass.mp3", OTHER)
    facts = os.stat(path)
    class Online:
        st_size, st_mtime_ns, st_file_attributes = facts.st_size, facts.st_mtime_ns, library.ONLINE_ONLY
    monkeypatch.setattr(Path, "stat", lambda self, **_: Online)
    assert lib.tags_of(path) == {}


def test_new_tracks_keep_the_ones_before(lib, tmp_path):
    folder, new = lib.folder / "Aura Lee (B major)", [track(tmp_path / f"new/Aura Lee - {n}.mp3", AURA, "new") for n in ("Full-Mix", "Bari-Solo")]
    for day, name in ((27, "old"), (28, "newer")):
        for n in ("Full-Mix", "Bari-Solo"):
            path = track(folder / f"Aura Lee - {n}.mp3", AURA, name)
            at = datetime(2026, 12, day, 21, 5).timestamp()
            os.utime(path, (at, at))
        track(folder / "Bob sings bari.mp3", AURA)
        lib.bring(new, folder, AURA)
    aside = folder / "Earlier"
    assert sorted(p.name for p in aside.iterdir()) == ["Made 2026-12-27, 9.05 PM", "Made 2026-12-28, 9.05 PM"] and sorted(p.name for p in folder.iterdir()) == ["Aura Lee - Bari-Solo.mp3", "Aura Lee - Full-Mix.mp3", "Bob sings bari.mp3", "Earlier"]
    assert library.read_tags(aside / "Made 2026-12-27, 9.05 PM/Aura Lee - Full-Mix.mp3")["title"] == "old" and library.read_tags(folder / "Aura Lee - Full-Mix.mp3")["title"] == "new"
    found = lib.about("Aura Lee", AURA)
    assert [(Path(s["folder"]).name, s["count"], s.get("earlier")) for s in found["sets"]] == [("Aura Lee (B major)", 3, None), ("Made 2026-12-28, 9.05 PM", 2, True), ("Made 2026-12-27, 9.05 PM", 2, True)], "the new ones come first"
    assert validate.schema_problems("library", dict(contractVersion=vocals_service.LIBRARY, **found)) == []
    other = lib.about("Aura Lea", OTHER)
    assert not any("earlier" in s for s in other["maybe"] + other["others"]), "they are not offered for other songs"
    assert lib.folder_for("Aura Lee (B major)", AURA) == folder


def test_a_set_that_a_person_chose_stays_chosen_when_it_moves(lib, tmp_path):
    folder, new = lib.folder / "Song", track(tmp_path / "new/Song - Full-Mix.mp3", AURA)
    track(folder / "Song - Full-Mix.mp3", OTHER)
    lib.answer(lib.about("Song", AURA)["maybe"][0]["id"], AURA, True)
    lib.bring([new], folder, AURA)
    assert [s.get("earlier") for s in lib.about("Song", AURA)["sets"]] == [None, True]


def test_the_chosen_set_is_kept_for_each_key(lib, tmp_path):
    folder, mine = lib.folder / "Song", lib.folder / "Song from Dana"
    track(folder / "Song - Full-Mix.mp3", AURA)
    track(mine / "Song - Lead.mp3", AURA)
    chosen = lambda song=AURA: {Path(s["folder"]).name: s["chosen"] for s in Library(lib.file.parent, lib.usual).about("Song", song)["sets"] if "chosen" in s}
    lib.choose(AURA, "B♭ major", mine)
    lib.choose(AURA, "B major", folder)
    assert chosen() == {"Song": ["B major"], "Song from Dana": ["B♭ major"]} and chosen(OTHER) == {}
    assert validate.schema_problems("library", dict(contractVersion=vocals_service.LIBRARY, **lib.about("Song", AURA))) == []
    track(mine / "Song - Bass.mp3", AURA)
    assert chosen()["Song from Dana"] == ["B♭ major"], "also with another track in it"
    mine.rename(tmp_path / "away")
    assert chosen() == {"Song": ["B major"]}
    (tmp_path / "away").rename(mine)
    lib.bring([track(tmp_path / "new/Song - Full-Mix.mp3", AURA)], folder, AURA, "B♭ major")
    assert chosen() == {"Song": ["B♭ major", "B major"]}, "new tracks are what a person wants to hear next"


@pytest.mark.parametrize("stop", (1, 3))
def test_when_new_tracks_cannot_get_in_everything_is_put_back(lib, tmp_path, monkeypatch, stop):
    folder, names_ = lib.folder / "Song", ("Song - Full-Mix.mp3", "Song - Bari-Solo.mp3")
    new = [track(tmp_path / f"new/{n}", AURA, "new") for n in names_]
    for n in names_: track(folder / n, AURA, "old")
    before, moves, real = {p.name: p.read_bytes() for p in folder.iterdir()}, [], library.move

    def fails(source, target):
        moves.append(source)
        if len(moves) == stop + 1: raise PermissionError("open in a player")
        real(source, target)
    monkeypatch.setattr(library, "move", fails)
    with pytest.raises(PermissionError): lib.bring(new, folder, AURA)
    assert {p.name: p.read_bytes() for p in folder.iterdir()} == before
