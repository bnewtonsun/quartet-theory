"""Finds where a song begins in the recording of one singer, and whether the recording keeps to the song all the way.

It compares the pitches of the song file with the overtones in the sound, so it needs no words and no loud first note."""
from fractions import Fraction

import numpy as np

RATE, HOP, SIZE = 11025, 110, 1024  # about 100 looks a second, each 93 ms long
STEP = HOP / RATE
WINDOW, REACH = 12.0, 1.0  # seconds of song to look at together, and how far they may be looked for
LATEST = 60  # seconds into the recording that the song may begin
CLOSE = .06  # seconds that a part of the song may be early or late
BETTER = .05  # how much better another place has to fit before it counts
MATCH = .7  # the share of the song in which the right note has to be the strongest


def overtones(sound, hertz):
    """How strongly each of these pitches sounds at each moment, compared with the others."""
    padded = np.pad(sound, SIZE // 2)
    frames = np.lib.stride_tricks.sliding_window_view(padded, SIZE)[::HOP]
    window, out = np.hanning(SIZE), []
    places = np.outer(hertz, np.arange(.5, 8.1, .5)) * 2 * SIZE / RATE  # zero padding doubles the detail
    signs = np.where(np.arange(places.shape[1]) % 2, 1.0, -1.0)  # sound between the overtones speaks against a pitch
    for i in range(0, len(frames), 2000):
        size = np.sqrt(np.abs(np.fft.rfft(frames[i:i + 2000] * window, 2 * SIZE)))
        near = np.rint(np.minimum(places, size.shape[1] - 1)).astype(int)
        out.append((size[:, near] @ signs) / (size.sum(axis=1, keepdims=True) + 1e-3 * SIZE))
    out = np.concatenate(out)
    return out - out.mean(axis=1, keepdims=True)


def fit(strength, wanted):
    """How well the wanted pitches fit when the song starts at each look. The last ones stand for a start before the recording."""
    size = 1 << (len(strength) + len(wanted)).bit_length()
    total = np.zeros(size)
    for i in range(strength.shape[1]):
        total += np.fft.irfft(np.fft.rfft(strength[:, i], size) * np.fft.rfft(wanted == i, size).conj(), size)
    return total / max(1, (wanted >= 0).sum())


def find_start(sound, notes, seconds, expected):
    """(seconds from the start of the recording to the first beat, what is wrong or None).

    `sound` has RATE samples a second. `notes` are one singer's, from a song file. `seconds` turns quarter notes into time.
    `expected` is where the song should begin. It is used as it is when the recording agrees."""
    pitches = sorted({semitone(n["pitch"]) for n in notes})
    if len(pitches) < 2: return expected, "has only one pitch, so its timing can't be checked"
    strength = overtones(sound, np.array([440 * 2 ** ((p - 57) / 12) for p in pitches]))
    wanted = np.full(int(seconds(max(Fraction(n["at"]) + Fraction(n["duration"]) for n in notes)) / STEP) + 1, -1)
    for n in notes:
        begin, end = seconds(Fraction(n["at"])), seconds(Fraction(n["at"]) + Fraction(n["duration"]))
        wanted[round(begin / STEP):round(end / STEP)] = pitches.index(semitone(n["pitch"]))
    found = int(np.argmax(fit(strength, wanted)[:min(len(strength), int(LATEST / STEP))]))
    start = expected if abs(found * STEP - expected) <= CLOSE else found * STEP
    at = np.flatnonzero(wanted >= 0) + round(start / STEP)
    inside = at < len(strength)
    right = strength[at[inside]].argmax(axis=1) == wanted[wanted >= 0][inside]
    share = right.sum() / len(at)
    if share < MATCH: return start, f"does not fit the notes of the song (only {share:.0%} of it)"
    near = np.arange(-int(REACH / STEP), int(REACH / STEP) + 1)
    width = int(WINDOW / STEP)
    for begin in range(0, max(1, len(wanted) - width // 2), width // 2):
        part = np.full(len(wanted), -1)
        part[begin:begin + width] = wanted[begin:begin + width]
        if len(set(part[part >= 0])) < 2: continue
        fits = fit(strength, part)[near + round(start / STEP)]
        close = np.abs(near * STEP) <= CLOSE
        if fits.max() > fits[close].max() * (1 + BETTER):
            off = abs(near[np.argmax(fits)]) * STEP
            return start, f"does not keep to the tempo of the song. It is about {off:.2f} seconds off near {begin * STEP + WINDOW / 2:.0f} seconds"
    return start, None


def semitone(name):
    """Semitones above C0."""
    return dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)[name[0]] + name.count("#") - name[1:].count("b") + 12 * int(name[-1])
