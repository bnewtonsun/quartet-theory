"""Makes songs that nobody would think of, and requires that each can be sung. Slight problems count here too.

Usage: python vocals/test_random_songs.py [first number] [how many]    prints the numbers of songs that fail, with the problems"""
import json
import random
import sys
import tempfile
from pathlib import Path

import pytest

from build_song import make
from test_build_song import LINES, write_project
import validate

UNIT, FULL = 12, 48  # parts of a quarter note, and of a measure
LENGTHS = (48, 36, 24, 24, 18, 16, 12, 12, 12, 12, 9, 8, 8, 6, 6, 6, 4, 3)
WORDS = ("love", "peace", "oh", "I", "the", "stand ing", "un der stand ing", "har mo ny", "strengths", "ev er", "cry", "a", "our", "xqzt", "glo ry", "night", "and", "what's", "'bout", "sing", "Oo", "try", "fire", "no", "her", "wan na", "d", "dm", "m", "hmm", "sh")
MARKS = ("breath", "staccato", "fermata", "accent", "slide")


def rhythm(r):
    """Lengths that fill a measure, some of them rests."""
    out, left = [], FULL
    while left:
        length = r.choice([x for x in LENGTHS if x == left or x <= left - 3] or [left])
        out.append(f"r{length}" if r.random() < .12 else str(length))
        left -= length
    return out


def alter(r, line):
    """The rhythm of another singer, with a few notes held longer, split or left out. Singers mostly move together."""
    out = list(line)
    for _ in range(r.choice((0, 0, 1, 1, 2))):
        i = r.randrange(len(out))
        length, rest = int(out[i].strip("r")), out[i].startswith("r")
        what = r.random()
        if what < .4 and i + 1 < len(out): out[i:i + 2] = [str(length + int(out[i + 1].strip("r")))]
        elif what < .7 and length % 2 == 0 and length > 6: out[i:i + 1] = [str(length // 2)] * 2
        else: out[i] = str(length) if rest else f"r{length}"
    return out


def song_of(number):
    """(bars, settings, signs) of the song with this number, always the same."""
    r = random.Random(number)
    count, bars = r.randint(2, 6), {v: [] for v in LINES}
    worded = {v: v == "L" or r.random() < .4 for v in LINES}
    marked, waiting = r.choice((0, .05, .25)), {v: [] for v in LINES}
    verses = r.random() < .3
    for _ in range(count):
        lead = rhythm(r)
        shared = {}  # a mark mostly stands in all parts
        for v in LINES:
            line = lead if v == "L" else alter(r, lead) if r.random() < .8 else rhythm(r)
            if r.random() < .04: line = line[:-1] or line  # a length that was misread
            tokens, at = [], 0
            for token in line:
                length = int(token.strip("r"))
                if not token.startswith("r"):
                    if worded[v] and r.random() < .8:
                        if not waiting[v]:
                            parts = r.choice(WORDS).split()
                            waiting[v] = [f"{p}/{k}" if len(parts) > 1 else p for p, k in zip(parts, ["begin", *["middle"] * (len(parts) - 2), "end"])]
                        token += f":{waiting[v].pop(0)}"
                        if verses and "/" not in token: token += "|" + r.choice([w for w in WORDS if " " not in w])
                    for mark in MARKS:
                        if shared.setdefault((at + length, mark), r.random() < marked / 2) and r.random() < .8 or r.random() < marked / 6: token += f"/{mark}"
                    if r.random() < .15: token += "/tie"
                    if r.random() < .15: token += "/high"
                    if length % 2 == 0 and r.random() < .03: token += "/under"
                tokens.append(token)
                at += length
            bars[v].append(" ".join(tokens))
    signs = {}
    if count > 2 and r.random() < .3: signs = {count - 1: ("", '<barline location="right"><repeat direction="backward"/></barline>')}
    if r.random() < .4:
        words = r.choice(("rit.", "Slowly", "freely", "a tempo", "Fast"))
        at = r.randint(1, count)
        signs[at] = (f"<direction><direction-type><words>{words}</words></direction-type></direction>", signs.get(at, ("", ""))[1])
    settings = r.choice((None, dict(speed=r.choice((40, 90, 160, 280))), dict(speed=r.choice((60, 120)), breath=r.choice((0, .1, .8)), fermata=r.choice((1, 3)))))
    return bars, settings, signs


def problems_of(number, folder):
    write_project(folder, *song_of(number), unit=UNIT)
    (folder / "song.json").write_text(json.dumps(make(folder)[0]), encoding="utf-8")
    return validate.check(folder, folder / "song.json")


@pytest.mark.parametrize("start", range(0, 400, 100))
def test_every_random_song_can_be_sung(start, tmp_path):
    assert {n: found for n in range(start, start + 100) if (found := problems_of(n, tmp_path / "project"))} == {}


if __name__ == "__main__":
    first, many = (int(x) for x in (sys.argv[1:] + ["0", "1000"][len(sys.argv) - 1:])[:2])
    failed = 0
    with tempfile.TemporaryDirectory() as tmp:
        for number in range(first, first + many):
            try: found = problems_of(number, Path(tmp) / "project")
            except Exception as e: found = [f"{type(e).__name__}: {e}"]
            if found:
                failed += 1
                print(number, *found[:3], sep="\n    ")
    sys.exit(f"{failed} of {many} songs failed" if failed else 0)
