"""Run the Synthesizer V script against a stand-in for the program, and compare its tracks with the song file."""
import json
from fractions import Fraction
from pathlib import Path

import numpy as np
import pytest
from lupa import lua54

HERE = Path(__file__).parent
QUARTER, COUNT_IN = 705600000, 4
SONG = json.loads((HERE.parent / "contract/sample-song.json").read_text())


@pytest.fixture
def studio(tmp_path, monkeypatch):
    monkeypatch.delenv("USERPROFILE", raising=False)
    monkeypatch.setenv("HOME", str(tmp_path))
    (tmp_path / "Barbershop").mkdir()
    lua = lua54.LuaRuntime()
    lua.execute((HERE / "synthv/fake_host.lua").read_text())

    def run(song=SONG, natural=True):
        (tmp_path / "Barbershop/song.json").write_text(json.dumps(song))
        lua.execute((HERE / "synthv/barbershop-sing.lua").read_text().replace("NATURAL = false", f"NATURAL = {str(natural).lower()}"))
        lua.execute("""host.finished = 0
            getClientInfo() main()
            while #host.waiting > 0 do table.remove(host.waiting, 1)() end
            assert(host.finished == 1, "the script must finish once")""")
        return lua.globals().host.message
    run.lua, run.host = lua, lua.globals().host
    return run


def tracks(host):
    """{track name: the one note group of ours}"""
    out = {}
    for t in host.tracks.values():
        groups = [r.getTarget(r).s for r in list(t.s.refs.values())[1:]]
        assert len(groups) == 1
        out[t.s.name] = groups[0]
    return out


def test_every_note_arrives_with_its_pitch_words_and_timing(studio):
    message = studio(natural=False)
    assert "4 tracks with 23 notes" in message and "Choose a voice for: Tenor, Lead, Baritone, Bass." in message and "did not work" not in message
    made = tracks(studio.host)
    assert set(made) == {"Tenor", "Lead", "Baritone", "Bass"}
    for part, name in zip(SONG["parts"], ("Tenor", "Lead", "Baritone", "Bass")):
        notes, lines = list(made[name].notes.values()), list(made[name].lines.values())
        assert len(notes) == len(lines) == len(part["notes"])
        for n, note, line in zip(part["notes"], (x.s for x in notes), (x.s for x in lines)):
            assert note.on == (Fraction(n["at"]) + COUNT_IN) * QUARTER and note.dur == Fraction(n["duration"]) * QUARTER
            assert note.lyric == n["word"] and note.ph == " ".join(p["symbol"] for p in n["phonemes"]) and note.data.barbershopId == n["id"]
            assert [p.leftOffset for p in note["at"].values()] == [p["start"] for p in n["phonemes"]]
            assert line.pitch == pytest.approx(note.pitch + n["cents"] / 100)
        assert [v[2] for v in made[name].params.vibratoEnv.values()] == [0, 0]
        assert [v[2] for v in made[name].params.loudness.values()] == [n["loudness"] for n in part["notes"] for _ in range(2)]
    assert list(made["Tenor"].notes.values())[0].s.pitch == 60  # C4
    assert dict(studio.host.marks) == {0: 80, 16 * QUARTER: 72}


def test_singers_drift_a_little_each_in_their_own_way(studio):
    song = json.loads(json.dumps(SONG))
    for part in song["parts"]:
        for n in part["notes"]: n.pop("bends", None)
    studio(song, natural=False)
    lines = lambda: {name: [p[2] * 100 for x in made.lines.values() for p in x.s.points.values()] for name, made in tracks(studio.host).items()}
    first = lines()
    for name, cents in first.items():
        assert abs(np.mean(cents)) < 3 and 4 < np.std(cents) < 8 and max(map(abs, cents)) < 25
        assert all(abs(np.corrcoef(cents, other)[0, 1]) < .5 for who, other in first.items() if who != name and len(other) == len(cents))
    studio(song, natural=False)
    assert lines() == first


