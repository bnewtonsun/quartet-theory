"""Mix four pure tones, then measure each tone in each channel of the finished MP3s."""
import math
import wave

import numpy as np
import pytest

from library import read_tags
from learning_tracks import PARTS, RATE, ffmpeg, make_tracks, spread

TONES = {"Tenor": 900, "Lead": 600, "Baritone": 400, "Bass": 200}


def write_tone(path, hertz, seconds=3, volume=0.3):
    sound = volume * np.sin(2 * np.pi * hertz * np.arange(int(seconds * RATE)) / RATE)
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes((sound * 32767).astype("<i2").tobytes())


@pytest.fixture(scope="module")
def heard(tmp_path_factory):
    """{track: {part: (left, right)}} amplitudes measured from the MP3s."""
    folder = tmp_path_factory.mktemp("mix")
    files = {}
    for i, (part, hertz) in enumerate(TONES.items()):
        files[part] = folder / f"{part}.wav"
        write_tone(files[part], hertz, volume=0.1 + 0.1 * i)  # uneven exports must not matter
    result = {}
    for path in make_tracks("Test: song", files, folder / "out", "Someone", "My chorus", need_voices=False):
        sound = np.frombuffer(ffmpeg("-i", path, "-f", "f32le", "-"), np.float32).reshape(-1, 2)[RATE : 2 * RATE]
        spectrum = np.abs(np.fft.rfft(sound, axis=0)) * 2 / RATE
        result[path.stem.split(" - ")[1]] = {part: tuple(spectrum[hertz]) for part, hertz in TONES.items()}
    return result


def level(pair):
    return 20 * math.log10(max(math.hypot(*pair), 1e-9))


def pan(pair):
    return math.atan2(pair[1], pair[0]) / (math.pi / 4) - 1


def test_there_are_17_tracks(heard):
    assert len(heard) == 17


def test_names_and_tags_sort_the_tracks_by_kind(tmp_path, heard):
    assert {"Full-Mix", "Bari-Solo", "No-Tenor", "Lead-Predominant", "Bass-Left"} <= heard.keys()
    files = {part: tmp_path / f"{part}.wav" for part in PARTS}
    for part, hertz in TONES.items():
        write_tone(files[part], hertz, seconds=1)
    paths = make_tracks("Test", files, tmp_path / "out", "Someone", "My chorus", need_voices=False)
    path = next(p for p in paths if p.name == "Test - No-Bari.mp3")
    tags = ffmpeg("-i", path, "-f", "ffmetadata", "-").decode()
    assert "album=Bari Missing - My chorus" in tags and "artist=Someone" in tags and "genre=Barbershop" in tags


def test_full_mix(heard):
    mix = heard["Full-Mix"]
    assert [round(pan(mix[p]), 1) for p in PARTS] == [1, 0, -0.3, -1]
    assert [round(level(mix[p]) - level(mix["Lead"])) for p in PARTS] == [-4, 0, -3, -2]


@pytest.mark.parametrize("part", PARTS)
def test_part_sets(heard, part):
    others = [p for p in PARTS if p != part]
    solo, missing, front, left = (heard[name.format("Bari" if part == "Baritone" else part)] for name in ("{}-Solo", "No-{}", "{}-Predominant", "{}-Left"))
    assert abs(pan(solo[part])) < 0.05 and all(level(solo[p]) < level(solo[part]) - 50 for p in others)
    assert level(missing[part]) < min(level(missing[p]) for p in others) - 40
    assert abs(pan(front[part])) < 0.05 and all(level(front[p]) < level(front[part]) - 4.5 for p in others)
    assert pan(left[part]) < -0.95 and all(pan(left[p]) > 0.95 for p in others)


def test_the_phase_shift_keeps_pitch_level_and_time():
    t = np.arange(4 * RATE) / RATE
    sound = (sum(np.sin(2 * np.pi * 220 * k * t) / k for k in range(1, 20)) * ((t > 1) & (t < 3))).astype(np.float32)
    lead, bass = spread(sound, "Lead"), spread(sound, "Bass")
    assert np.array_equal(lead, spread(sound, "Lead")) and np.array_equal(sound, spread(sound, "Lead", 0))
    strength = lambda x: np.abs(np.fft.rfft(x))
    for x in (lead, bass):
        assert len(x) == len(sound) and np.allclose(strength(x)[880:12000:880], strength(sound)[880:12000:880], rtol=.03)
        assert np.abs(x[: int(.98 * RATE)]).max() < .1 * np.abs(x).max() > np.abs(x[int(3.02 * RATE):]).max()
    middle = slice(int(1.5 * RATE), int(2.5 * RATE))
    assert abs(np.corrcoef(lead[middle], bass[middle])[0, 1]) < .9


