"""Mix four exported voice parts into the 17 standard barbershop learning tracks.

Usage: python learning_tracks.py "Song title" tenor.wav lead.wav baritone.wav bass.wav OUTPUT_FOLDER
"""
import argparse
import math
import re
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np

PARTS = ("Tenor", "Lead", "Baritone", "Bass")
RATE = 44100

# Pan runs from -1 (left) through 0 (center) to 1 (right).
FULL_MIX = {
    "Tenor": {"db": -4.0, "pan": 1.0},
    "Lead": {"db": 0.0, "pan": 0.0},
    "Baritone": {"db": -3.0, "pan": -0.3},
    "Bass": {"db": -2.0, "pan": -1.0},
}
MARK = "QUARTET_THEORY_SONG"  # the tag that says which song a track belongs to, for library.py
SHORT = {"Baritone": "Bari"}  # in the names of the tracks
PREDOMINANT_CUT_DB = -5.0
COMPRESSOR = "acompressor=threshold=-20dB:ratio=3:attack=10:release=200"
PEAK_DB = -1.0
PIPE, PIPE_FADE, PIPE_LEVEL = 2.5, 0.3, 0.1  # seconds, seconds, and loudness in each channel (RMS), the same in all tracks
BREATH = 2.0  # seconds from the end of the pitch pipe to the first sound of the singers: a moment to find the note, and a breath
SPREAD, BAND = 0.025, 120  # seconds and Hz: each band of a voice is moved by its own fixed time within SPREAD. 0 turns it off
MAX_LENGTH_GAP = 2.0  # seconds; a larger gap suggests a stem from another song or export
GUIDE = 1e-4  # Synthesizer V exports a plain tone for a track without a voice, with a share of 2e-9 above 2 kHz. Voices had 3e-2 or more
NO_SINGER = "has no singer in it. Pick a voice for that track in Synthesizer V and export it again."


def recipes():
    """Name of each track, and the level and position of every part heard in it."""
    result = {"Full-Mix": FULL_MIX}
    for part in PARTS:
        short = SHORT.get(part, part)
        others = {name: FULL_MIX[name] for name in PARTS if name != part}
        full = {"db": 0.0, "pan": 0.0}
        result[f"{short}-Solo"] = {part: full}
        result[f"No-{short}"] = others
        front = {name: {"db": place["db"] + PREDOMINANT_CUT_DB, "pan": place["pan"]} for name, place in others.items()}
        if part != "Lead":  # the lead gives up the center and takes the empty place
            front["Lead"]["pan"] = FULL_MIX[part]["pan"]
        result[f"{short}-Predominant"] = {**front, part: full}
        result[f"{short}-Left"] = {
            **{name: {"db": place["db"], "pan": 1.0} for name, place in others.items()},
            part: {"db": 0.0, "pan": -1.0},
        }
    return result


