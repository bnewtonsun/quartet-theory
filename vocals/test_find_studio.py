"""Which installations of Synthesizer V the app accepts."""
import json
import os

import pytest

from find_studio import PROGRAM, find_studio, look_on_windows


@pytest.fixture
def program(tmp_path):
    def make(name):
        folder = tmp_path / "Program Files" / name
        folder.mkdir(parents=True)
        (folder / PROGRAM).write_text("")
        return folder
    return make


@pytest.mark.parametrize("versions, there, version, problem", [
    (["2.3.1"], False, "2.3.1", None), (["1.11.2", "2.1.1"], False, "2.1.1", None), ([""], False, None, None), ([], True, None, None),
    ([], False, None, "missing"), (["2.1.0"], True, "2.1.0", "too-old"), (["1.11.2"], True, "1.11.2", "too-old")])
def test_what_is_accepted(tmp_path, versions, there, version, problem):
    home = tmp_path / "Synthesizer V Studio 2"
    if there: home.mkdir()
    found = find_studio(lambda: versions, home)
    assert (found["version"], (found["problem"] or {}).get("code")) == (version, problem)
    assert found["found"] == (problem != "missing") and bool(found["scripts"]) == (problem is None)


def test_a_folder_that_a_virus_scanner_refuses(tmp_path, monkeypatch):
    import pathlib
    real = os.stat
    def refuse(path, *a, **k):
        if "Synthesizer V" in str(path): raise PermissionError(13, "Access is denied")
        return real(path, *a, **k)
    monkeypatch.setattr(os, "stat", refuse)
    with pytest.raises(PermissionError): pathlib.Path(tmp_path / "Synthesizer V Studio 2").is_dir()
    assert find_studio(lambda: [], tmp_path / "Synthesizer V Studio 2")["problem"]["code"] == "missing"


def test_the_list_of_installed_programs(program):
    two, one = program("Synthesizer V Studio 2 Pro"), program("Synthesizer V Studio Pro")
    listed = [("Synthesizer V Studio 2 Pro", "2.3.1", str(two)), ("Synthesizer V Studio Pro", "1.11.2", str(one)), ("Kevin 2 for Synthesizer V", "200", ""),
              ("Synthesizer V Studio 2 Pro", "2.0.0", str(two.parent / "deleted")), ("Other", "9", "")]
    assert look_on_windows(listed, [two.parent], None) == ["2.3.1", "1.11.2"]


def test_a_program_that_is_not_in_the_list(program):
    two = program("Synthesizer V Studio 2 Pro")
    assert look_on_windows([], [two.parent], lambda path: "2.3.1.0") == ["2.3.1"]
    assert look_on_windows([], [two.parent], lambda path: "1.0.0") == [""], "a version that counts something else is not used"


def test_the_newest_program_opens_a_project(tmp_path):
    from find_studio import find_program
    old, new = tmp_path / "Synthesizer V Studio Pro", tmp_path / "Synthesizer V Studio 2 Pro"
    for folder in (old, new):
        folder.mkdir()
        (folder / PROGRAM).write_bytes(b"")
    listed = [("Synthesizer V Studio Pro", "1.11.2", str(old)), ("Synthesizer V Studio 2 Pro", "2.3.1", str(new))]
    assert find_program(listed, [], None) == find_program([], [tmp_path], lambda path: "2.3.1" if "2" in path.parent.name else "1.11.2") == (new / PROGRAM).resolve()
    assert find_program(listed[:1], [], None) is None


