"""Finding the notes of a song in a recording: behind a pitch pipe, at another speed, in another key, and not at all."""
import json
import urllib.parse
import wave

import numpy as np
import pytest

from follow import RATE, follow_track, read_notes
from test_service import ask, studio  # noqa: F401

CHORDS = ((46, 53, 58, 62), (43, 53, 59, 62), (48, 52, 58, 64), (41, 51, 57, 60), (46, 50, 58, 65), (39, 55, 58, 63), (44, 54, 60, 63), (41, 53, 57, 60))


def song(seed, chords=40):
    """Four voices that move together, with notes of different lengths."""
    luck, out, at = np.random.default_rng(seed), [], 0.0
    for _ in range(chords):
        length = float(luck.choice([0.4, 0.8, 0.8, 1.6]))
        out += [dict(voice=v, midi=int(m), start=at, length=length) for v, m in zip("BRLT", CHORDS[luck.integers(len(CHORDS))])]
        at += length
    return out


def record(path, notes, before=0.0, pipe=False, speed=lambda t: t, up=0):
    """Plays the notes with overtones. `speed` turns a second of the song into one of the recording."""
    end = speed(max(n["start"] + n["length"] for n in notes))
    sound = np.zeros(int((before + end + 1) * RATE))
    if pipe: sound[:2 * RATE] = 0.2 * np.sin(2 * np.pi * 466 * np.arange(2 * RATE) / RATE)
    for n in notes:
        a, b = (int((before + speed(t)) * RATE) for t in (n["start"], n["start"] + n["length"]))
        t = np.arange(b - a) / RATE
        sound[a:b] += sum(0.08 / k * np.sin(2 * np.pi * k * 440 * 2 ** ((n["midi"] + up - 69) / 12) * t) for k in range(1, 6)) * np.minimum(1, np.minimum(t, t[::-1]) / 0.03)
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, RATE, 0, "NONE", ""))
        f.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def off(pairs, notes, truth):
    """How many seconds the beginnings of the notes are off, for most of them."""
    starts = np.array(sorted({n["start"] for n in notes}))
    return float(np.percentile(np.abs(np.interp(starts, *np.array(pairs).T) - truth(starts)), 90))


def test_a_track_in_the_tempo_of_the_song_gets_one_line(tmp_path):
    notes = song(1)
    pairs = follow_track(record(tmp_path / "a.wav", notes, before=4.5, pipe=True), notes)
    assert len(pairs) == 2 and off(pairs, notes, lambda t: t + 4.5) < 0.05


@pytest.mark.parametrize("kind, heard", [("solo", "B"), ("missing", "RLT")])
def test_a_track_without_all_the_voices(tmp_path, kind, heard):
    notes = song(2)
    pairs = follow_track(record(tmp_path / "a.wav", [n for n in notes if n["voice"] in heard], before=1), notes, "B", kind)
    assert off(pairs, notes, lambda t: t + 1) < 0.05


@pytest.mark.parametrize("up", (0, -2, 1))
def test_a_track_that_speeds_up_and_slows_down_in_another_key(tmp_path, up):
    notes = song(3)
    speed = lambda t: 1.15 * np.asarray(t) + 0.8 * np.sin(np.asarray(t) / 5)
    pairs = follow_track(record(tmp_path / "a.wav", notes, before=2, speed=lambda t: float(speed(t)), up=up), notes)
    assert all(a[0] <= b[0] and a[1] <= b[1] for a, b in zip(pairs, pairs[1:])) and off(pairs, notes, lambda t: speed(t) + 2) < 0.3


def test_other_music_is_not_followed(tmp_path):
    assert follow_track(record(tmp_path / "a.wav", song(4)), [{**n, "midi": n["midi"] + 1 + n["midi"] % 3} for n in song(5)]) is None
    with wave.open(str(tmp_path / "b.wav"), "wb") as f:
        f.setparams((1, 2, RATE, 0, "NONE", ""))
        f.writeframes(bytes(4 * RATE))
    assert follow_track(tmp_path / "b.wav", song(4)) is None, "silence"


@pytest.mark.parametrize("body", (b"", b"{}", b'{"notes": []}', b'{"notes": [{"voice": "T", "midi": 60, "start": 0, "length": 0}]}', b'{"notes": [{"voice": "T", "midi": 60, "start": NaN, "length": 1}]}'))
def test_notes_that_cannot_be_used(body):
    with pytest.raises(ValueError): read_notes(body)


def test_the_service_says_where_the_notes_are(studio):  # noqa: F811
    notes = song(6)
    (studio.learning / "Aura Lee").mkdir(parents=True)
    record(studio.learning / "Aura Lee/Aura Lee - Full-Mix.wav", notes, before=3)
    found = ask(studio, "GET", f"/library?{urllib.parse.urlencode(dict(title='Aura Lee', song='a' * 64))}")
    at = f"/library/files/{found['sets'][0]['tracks'][0]['id']}/timing"
    said = ask(studio, "POST", at, json.dumps(dict(notes=notes)).encode())
    assert said["follows"] and off(said["points"], notes, lambda t: t + 3) < 0.05
    with pytest.raises(Exception, match="notes"): ask(studio, "POST", at, b"{}")