def ffmpeg(*args, data=None):
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", *map(str, args)]
    # Without this, Windows opens a black window for each file when the app itself has none.
    done = subprocess.run(command, input=data, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if done.returncode:
        raise RuntimeError(done.stderr.decode(errors="replace").strip())
    return done.stdout


def load_stem(path, compressor=COMPRESSOR):
    """Read one part as mono, even out its loudness, and set it to a common level."""
    raw = ffmpeg("-i", path, "-af", compressor, "-ac", 1, "-ar", RATE, "-f", "f32le", "-")
    sound = np.frombuffer(raw, np.float32)
    singing = sound[np.abs(sound) > 0.001]
    if not singing.size:
        raise ValueError(f"{path} is silent")
    return sound * (0.1 / math.sqrt(float(np.mean(singing**2))))


def spread(sound, part, width=None):
    """Shift the phase of every overtone by a fixed amount that differs between the parts. Pitch and level stay the same.

    Voices tuned and timed exactly alike add up to one stiff, synthetic sound. This loosens it without detuning them."""
    width = SPREAD if width is None else width
    if not width: return sound
    size = 2 ** math.ceil(math.log2(len(sound) + RATE))  # a second of silence, so that nothing wraps around
    hertz = np.fft.rfftfreq(size, 1 / RATE)
    knots = np.arange(0, RATE / 2 + 2 * BAND, BAND)
    delays = np.random.default_rng(sum(map(ord, part))).uniform(-width / 2, width / 2, len(knots))
    phase = -2 * np.pi * np.cumsum(np.interp(hertz, knots, delays)) * RATE / size
    return np.fft.irfft(np.fft.rfft(sound, size) * np.exp(1j * phase), size)[: len(sound)].astype(np.float32)


def has_voice(sound):
    """Whether a recording holds a singer and not the plain guide tone."""
    size = 4096
    power = sum(np.abs(np.fft.rfft(sound[i:i + size] * np.hanning(size))) ** 2 for i in range(0, max(1, len(sound) - size), size))
    return power[int(2000 * size / RATE):].sum() > GUIDE * power.sum()


def mix(stems, recipe):
    out = np.zeros((max(len(s) for s in stems.values()), 2), np.float32)
    for part, place in recipe.items():
        gain, angle = 10 ** (place["db"] / 20), (place["pan"] + 1) * math.pi / 4
        for side, share in enumerate((math.cos(angle), math.sin(angle))):
            out[: len(stems[part]), side] += stems[part] * gain * share
    return out * (10 ** (PEAK_DB / 20) / np.abs(out).max())


def load_pipe(path):
    """The start of a pitch pipe recording, in both channels alike, with a soft end."""
    sound = np.frombuffer(ffmpeg("-i", path, "-t", PIPE, "-ac", 1, "-ar", RATE, "-f", "f32le", "-"), np.float32).copy()
    if not sound.size or not np.abs(sound).max(): raise ValueError("The pitch pipe is silent")
    sound *= PIPE_LEVEL / math.sqrt(float(np.mean(sound**2)))
    sound *= min(1, 10 ** (PEAK_DB / 20) / np.abs(sound).max())
    end = min(len(sound), round(PIPE_FADE * RATE))
    sound[-end:] *= np.linspace(1, 0, end, dtype=np.float32)
    return np.stack([sound, sound], axis=1)


def first_sound(stems):
    """The sample at which the first of the singers is heard."""
    heard = [np.flatnonzero(np.abs(sound) > 0.01) for sound in stems.values()]
    return min(int(at[0]) for at in heard if at.size)


def file_name(title):
    """A title as Windows, macOS and Linux all accept it in a file name."""
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", title).strip(" .")[:80] or "Song"


def make_tracks(title, files, folder, artist="", collection="", need_voices=True, starts=None, mixed=False, pipe=None, tell=lambda count: None, song=""):
    """`files` maps each part name to its audio file. Returns the paths written.

    Each kind of track gets an album of its own, such as "Bari Solo - <collection>", so that a player keeps it together.
    `starts` says at which second the song begins in each file. Without it, the files have to begin together and be about equally long.
    `mixed` files come from a project, where every voice has its loudness and its phase shift already.
    `pipe` is a recording of the key note on a pitch pipe. Every track then begins with it, before the singers take their breath. `tell` hears how many are done.
    `song` goes into the tags, so that the app finds the tracks of a song again."""
    stems = {part: load_stem(files[part], "anull" if mixed else COMPRESSOR) for part in PARTS}
    for part, sound in stems.items():
        if need_voices and not has_voice(sound):
            raise ValueError(f"{part} {NO_SINGER}")
    if starts:
        latest = max(starts.values())
        stems = {part: np.pad(sound, (round((latest - starts[part]) * RATE), 0)) for part, sound in stems.items()}
    lengths = [len(s) / RATE for s in stems.values()]
    if not starts and max(lengths) - min(lengths) > MAX_LENGTH_GAP:
        raise ValueError("The parts differ in length: " + ", ".join(f"{p} {n:.1f} s" for p, n in zip(PARTS, lengths)))
    blended = {part: spread(sound, part, 0 if mixed else None) for part, sound in stems.items()}
    opening = np.zeros((0, 2), np.float32)
    if pipe:  # the same for all tracks, also where the first singer is missing, so that they still line up
        begin, quiet = first_sound(stems), round(BREATH * RATE)
        stems, blended = ({part: np.pad(sound, (max(0, quiet - begin), 0))[max(0, begin - quiet):] for part, sound in group.items()} for group in (stems, blended))
        opening = load_pipe(pipe)
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for number, (name, recipe) in enumerate(recipes().items(), 1):
        kind = f"{name[3:]} Missing" if name.startswith("No-") else name.replace("-", " ")
        tags = dict(title=f"{title} - {name}", album=f"{kind} - {collection or title}", artist=artist, genre="Barbershop", track=f"{number}/17", **{MARK: song})
        path = folder / f"{file_name(title)} - {name}.mp3"
        ffmpeg("-f", "f32le", "-ar", RATE, "-ac", 2, "-i", "-", "-b:a", "192k", "-joint_stereo", 0,
               *(x for key, value in tags.items() if value for x in ("-metadata", f"{key}={value}")),
               path, data=np.concatenate([opening, mix(blended if len(recipe) > 1 else stems, recipe)]).astype("<f4").tobytes())
        paths.append(path)
        tell(number)
    return paths


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Mix four voice parts into 17 learning tracks.")
    parser.add_argument("title")
    for name in PARTS:
        parser.add_argument(name.lower())
    parser.add_argument("folder")
    parser.add_argument("--artist", default="", help="the artist in the tags of every track")
    parser.add_argument("--collection", default="", help="ends the album names, such as the name of your chorus")
    args = parser.parse_args()
    try:
        for written in make_tracks(args.title, {p: getattr(args, p.lower()) for p in PARTS}, args.folder, args.artist, args.collection):
            print(written)
    except ValueError as why:
        raise SystemExit(f"Nothing was written. {why}")
