"""The project that the app writes must hold the same singing as the one that the script makes in Synthesizer V."""
import json
from fractions import Fraction

import numpy as np
import pytest

from test_synthv_script import QUARTER, SONG, studio, tracks  # noqa: F401
from write_project import FLUTTER, KINDS, shared_voices, write_project

VOICES = {"T": "Kevin 2", "L": "Kevin 2", "R": "Liam", "B": "Liam"}
VOICES = {k: dict(name=v, language="english", languageOverride="", backendType="SVR3", version="201") for k, v in VOICES.items()}


def difficult():
    """Breaths, held notes, later syllables, slides, sounds without a time, and an accidental."""
    song = json.loads(json.dumps(SONG))
    song["contractVersion"] = "0.12"
    a, b, c, d = song["parts"][1]["notes"][:4]
    a.update(slideTo="A4", gap=.2)
    a["phonemes"][-1].pop("start")
    b.update(word="tree", syllable=2, slideTo="Bb2", phonemes=[dict(symbol="t", start=-.22), dict(symbol="r", start=-.08), dict(symbol="iy", start=0)])
    for key in ("word", "syllable", "phonemes"): c.pop(key)
    c["extends"] = True
    d.pop("phonemes")
    d.pop("loudness")
    return song


@pytest.mark.parametrize("song", [SONG, difficult()], ids=["sample", "difficult"])
def test_the_script_and_the_app_write_the_same_singing(studio, song):  # noqa: F811
    assert "did not work" not in studio(song, natural=False)
    made, project = tracks(studio.host), write_project(song, VOICES, "C:\\Exports", "Song")
    assert {m["position"]: m["bpm"] for m in project["time"]["tempo"]} == dict(studio.host.marks)
    groups = {g["uuid"]: g for g in project["library"]}
    assert [t["name"] for t in project["tracks"]] == ["Tenor", "Lead", "Baritone", "Bass"]
    for track, voice in zip(project["tracks"], VOICES.values()):
        assert track["mainRef"]["database"] == voice and track["mainRef"]["groupID"] == track["mainGroup"]["uuid"]
        ours, theirs = groups[track["groups"][0]["groupID"]], made[track["name"]]
        notes = [n.s for n in theirs.notes.values()]
        assert len(notes) == len(ours["notes"])
        for n, m in zip(ours["notes"], notes):
            assert (n["onset"], n["pitch"], n["lyrics"], n["phonemes"], n["detune"]) == (m.on, m.pitch, m.lyric, m.ph, m.det)
            assert abs(n["duration"] - m.dur) <= 1  # both round a breath down, and there are 705600000 of these in a quarter note
            assert n["scriptData"]["barbershopId"] == m.data.barbershopId and n["scriptData"]["barbershopMade"].split()[2:] == m.data.barbershopMade.split()[2:]
            sounds = list(m["at"].values()) if m["at"] else []
            assert [tuple(p.get(k) for k in ("leftOffset", "strength", "position", "activity")) for p in n["attributes"].get("phonemes", [])] == [(p.leftOffset, p.strength, p.position, p.activity) for p in sounds]
            assert (n["attributes"]["expValueX"], n["attributes"]["expValueY"]) == (m.x, m.y) == (-1, -1)
        assert len(ours["pitchControls"]) == len(list(theirs.lines.values())) == sum("slideTo" in n for p in song["parts"] if p["voice"] == {"Tenor": "T", "Lead": "L", "Baritone": "R", "Bass": "B"}[track["name"]] for n in p["notes"])
        for line, m in zip(ours["pitchControls"], (x.s for x in theirs.lines.values())):
            points = [p for p in m.points.values()]
            assert abs(line["pos"] - m["at"]) <= 1 and line["pitch"] == pytest.approx(m.pitch)
            assert line["points"][::2] == pytest.approx([p[1] for p in points], abs=2) and line["points"][1::2] == pytest.approx([p[2] for p in points], abs=1e-6)
        for kind in KINDS:
            there = theirs.params[kind]
            assert ours["parameters"][kind]["points"] == pytest.approx([x for p in there.values() for x in p.values()] if there else [], abs=1)
            assert ours["parameters"][kind]["points"][1::2] == pytest.approx([p[2] for p in there.values()] if there else [], abs=.011)


