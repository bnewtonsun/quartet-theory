"""Finds which moment of a song is heard at each moment of a recording, so that the app can light the music while a learning track plays.

It compares the notes of the song with the sound, by pitch class. A recording that keeps to the tempo of the song gets one straight line,
wherever the singing begins in it. Any other, such as a track that people sang, is followed step by step, also in another key."""
import json

import numpy as np

from learning_tracks import ffmpeg

RATE, HOP, SIZE = 11025, 256, 2048  # a look every 23 ms, each 186 ms long
STEP = HOP / RATE
LOW, HIGH = 75, 2100  # Hz: from a low bass note to the overtones that still tell pitches apart
EVEN, REACH, CLOSE = 12.0, 0.6, 0.07  # seconds: the parts of a song that have to agree on one line, how far they are looked for, and how far off they may be
STRAIGHT = 0.05  # how much better a part may fit elsewhere and still count as being on the line
COARSE = 3  # looks that are taken together to go step by step, about 70 ms
RATES = np.geomspace(0.6, 1.7, 53)  # how much slower or faster than the song a recording may be as a whole
BEND, HOLD = 0.12, 0.3  # what it costs to be at another speed for a moment, or to stay on a note
SURE = 0.6  # how well the notes have to fit. The right song had 0.75 or more in tests, and another one 0.51 or less
LONGEST = 1200  # seconds of a recording that are looked at


def classes(sound):
    """How strongly each of the 12 pitch classes sounds at each look, without what they have in common."""
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, SIZE // 2), SIZE)[::HOP]
    hertz = np.fft.rfftfreq(SIZE * 2, 1 / RATE)
    use = np.flatnonzero((hertz > LOW) & (hertz < HIGH))
    place = 12 * np.log2(hertz[use] / 440) + 69
    near = np.rint(place).astype(int)
    share = np.zeros((len(use), 12))
    share[np.arange(len(use)), near % 12] = np.maximum(0, 1 - 1.6 * np.abs(place - near))
    share /= share.sum(axis=0)
    window, out, loud = np.hanning(SIZE), [], []
    for i in range(0, len(frames), 2000):
        size = np.abs(np.fft.rfft(frames[i:i + 2000] * window, SIZE * 2))[:, use]
        out.append(np.sqrt(size) @ share)
        loud.append(size.sum(axis=1))
    loud = np.concatenate(loud)
    return level(np.concatenate(out)) * (loud > 0.02 * np.percentile(loud, 90))[:, None]


def level(rows):
    rows = rows - rows.mean(axis=1, keepdims=True)
    return rows / np.maximum(np.linalg.norm(rows, axis=1, keepdims=True), 1e-9)


def expected(notes, step=STEP):
    """What `classes` should give for the notes, with the overtones of each."""
    out = np.zeros((int(max(n["start"] + n["length"] for n in notes) / step) + 1, 12))
    for n in notes:
        begin, end = round(n["start"] / step), max(round((n["start"] + n["length"]) / step), round(n["start"] / step) + 1)
        for up, share in ((0, 1.0), (7, 0.35), (4, 0.15)): out[begin:end, (n["midi"] + up) % 12] += share
    return level(np.sqrt(out)) * (out.sum(axis=1) > 0)[:, None]


def slide(heard, wanted):
    """How well `wanted` fits when it begins at each look. The last ones stand for a beginning before the recording."""
    size = 1 << (len(heard) + len(wanted)).bit_length()
    return np.fft.irfft((np.fft.rfft(heard, size, axis=0) * np.fft.rfft(wanted, size, axis=0).conj()).sum(axis=1), size) / max(1, (wanted != 0).any(axis=1).sum())