def test_the_voice_keeps_its_own_movement_and_is_moved_onto_the_chord(studio):
    assert "run this script again" in studio()  # the voices are chosen after the first run
    assert "Shortened the slides of 23 notes." in studio() and "23 of 23 notes are within 3 cents" in studio.host.message
    for part, name in zip(SONG["parts"], ("Tenor", "Lead", "Baritone", "Bass")):
        made = tracks(studio.host)[name]
        for line, note in zip((x.s for x in made.lines.values()), (x.s for x in made.notes.values())):  # only the slide is held
            assert line["at"] + line.points[1][1] < note.on + .04 * QUARTER and line["at"] - line.points[1][1] < note.on + .4 * QUARTER
        assert len(list(made.lines.values())) == len(part["notes"])
        for n, note in zip(part["notes"], (x.s for x in made.notes.values())):
            assert abs(note.det + note.pitch % 7 * 5 - n["cents"]) <= 3
    studio.host.voices = False
    assert "gave no pitch to tune" in studio()


def test_running_again_keeps_the_tracks_and_asks_only_after_a_change_by_hand(studio):
    studio()
    before = [id(t) for t in studio.host.tracks.values()]
    assert "Choose a voice" not in studio() and studio.host.question is None
    assert len(studio.host.tracks) == len(before) == 4
    studio.lua.execute('host.answer = false; local n = host.tracks[1].s.refs[2]:getTarget():getNote(1); n.s.pitch = n.s.pitch + 1; changed = n')
    studio()
    assert studio.host.question.startswith("1 notes were changed by hand")
    assert studio.lua.eval("host.tracks[1].s.refs[2]:getTarget():getNote(1) == changed")
    studio.lua.execute("host.answer = true")
    studio()
    assert not studio.lua.eval("host.tracks[1].s.refs[2]:getTarget():getNote(1) == changed")


def test_later_syllables_held_notes_and_breaths(studio):
    song = json.loads(json.dumps(SONG))
    first, second, third = song["parts"][1]["notes"][:3]
    second.pop("phonemes")
    second.update(word="ringing", syllable=2, gap=.3)
    for key in ("word", "syllable", "phonemes"): third.pop(key)
    third.update(extends=True)
    first["phonemes"][-1].pop("start")
    studio(song)
    notes = [n.s for n in tracks(studio.host)["Lead"].notes.values()]
    assert [n.lyric for n in notes[:3]] == ["Ring", "+", "-"]
    assert notes[1].dur == pytest.approx((2 - .3 * 80 / 60) * QUARTER, abs=2)
    assert notes[0]["at"][3].leftOffset is None and notes[0]["at"][1].leftOffset == -.06


def test_each_singer_has_a_tone_and_tree_is_sung_firmly(studio):
    song = json.loads(json.dumps(SONG))
    song["parts"][1]["notes"][1].update(word="tree", phonemes=[dict(symbol="t", start=-.22), dict(symbol="r", start=-.08), dict(symbol="iy", start=0)])
    message = studio(song)
    assert "Song file code" in message and "did not work" not in message and message != studio()
    studio(song)
    made = tracks(studio.host)
    tones = {name: tuple(made[name].params[k][1][2] for k in ("gender", "tension", "breathiness")) for name in made}
    assert len(set(tones.values())) == 4 and tones["Lead"] == (0, .1, -.05)
    note = list(made["Lead"].notes.values())[1].s
    assert [p.strength for p in note["at"].values()] == [.3, .5, 0]


def test_problems_are_told_in_plain_words(studio, tmp_path):
    studio.lua.execute("host.stubborn = true")
    assert "The tempo could not be set" in studio()
    assert "does not know song files of version 9" in studio({**SONG, "contractVersion": "9"})
    (tmp_path / "Barbershop/song.json").unlink()
    studio.lua.execute("main()")
    assert "There is no song file" in studio.host.message


def test_a_printed_slide_ends_near_the_next_pitch(studio):
    song = json.loads(json.dumps(SONG))
    song["contractVersion"] = "0.12"
    first, second = song["parts"][1]["notes"][:2]
    first["slideTo"], second["slideTo"] = "A4", "C2"
    assert "did not work" not in studio(song, natural=False)
    for n, line in zip((first, second), list(tracks(studio.host)["Lead"].lines.values())):
        points = [p[2] for p in line.s.points.values()]
        way = (69 if n is first else 36) - line.s.pitch + n["cents"] / 100
        assert abs(points[0]) < .3 and points[-1] == pytest.approx(way, abs=.3)
        assert abs(points[len(points) // 3]) < .3  # most of the note stays on its pitch
    assert "did not work" not in studio(song)
