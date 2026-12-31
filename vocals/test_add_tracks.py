"""Sing a song with a buzzing tone, add it to a project, and spoil it in the ways that a real export can go wrong."""
import json
import wave
import zipfile
from fractions import Fraction
from pathlib import Path

import numpy as np
import pytest

from add_tracks import NAMES, Refused, add, validate
from align import find_start, semitone
from build_song import build
from learning_tracks import RATE, ffmpeg
from song import clock

EXAMPLE = Path(__file__).resolve().parent.parent / "app/test/aura-lee.barbershop"


def sing(notes, seconds, start, buzz=True):
    """A tone with overtones for every note, or the plain one that a track without a voice gives."""
    pitch = np.zeros(int((start + seconds(Fraction(64)) + .5) * RATE))
    for n in notes:
        a, b = (start + seconds(Fraction(n["at"]) + x) for x in (0, Fraction(n["duration"])))
        pitch[int(a * RATE):int(b * RATE) - 2000] = 440 * 2 ** ((semitone(n["pitch"]) - 57 + n["cents"] / 100) / 12)
    turn = 2 * np.pi * np.cumsum(pitch) / RATE
    return (pitch > 0) * sum(np.sin(k * turn) / k for k in range(1, 25 if buzz else 3)) * .2


def write(path, sound):
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, RATE, 0, "NONE", ""))
        f.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    """The song file of the app's example, and a good recording of each singer."""
    folder = tmp_path_factory.mktemp("made")
    assert build(EXAMPLE, folder / "song.json")[0] == []
    song = json.loads((folder / "song.json").read_text())
    return folder / "song.json", song, {p["voice"]: sing(p["notes"], clock(song["tempo"]), 3) for p in song["parts"]}


@pytest.fixture
def export(made, tmp_path):
    folder = tmp_path / "export"
    folder.mkdir()
    for voice, sound in made[2].items(): write(folder / f"my song_{NAMES[voice]}.wav", sound)
    return folder


def entries(path):
    with zipfile.ZipFile(path) as z: return {n: z.read(n) for n in z.namelist()}


def test_the_tracks_are_added_and_the_rest_stays(made, export, tmp_path):
    out = tmp_path / "sung.barbershop"
    assert add(EXAMPLE, export, made[0], out) == [] and validate.check(out) == []
    before, after = entries(EXAMPLE), entries(out)
    assert {k: v for k, v in after.items() if not k.startswith("vocals/tracks/")} == before
    assert after["vocals/tracks/song.json"] == made[0].read_bytes()
    parts = json.loads(after["vocals/tracks/tracks.json"])["parts"]
    assert parts["T"] == dict(file="T.mp3", songStart=3.0, db=-4, pan=1) and parts["R"]["pan"] == -.3 and parts["B"]["pan"] == -1
    # The first beat is where songStart says, also after the MP3 is read again.
    for voice in "TLRB":
        (tmp_path / "x.mp3").write_bytes(after[f"vocals/tracks/{voice}.mp3"])
        sound = np.frombuffer(ffmpeg("-i", tmp_path / "x.mp3", "-ac", 1, "-ar", RATE, "-f", "f32le", "-"), np.float32)
        assert np.argmax(np.abs(sound) > .03) / RATE == pytest.approx(3, abs=.002)
    again = tmp_path / "again.barbershop"
    add(out, export, made[0], again)
    assert entries(again).keys() == after.keys()


@pytest.mark.parametrize("spoil, reason", [
    (lambda sound, song: sing(song["parts"][1]["notes"], clock([dict(at="0", bpm=120)]), 2), "does not fit the notes"),
    (lambda sound, song: sing(song["parts"][1]["notes"], clock([dict(at="0", bpm=82)]), 3), "Lead"),
    (lambda sound, song: np.concatenate([sound[:20 * RATE], np.zeros(RATE // 5), sound[20 * RATE:]]), "does not keep to the tempo"),
    (lambda sound, song: sing(song["parts"][3]["notes"], clock(song["tempo"]), 3), "Lead"),
    (lambda sound, song: sing(song["parts"][1]["notes"], clock(song["tempo"]), 3, buzz=False), "Lead has no singer in it"),
    (lambda sound, song: sound * 0, "Lead is silent"),
])
def test_a_recording_that_does_not_fit_is_refused(made, export, tmp_path, spoil, reason):
    write(export / "my song_Lead.wav", spoil(made[2]["L"], made[1]))
    with pytest.raises(Refused, match=reason) as why: add(EXAMPLE, export, made[0], tmp_path / "sung.barbershop")
    assert "Tenor" not in str(why.value) and [p.name for p in tmp_path.iterdir()] == ["export"]


def test_a_recording_that_was_trimmed_is_placed_where_it_begins(made, export, tmp_path):
    write(export / "my song_Lead.wav", made[2]["L"][2 * RATE:])
    add(EXAMPLE, export, made[0], tmp_path / "sung.barbershop")
    parts = json.loads(entries(tmp_path / "sung.barbershop")["vocals/tracks/tracks.json"])["parts"]
    assert parts["L"]["songStart"] == pytest.approx(1, abs=.03) and parts["B"]["songStart"] == 3


def test_files_are_matched_by_the_name_of_the_singer(made, export, tmp_path):
    (export / "my song_Bass.wav").unlink()
    assert "No file was found for Bass" in add(EXAMPLE, export, made[0], tmp_path / "sung.barbershop")[0]
    write(export / "old tenor.wav", made[2]["T"])
    with pytest.raises(Refused, match="More than one file is for Tenor"): add(EXAMPLE, export, made[0], tmp_path / "sung.barbershop")
    with pytest.raises(Refused, match="another name"): add(EXAMPLE, export, made[0], EXAMPLE)


def test_the_balance_says_how_loud_each_singer_is(made, export, tmp_path):
    song = json.loads(made[0].read_text())
    for p, level in zip(song["parts"], (-5, 0, -3.5, -9)): p["level"] = level
    (tmp_path / "song.json").write_text(json.dumps({**song, "contractVersion": "0.37"}))
    add(EXAMPLE, export, tmp_path / "song.json", tmp_path / "sung.barbershop")
    parts = json.loads(entries(tmp_path / "sung.barbershop")["vocals/tracks/tracks.json"])["parts"]
    assert [(parts[p["voice"]]["db"], p["level"]) for p in song["parts"]] == [(p["level"], p["level"]) for p in song["parts"]]


def test_the_tones_of_the_contract_begin_where_it_says():
    folder = EXAMPLE.parents[2] / "contract/sample-project/vocals/tracks"
    song, tracks = (json.loads((folder / f).read_text()) for f in ("song.json", "tracks.json"))
    for part in song["parts"]:
        about = tracks["parts"][part["voice"]]
        sound = np.frombuffer(ffmpeg("-i", folder / about["file"], "-ac", 1, "-ar", 11025, "-f", "f32le", "-"), np.float32)
        assert find_start(sound, part["notes"], clock(song["tempo"]), about["songStart"]) == (about["songStart"], None)