def test_rejects_parts_of_different_lengths(tmp_path):
    files = {part: tmp_path / f"{part}.wav" for part in PARTS}
    for part, path in files.items():
        write_tone(path, 300, seconds=8 if part == "Bass" else 3)
    with pytest.raises(ValueError, match="differ in length"):
        make_tracks("x", files, tmp_path / "out", need_voices=False)


def test_plain_guide_tones_are_refused(tmp_path):
    files = {part: tmp_path / f"{part}.wav" for part in PARTS}
    for part, hertz in TONES.items():
        write_tone(files[part], hertz)
    with pytest.raises(ValueError, match="Tenor has no singer in it"):
        make_tracks("x", files, tmp_path / "out")
    assert not (tmp_path / "out").exists()


def test_every_track_begins_with_the_pitch_pipe(tmp_path):
    files, pipe = {}, tmp_path / "pipe.wav"
    for part, hertz in TONES.items():
        files[part] = tmp_path / f"{part}.wav"
        late = 0.5 + (part != "Bass")  # the bass comes in first, a second before the others
        with wave.open(str(files[part]), "wb") as f:
            f.setparams((1, 2, RATE, 0, "NONE", ""))
            f.writeframes((np.concatenate([np.zeros(int(late * RATE)), 0.3 * np.sin(2 * np.pi * hertz * np.arange(int((4 - late) * RATE)) / RATE)]) * 32767).astype("<i2").tobytes())
    write_tone(pipe, 500, seconds=5)
    tracks = {p.stem.split(" - ")[1]: np.frombuffer(ffmpeg("-i", p, "-f", "f32le", "-"), np.float32).reshape(-1, 2) for p in make_tracks("x", files, tmp_path / "out", need_voices=False, pipe=pipe)}
    assert len(tracks) == 17
    for name, sound in tracks.items():
        blown, quiet, song = (sound[int(a * RATE):int(b * RATE)] for a, b in ((.5, 2), (2.6, 4.4), (5.7, 6.7)))
        tone = np.abs(np.fft.rfft(blown, axis=0))
        assert (tone.argmax(axis=0) == 750).all() and np.allclose(np.sqrt((blown**2).mean(0)), 0.1, atol=.01), name  # 500 Hz, centered, equally loud
        assert np.abs(quiet).max() < .01 and np.abs(song).max() > .1, name
        bass_first = np.abs(sound[int(4.6 * RATE):int(5.3 * RATE)]).max() > .05
        assert bass_first == (name not in ("Tenor-Solo", "Lead-Solo", "Bari-Solo", "No-Bass")), name


def test_parts_are_lined_up_by_where_the_song_starts(tmp_path):
    files, starts = {}, {}
    for i, (part, hertz) in enumerate(TONES.items()):
        sound = np.concatenate([np.zeros(i * RATE), 0.3 * np.sin(2 * np.pi * hertz * np.arange(RATE) / RATE), np.zeros(4 * (3 - i) * RATE)])
        files[part], starts[part] = tmp_path / f"{part}.wav", float(i)
        with wave.open(str(files[part]), "wb") as f:
            f.setparams((1, 2, RATE, 0, "NONE", ""))
            f.writeframes((sound * 32767).astype("<i2").tobytes())
    counts = []
    path = make_tracks("x", files, tmp_path / "out", need_voices=False, starts=starts, mixed=True, tell=counts.append)[0]
    sound = np.frombuffer(ffmpeg("-i", path, "-ac", 1, "-f", "f32le", "-"), np.float32)
    assert counts == list(range(1, 18))
    middle = np.abs(np.fft.rfft(sound[int(3.2 * RATE):int(3.8 * RATE)]))
    assert all(middle[round(hertz * .6)] > 100 for hertz in TONES.values()) and np.abs(sound[: int(2.9 * RATE)]).max() < .01


def test_every_track_says_which_song_it_belongs_to(tmp_path):
    files = {part: tmp_path / f"{part}.wav" for part in PARTS}
    for part, hertz in TONES.items(): write_tone(files[part], hertz, seconds=1)
    assert all(read_tags(p) == dict(title=p.stem, song="f" * 64) for p in make_tracks("Test", files, tmp_path / "out", need_voices=False, song="f" * 64))