def test_installed_voices_are_counted_and_remembered_projects_are_found(tmp_path):
    from find_studio import installed_voices, remembered_projects
    assert installed_voices(tmp_path) == remembered_projects(tmp_path) == []
    for version in ("a/200", "a/201", "b/112", "meta/1", "c/201"): (tmp_path / "databases" / version).mkdir(parents=True)
    for file in ("a/200/x.dnni", "a/201/x.dnni", "b/112/y.dnni", "meta/shop.json"): (tmp_path / "databases" / file).write_bytes(b"")
    assert sorted(map(sorted, installed_voices(tmp_path))) == [["112"], ["200", "201"]]
    copies = tmp_path / "recovery/1"
    copies.mkdir(parents=True)
    song, copy = tmp_path / "Café & Song.svp", copies / "copy.svp"
    for k, path in enumerate((song, copy)):
        path.write_text("{}")
        os.utime(path, (1000 + k, 1000 + k))
    (tmp_path / "settings").mkdir()
    settings = tmp_path / "settings/settings.xml"
    settings.write_text(f'<S><RecentlyOpenedFiles><FileItem path="{str(song).replace("&", "&amp;")}"/><FileItem path="{tmp_path / "gone.svp"}"/></RecentlyOpenedFiles></S>', encoding="utf-8")
    assert remembered_projects(tmp_path) == [copy, song]
    settings.write_text("<S>")
    assert remembered_projects(tmp_path) == [copy]


def test_the_voices_of_the_account_are_told_by_the_order_of_the_list(tmp_path):
    from find_studio import own_voices
    meta, now = tmp_path / "databases/meta", 1_000_000
    shop = ["Choir Voices #1", "Choir Voices #2", "Amara", "ANDI Vesper", "An Xiao 2", "Danny", "D-Lin 2", "Eri 2", *(f"F{c}" for c in "abcdefghijkl"), "Ling Yao", "Lin Lai 2", "Mai 2", "miki AI 2", "Mo Yi", "Zhao Tang", "Kotonoha", "ROSA AI"]

    def write(names, start=now - 60, step=.004, clean=True):
        meta.mkdir(parents=True, exist_ok=True)
        for old in meta.glob("*") if clean else []: old.unlink()
        for i, name in enumerate(names):
            path = meta / f"{hash((name, i)) & 0xffffffff:08x}.json"  # the names of the files say nothing about the order
            path.write_text(json.dumps(dict(name=name, languages=["japanese" if name == "Mai" else "english"])))
            os.utime(path, ns=(0, int((start + i * step) * 1e9)))
    found = lambda: [name for name, _ in own_voices(tmp_path, now)]
    assert found() == []
    mine = ["Kevin 2", "Liam", "Kevin", "Mai"]
    write([*mine, *shop])
    assert own_voices(tmp_path, now) == [("Kevin 2", ["english"]), ("Liam", ["english"]), ("Kevin", ["english"]), ("Mai", ["japanese"])]
    for own in ([], ["Liam"], ["Zoe", "Yan", "Bea"], ["Choir Voices #3", "Liam"]):
        write([*own, *shop])
        assert found() == own
    write(["Gone"], now - 600)
    write([*mine, *shop], clean=False)
    assert found() == mine, "a file from an earlier start does not count"
    write([*mine, *shop], now - 1)
    assert found() == [], "the list is still being written"
    write([*mine, *shop], step=0)
    assert found() == [], "a copied folder has lost the order"
    write(mine)
    assert found() == [], "without the shop, nobody can say where the account ends"
    write([*mine, *shop])
    next(meta.glob("*.json")).write_text("[")
    assert found() == []


def test_a_mac_is_searched_by_its_applications(tmp_path):
    import plistlib
    from find_studio import find_mac_program, look_on_a_mac

    def program(name, **about):
        (tmp_path / name / "Contents").mkdir(parents=True)
        (tmp_path / name / "Contents/Info.plist").write_bytes(plistlib.dumps(about))
    assert look_on_a_mac([tmp_path]) == [] and find_mac_program([tmp_path]) is None
    program("Synthesizer V Studio Pro.app", CFBundleShortVersionString="1.11.2")
    program("Kevin 2 for Synthesizer V.app", CFBundleShortVersionString="200")
    (tmp_path / "Synthesizer V Studio 2 Deleted.app").mkdir()
    assert look_on_a_mac([tmp_path]) == ["1.11.2"] and find_mac_program([tmp_path]) is None
    program("Dreamtonics/Synthesizer V Studio 2 Pro.app", CFBundleVersion="2.3.1")
    assert sorted(look_on_a_mac([tmp_path])) == ["1.11.2", "2.3.1"]
    assert find_mac_program([tmp_path]) == tmp_path / "Dreamtonics/Synthesizer V Studio 2 Pro.app"