def straight(heard, wanted):
    """The look at which the song begins, when the recording keeps to its tempo from there to the end. Otherwise None."""
    begin = int(np.argmax(slide(heard, wanted)[:len(heard)]))
    near, width = np.arange(-int(REACH / STEP), int(REACH / STEP) + 1), int(EVEN / STEP)
    for i in range(0, max(1, len(wanted) - width // 2), width // 2):
        part = np.zeros_like(wanted)
        part[i:i + width] = wanted[i:i + width]
        if not part.any(): continue
        fits = slide(heard, part)[near + begin]
        if fits.max() > fits[np.abs(near) * STEP <= CLOSE].max() + STRAIGHT: return None
    return begin


def rougher(rows):
    rows = rows[:len(rows) // COARSE * COARSE].reshape(-1, COARSE, 12).mean(axis=1)
    return rows / np.maximum(np.linalg.norm(rows, axis=1, keepdims=True), 0.3)


def walk(heard, wanted):
    """For each look at the song, the look at the recording. The recording may begin earlier and end later."""
    far, count = 1e9, len(wanted)
    cost = 1 - heard.astype(np.float32) @ wanted.T.astype(np.float32)
    before, now = np.full(count, far), np.full(count, far)
    came = np.zeros((len(heard), count), np.int8)
    last = np.full(len(heard), far)
    for t in range(len(heard)):
        ways = np.full((4, count), far)
        ways[0, 1:] = now[:-1]
        ways[1, 2:] = now[:-2] + BEND + cost[t, 1:-1]
        ways[2, 1:] = before[:-1] + BEND + (cost[t - 1, 1:] if t else 0)
        ways[3] = now + HOLD
        came[t] = ways.argmin(axis=0)
        new = ways.min(axis=0) + cost[t]
        if new[0] > cost[t, 0]: new[0], came[t, 0] = cost[t, 0], -1
        before, now, last[t] = now, new, new[-1]
    t, s, out = int(last.argmin()), count - 1, np.zeros(count, int)
    while True:
        out[s] = t
        way = came[t, s]
        if way < 0 or t <= 0 or s <= 0: break
        if way == 1: out[s - 1] = t
        t, s = t - (2 if way == 2 else 1), s - (0 if way == 3 else 2 if way == 1 else 1)
    return np.maximum.accumulate(out)


def follow(sound, notes):
    """(pairs of a second in the song and the second in the recording, how well it fits). `sound` has RATE samples a second."""
    heard, wanted = classes(sound), expected(notes)
    begin = straight(heard, wanted)
    if begin is not None:
        sure = fit(heard, wanted, np.arange(len(wanted)) + begin)
        if sure >= SURE: return [(0.0, begin * STEP), (len(wanted) * STEP, (begin + len(wanted)) * STEP)], sure
    rough, best = rougher(heard), (-1, 0, 1.0)
    for rate in RATES:
        line = expected([{**n, "start": n["start"] * rate, "length": n["length"] * rate} for n in notes], STEP * COARSE)
        for up in range(12):
            here = slide(rough, np.roll(line, up, axis=1))[:len(rough)].max() * (1 if up else 1.02)
            if here > best[0]: best = here, up, rate
    _, up, rate = best
    line = np.roll(expected([{**n, "start": n["start"] * rate, "length": n["length"] * rate} for n in notes], STEP * COARSE), up, axis=1)
    path, step = walk(rough, line), STEP * COARSE
    return [(i * step / rate, (path[i] + .5) * step) for i in range(0, len(path), 4)] + [((len(path) - 1) * step / rate, (path[-1] + .5) * step)], fit(rough, line, path)


def fit(heard, wanted, path):
    """1 when the sound has just the notes of the song all along the path. Another song in the same key can still reach 0.5."""
    inside = (path >= 0) & (path < len(heard)) & wanted.any(axis=1)
    if not inside.any(): return 0.0
    here = heard[path[inside]]
    return float((here * wanted[inside]).sum() / max(1, wanted.any(axis=1).sum()))


def read_notes(body):
    """The notes in a request. Raises ValueError when they can't be used."""
    try:
        notes = [dict(voice=str(n["voice"]), midi=int(n["midi"]), start=float(n["start"]), length=float(n["length"])) for n in json.loads(body)["notes"]]
    except (ValueError, TypeError, KeyError): raise ValueError("The notes cannot be read.")
    if not notes or not all(0 <= n["midi"] < 128 and n["start"] >= 0 and 0 < n["length"] and n["start"] + n["length"] <= LONGEST for n in notes): raise ValueError("The notes cannot be used.")
    return notes


def follow_track(path, notes, singer=None, kind="other"):
    """The pairs for a learning track, or None when the notes of the song are not in it. What the track is says whose notes to listen for."""
    raw = ffmpeg("-i", path, "-t", LONGEST, "-vn", "-ac", 1, "-ar", RATE, "-f", "f32le", "-")
    sound = np.frombuffer(raw, np.float32)
    if len(sound) < SIZE or not np.abs(sound).max(): return None
    alone, others = [n for n in notes if n["voice"] == singer], [n for n in notes if n["voice"] != singer]
    tries = [alone, notes] if kind == "solo" else [others, notes] if kind == "missing" else [notes, alone]
    for some in tries:
        if not some: continue
        pairs, sure = follow(sound, some)
        if sure >= SURE: return pairs
    return None
