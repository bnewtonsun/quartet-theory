"""The sample song file must pass, and each way it can stray from the score or the settings must be caught."""
import copy, hashlib, json, pathlib, shutil

import pytest

import validate

HERE = pathlib.Path(__file__).parent


@pytest.fixture
def project(tmp_path):
    shutil.copy(HERE / "sample-song.json", tmp_path / "song.json")
    return pathlib.Path(shutil.copytree(HERE / "sample-project", tmp_path / "project"))


def problems(project, change=lambda d: None, settings=None):
    """Change the song, and the settings it was made from, then check both."""
    path, chosen = project.parent / "song.json", project / "vocals/settings.json"
    song = json.loads(path.read_text())
    if settings:
        data = json.loads(chosen.read_text())
        settings(data)
        chosen.write_text(json.dumps(data))
        song["settingsSha256"] = hashlib.sha256(chosen.read_bytes()).hexdigest()
    change(song)
    path.write_text(json.dumps(song))
    return validate.check(project, path)


def note(song, name): return next(n for p in song["parts"] for n in p["notes"] if n["id"] == name)


def sounds(song, name, *starts):
    for sound, start in zip(note(song, name)["phonemes"], starts): sound.update(start=start)


def adjust(**change): return lambda settings: settings["adjustments"].append(change)


def without_rules(settings): settings["adjustments"].clear()


def test_the_sample_song_follows_the_contract(project):
    assert problems(project) == []


@pytest.mark.parametrize("change, problem", [
    (lambda d: d.update(scoreSha256="0" * 64), "song: was not made from this corrected/score.musicxml"),
    (lambda d: d.pop("settingsSha256"), "song: was not made from this vocals/settings.json"),
    (lambda d: d["order"][1].update(at="5"), "song: m2 should start at 4"),
    (lambda d: d["order"][1].update(measureId="m9"), "song: the score has no measure m9"),
    (lambda d: d["tempo"][0].update(at="1"), "song: the tempo must begin at 0 and go forward"),
    (lambda d: d["parts"].pop(), "song: needs one part each for B, L, R, T"),
    (lambda d: d["parts"][1]["notes"].pop(2), "song: L leaves out n3L at 4"),
    (lambda d: note(d, "n1T.1").update(pitch="D4"), "song: n1T.1 has the wrong pitch for n1T"),
    (lambda d: note(d, "n1T.1").update(duration="1"), "song: n1T.1 should last 2"),
    (lambda d: note(d, "n1T.1").update(at="1"), "song: n1T is not sung by T at 1"),
    (lambda d: note(d, "n1T.1").update(noteIds=["n1T", "n2T"], duration="4"), "song: n1T.1 joins notes that are not tied"),
    (lambda d: note(d, "n4T.1").update(noteIds=["n4T"], duration="2"), "song: n4T.1 leaves out the note it is tied to"),
    (lambda d: note(d, "n1T.1").update(id="n1T.2"), "song: n1T.2 should be called n1T.1"),
    (lambda d: note(d, "n1T.1").update(wordFrom="T"), "song: n1T.1 borrows its word from nobody"),
    (lambda d: note(d, "n2T.1").update(syllable=2), "song: n2T.1 needs the syllable before it"),
    (lambda d: note(d, "n6T.1").pop("phraseEnd"), "song: only the last note of a singer ends the song, not n6T.1"),
    (lambda d: note(d, "n2T.1").update(phraseEnd="rest"), "song: no rest follows n2T.1"),
    (lambda d: note(d, "n2R.1").update(cents=-14), "song: n2R.1 should have the cents -10 from the settings"),
    (lambda d: note(d, "n4T.1")["bends"][0].update(at="4"), "song: the bends of n4T.1 are out of order or outside the note"),
    (lambda d: note(d, "n4T.1")["bends"][0].update(at="12"), "song: the bends of n4T.1 are out of order or outside the note"),
    (lambda d: note(d, "n2R.1").update(bends=[dict(at="3", cents=2)]), "song: n2R.1 should not bend, as the settings give its cents"),
    (lambda d: sounds(d, "n4L.1", -.06, 0, 1.24, 1.2), "song: the sounds of n4L.1 are out of order or do not fit in its time"),
    (lambda d: sounds(d, "n4L.1", -.06, 0, 1.24, 1.6), "song: the sounds of n4L.1 are out of order or do not fit in its time"),
    (lambda d: sounds(d, "n5L.1", -.2), "song: the sounds of n5L.1 are out of order or do not fit in its time"),
    (lambda d: sounds(d, "n4L.1", -.06, 0, 1.2, 1.32), "song: n4L.1 does not follow the settings for its sounds"),
    (lambda d: note(d, "n5L.1")["phonemes"][0].pop("start"), "song: n4L.1 has a timed ending, so n5L.1 needs a time for its first sound"),
])
def test_a_song_that_strays_is_caught(project, change, problem):
    assert problem in problems(project, change)