def test_the_project_is_ready_to_export():
    render = write_project(SONG, VOICES, "C:\\Exports", "Song")["renderConfig"]
    assert (render["destination"], render["filename"], render["numChannels"], render["exportMixDown"]) == ("C:\\Exports", "Song", 1, False)


def group_of(project, name): return next(g for g in project["library"] if g["name"].endswith(name))


def lane(project, name):
    points = group_of(project, name)["parameters"]["pitchDelta"]["points"]
    assert all(type(at) is int for at in points[::2]) and all(a < b for a, b in zip(points[::2], points[2::2]))
    return np.array(points[::2]), np.array(points[1::2])


def test_notes_are_tuned_as_a_whole_and_only_printed_slides_are_drawn():
    song = json.loads(json.dumps(SONG))
    song["parts"][1]["notes"][0]["slideTo"] = "A4"
    for part, name in zip(song["parts"], ("Tenor", "Lead", "Baritone", "Bass")):
        g = group_of(write_project(song, VOICES), name)
        assert len(g["pitchControls"]) == (name == "Lead")
        for n, note in zip(part["notes"], g["notes"]): assert abs(note["detune"] - (0 if "slideTo" in n else n["cents"])) <= .5


def test_every_singer_moves_in_their_own_way_and_the_same_every_time():
    plain = json.loads(json.dumps(SONG))
    for part in plain["parts"]:
        for n in part["notes"]: n.pop("bends", None)
    project, again = write_project(plain, VOICES), write_project(plain, VOICES)
    lanes = {name: lane(project, name)[1] for name in FLUTTER}
    for name, cents in lanes.items():
        assert np.std(cents) == pytest.approx(FLUTTER[name], rel=.2) and abs(np.mean(cents)) < 1
        assert np.array_equal(cents, lane(again, name)[1])
        assert all(abs(np.corrcoef(cents[:500], other[:500])[0, 1]) < .3 for who, other in lanes.items() if who != name)
    takes = [note["takes"] for g in project["library"] for note in g["notes"]]
    assert takes == [note["takes"] for g in again["library"] for note in g["notes"]]
    active = [next(t for t in x["takes"] if t["id"] == x["activeTakeId"]) for x in takes]
    assert len({(t["seedPitch"], t["seedTimbre"]) for t in active}) == len(active) and all(t["seedPitch"] and t["seedTimbre"] and not t["seedDuration"] for t in active)


def test_a_held_note_bends_when_the_chord_changes_and_no_other_note_does():
    plain = json.loads(json.dumps(SONG))
    held = next(n for n in plain["parts"][0]["notes"] if "bends" in n)
    bends = held.pop("bends")
    (at, cents), (was, still) = lane(write_project(SONG, VOICES), "Tenor"), lane(write_project(plain, VOICES), "Tenor")
    note = next(m for m in group_of(write_project(SONG, VOICES), "Tenor")["notes"] if m["scriptData"]["barbershopId"] == held["id"])
    more, stop = cents - np.interp(at, was, still), note["onset"] + note["duration"]
    change = (Fraction(bends[0]["at"]) + 4) * QUARTER
    assert np.abs(more[(at <= change - QUARTER // 8) | (at >= stop)]).max() < .5
    assert np.abs(more[(at > change + QUARTER // 5) & (at < stop)] - (bends[0]["cents"] - held["cents"])).max() < .5


def test_voices_get_the_vocal_modes_that_suit_them():
    own = {k: dict(VOICES[k], name=name) for k, name in dict(T="Hayden 2", L="Kevin 2", R="Liam", B="ASTERIAN II").items()}
    voices = {t["name"]: t["groups"][0]["voice"] for t in write_project(SONG, own)["tracks"]}
    assert {name: {mode: x["timbre"] for mode, x in v["vocalModeParams"].items()} for name, v in voices.items()} == \
        dict(Tenor=dict(Powerful=37.5), Lead={}, Baritone=dict(Bright=37.5, Heavy=10), Bass=dict(Clear=37.5, Warm=8.75))
    assert [v["vocalModeInherited"] for v in voices.values()] == [False, True, False, False]
    assert not any(t["groups"][0]["voice"]["vocalModeParams"] for t in write_project(SONG, VOICES)["tracks"] if t["name"] != "Baritone")  # Liam was tried as a baritone only


def test_a_voice_that_is_not_known_counts_as_shared():
    assert shared_voices(dict(T="A", L="B", R="B", B=None)) == {"L", "R", "B"}
