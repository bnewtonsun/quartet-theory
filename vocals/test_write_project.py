"""The project that the app writes must hold the same singing as the one that the script makes in Synthesizer V."""
import json

import pytest

from test_synthv_script import QUARTER, SONG, studio, tracks  # noqa: F401
from write_project import KINDS, write_project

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
        assert len(notes) == len(ours["notes"]) == len(ours["pitchControls"])
        for n, m in zip(ours["notes"], notes):
            assert (n["onset"], n["pitch"], n["lyrics"], n["phonemes"]) == (m.on, m.pitch, m.lyric, m.ph)
            assert abs(n["duration"] - m.dur) <= 1  # both round a breath down, and there are 705600000 of these in a quarter note
            assert n["scriptData"]["barbershopId"] == m.data.barbershopId and n["scriptData"]["barbershopMade"].split()[2:] == m.data.barbershopMade.split()[2:]
            sounds = list(m["at"].values()) if m["at"] else []
            assert [(p.get("leftOffset"), p["strength"]) for p in n["attributes"].get("phonemes", [])] == [(p.leftOffset, p.strength) for p in sounds]
        for line, m in zip(ours["pitchControls"], (x.s for x in theirs.lines.values())):
            points = [p for p in m.points.values()]
            assert abs(line["pos"] - m["at"]) <= 1 and line["pitch"] == pytest.approx(m.pitch)
            assert line["points"][::2] == pytest.approx([p[1] for p in points], abs=2) and line["points"][1::2] == pytest.approx([p[2] for p in points], abs=1e-6)
        for kind in KINDS:
            there = theirs.params[kind]
            assert ours["parameters"][kind]["points"] == pytest.approx([x for p in there.values() for x in p.values()] if there else [], abs=1)
            assert ours["parameters"][kind]["points"][1::2] == pytest.approx([p[2] for p in there.values()] if there else [])


def test_the_project_is_ready_to_export():
    render = write_project(SONG, VOICES, "C:\\Exports", "Song")["renderConfig"]
    assert (render["destination"], render["filename"], render["numChannels"], render["exportMixDown"]) == ("C:\\Exports", "Song", 1, False)