def test_words_that_singers_share_are_timed_alike(project):
    late = lambda d: sounds(d, "n4L.1", -.06, 0, 1.24, 1.38)
    assert problems(project, late, without_rules) == ["song: L and R and B sing 'once' together in m2 but time it differently"]
    timed = [dict(symbol="w", beforeBeat=.06), dict(symbol="ah", beforeBeat=0), dict(symbol="n", beforeEnd=.26), dict(symbol="s", beforeEnd=.12)]
    assert problems(project, late, adjust(where=dict(word="ONCE", voice="L"), phonemes=timed)) == []


def test_a_repeated_measure_is_sung_again(project):
    def again(song):
        song["order"].append(dict(measureId="m4", at="16"))
        for part in song["parts"]:
            last = part["notes"][-1]
            part["notes"].append({**copy.deepcopy(last), "id": last["id"].replace(".1", ".2"), "at": "16"})
            last.pop("phraseEnd")
    assert problems(project, again) == []
    assert problems(project, settings=lambda s: s.update(order=["m1", "m2", "m3", "m4"])) == ["song: does not follow the order in the settings"]
    second = adjust(where={"at": dict(measureId="m4", offset="0"), "pass": 2}, cents=0)
    assert problems(project, lambda d: None, lambda s: (s.pop("order"), second(s))) == [f"song: n6{v}.2 should have the cents 0 from the settings" for v in "LR"]


def test_a_note_can_go_on_with_the_syllable_before_it(project):
    def held(song):
        first, second = note(song, "n1L.1"), note(song, "n2L.1")
        first["phonemes"][-1].update(start=2.82)
        for key in ("word", "syllable", "phonemes"): second.pop(key)
        second.update(extends=True)
    assert problems(project, held) == []
    assert problems(project, lambda d: note(d, "n2L.1").update(word="that", syllable=1)) != []


def test_a_note_is_left_out_only_when_the_settings_say_so(project):
    def silent(song):
        song["parts"][3]["notes"].pop(1)
    assert problems(project, silent) == ["song: B leaves out n2B at 2"]
    assert problems(project, settings=adjust(where=dict(noteId="n2B"), skip=True)) == []


def test_a_person_decides_where_a_phrase_ends(project):
    ends = adjust(where=dict(at=dict(measureId="m2", offset="2")), phraseEnd=True)
    assert problems(project, settings=ends) == [f"song: n4{v}.1 should end a phrase, as the settings say" for v in "TLRB"]
    assert problems(project, lambda d: [note(d, f"n4{v}.1").update(phraseEnd="breath") for v in "TLRB"]) == []


def test_a_breath_shortens_the_syllable(project):
    def breath(song):
        for part in song["parts"]:
            n = part["notes"][1]
            n.update(gap=.3, phraseEnd="breath")
            n["phonemes"][-1].update(start=1.06)
    assert problems(project, breath) == []
    assert problems(project, lambda d: note(d, "n2L.1").pop("gap"))[-1] == "song: T and L and R and B sing 'that' together in m1 but time it differently"


@pytest.mark.parametrize("change, problem", [
    (lambda f, d: d["parts"]["T"].update(songStart=-1), "tracks: $.parts.T.songStart -1 is less than the minimum of 0"),
    (lambda f, d: d["parts"]["T"].update(file="../T.wav"), "tracks: $.parts.T.file '../T.wav' does not match"),
    (lambda f, d: d["parts"].update(X=d["parts"]["T"]), "tracks: the song file has no singer X"),
    (lambda f, d: (f / "T.wav").unlink(), "tracks: T.wav is missing"),
    (lambda f, d: (f / "song.json").unlink(), "tracks: vocals/tracks/song.json is missing"),
    (lambda f, d: (f / "song.json").write_text((f / "song.json").read_text() + " "), "tracks: were not sung from this song file"),
])
def test_tracks_that_do_not_fit_together_are_caught(project, change, problem):
    folder = project / "vocals/tracks"
    data = json.loads((folder / "tracks.json").read_text())
    change(folder, data)
    (folder / "tracks.json").write_text(json.dumps(data))
    assert [p[:len(problem)] for p in validate.check(project)] == [problem]


def test_tracks_may_be_older_than_the_score(project):
    folder = project / "vocals/tracks"
    song, tracks = (json.loads((folder / n).read_text()) for n in ("song.json", "tracks.json"))
    song.update(scoreSha256="0" * 64)
    (folder / "song.json").write_text(json.dumps(song))
    tracks.update(songSha256=validate.sha256(folder / "song.json"))
    tracks["parts"].pop("T")
    (folder / "tracks.json").write_text(json.dumps(tracks))
    assert validate.check(project) == []


@pytest.mark.parametrize("settings, problem", [
    (lambda s: s.update(password="x"), "'password' was unexpected"),
    (lambda s: s.update(order=["m9"]), "vocal-settings: the score has no measure m9"),
    (adjust(where=dict(word="now"), skip=True), "vocal-settings: $.adjustments[7].where"),
    (adjust(where={"pass": 2}, cents=0), "vocal-settings: $.adjustments[7].where"),
    (adjust(where=dict(word="now"), phonemes=[dict(symbol="n", beforeBeat=0, beforeEnd=1)]), "vocal-settings: $.adjustments[7].phonemes[0]"),
])
def test_bad_settings_are_caught_without_a_song(project, settings, problem):
    problems(project, settings=settings)
    assert any(problem in p for p in validate.check(project))
