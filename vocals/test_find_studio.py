"""Which installations of Synthesizer V the app accepts."""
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
