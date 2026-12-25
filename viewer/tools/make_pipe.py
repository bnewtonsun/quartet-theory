"""Makes viewer/assets/pipe from recordings of a pitch pipe: one file for each note, named by MIDI number, such as 64.mp3.
Trims the silence, fades both ends, corrects the tuning to A = 440 and makes all notes equally loud. Also takes out rumble and
everything above 10 kHz: the phone recorder's HE-AAC files hold made-up tones there, which whined. Needs ffmpeg and numpy.
Usage: python make_pipe.py <folder with 64.wav, 65.wav ...>"""
import math, pathlib, re, subprocess, sys
import numpy as np

RATE, OUT = 44100, pathlib.Path(__file__).parent.parent / "assets/pipe"


def sound(file):
    return np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", file, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout, np.float32)


def cents_off(samples, midi):
    """How far the recording is from the note, up to two half steps, from the time after which the sound repeats."""
    window = samples[len(samples) // 3:][:RATE].astype(float)
    spectrum = np.fft.rfft(window - window.mean(), 2 * len(window))
    same = np.fft.irfft(abs(spectrum) ** 2)[:len(window)] / np.arange(len(window), 0, -1)
    period = RATE / (440 * 2 ** ((midi - 69) / 12))
    low, high = int(period / 1.13), int(period * 1.13) + 1
    at = low + int(np.argmax(same[low:high]))
    # Many periods later, the same error in samples is a much smaller error in pitch.
    exact = float(at)
    for many in (4, 16, 64):
        middle, room = exact * many, max(2, round(exact * many * 0.4 / many))
        start = round(middle) - room
        near = start + int(np.argmax(same[start:start + 2 * room + 1]))
        a, b, c = same[near - 1:near + 2]
        exact = (near + (a - c) / (2 * (a - 2 * b + c))) / many
    return 1200 * math.log2(period / exact)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.mp3"): old.unlink()
    for file in sorted(f for f in pathlib.Path(sys.argv[1]).iterdir() if re.fullmatch(r"\d+", f.stem)):
        midi, samples = int(file.stem), sound(file)
        off = cents_off(samples, midi)
        level = 20 * math.log10(0.1 / float(np.sqrt((samples ** 2).mean())))
        made = OUT / f"{midi}.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", file, "-ac", "1", "-af", f"aresample={RATE},highpass=f=150:p=2,aresample=20000:filter_size=128,aresample={RATE}:filter_size=128,silenceremove=start_periods=1:start_threshold=-40dB,afade=d=0.01,areverse,silenceremove=start_periods=1:start_threshold=-40dB,afade=d=0.08,areverse,asetrate={RATE * 2 ** (-off / 1200):.3f},aresample={RATE},volume={level:.1f}dB,alimiter=limit=0.9",
                        "-t", "5", "-b:a", "128k", "-map_metadata", "-1", made], check=True)
        print(midi, f"was {off:+.0f} cents, now {cents_off(sound(made), midi):+.1f}")
