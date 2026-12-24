"""Counts the errors in a reader's MusicXML against the answer key.

Every true note is paired with at most one note that was read, by the cheapest overall pairing inside
matching measures. A note is right only if its pitch, start, length and voice are all right.
"""
import re, sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from fractions import Fraction as F

import numpy as np
from lxml import etree
from scipy.optimize import linear_sum_assignment

SEMITONE = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)


@dataclass
class Note:
    voice: str  # T, L, R or B
    start: F
    dur: F
    pitch: tuple  # (step, alter, octave)
    tie: bool
    lyric: str

    @property
    def midi(self):
        return 12 * (self.pitch[2] + 1) + SEMITONE[self.pitch[0]] + self.pitch[1]


def text(el, path, default=None):
    v = el.findtext(path)
    return v.strip() if v else default


def read(path):
    """A list of measures, each a list of Notes. Staves and voices are mapped to the four singers."""
    root = etree.parse(str(path)).getroot()
    bars = defaultdict(list)
    staff_base = 0
    for part in root.iter("part"):
        div, staves = F(1), 1
        for i, m in enumerate(part.findall("measure")):
            t = last = F(0)
            for el in m:
                if el.tag == "attributes":
                    div = F(text(el, "divisions", str(div)))
                    staves = max(staves, int(text(el, "staves", "1")))
                elif el.tag == "backup": t -= F(text(el, "duration")) / div
                elif el.tag == "forward": t += F(text(el, "duration")) / div
                elif el.tag == "note" and el.find("grace") is None:
                    d = F(text(el, "duration", "0")) / div
                    if el.find("chord") is None: last, t = t, t + d
                    p = el.find("pitch")
                    if p is None: continue
                    tie = any(x.get("type") == "start" for x in el.iter("tie", "tied"))
                    # homr writes ties as slurs between equal pitches, so accept those when resolved below
                    slur = any(x.get("type") == "start" for x in el.iter("slur"))
                    bars[i].append([staff_base + int(text(el, "staff", "1")), text(el, "voice", "1"), last, d,
                                    (p.findtext("step"), int(float(text(p, "alter", "0"))), int(p.findtext("octave"))),
                                    tie, "".join(x.text or "" for x in el.iter("text")), slur])
        staff_base += staves
    out = []
    for i in range(max(bars, default=-1) + 1):
        notes = []
        for staff in (1, 2):
            mine = [n for n in bars[i] if n[0] == staff]
            names = "TL" if staff == 1 else "RB"
            order = sorted({n[1] for n in mine}, key=lambda v: (len(v), v))
            at = defaultdict(list)
            for n in mine: at[n[2], n[1]].append(n)
            for (_, voice), group in at.items():
                group.sort(key=lambda n: -(12 * n[4][2] + SEMITONE[n[4][0]] + n[4][1]))
                for k, n in enumerate(group):
                    # two notes written as one chord are the upper and the lower singer
                    v = names[min(k, 1)] if len(group) > 1 else names[min(order.index(voice), 1)]
                    notes.append((Note(v, n[2], n[3], n[4], n[5], n[6]), n[7]))
        out.append(notes)
    for i, bar in enumerate(out):
        for n, slur in bar:
            if slur and not n.tie:
                after = [x for x, _ in bar if x.voice == n.voice and x.start > n.start]
                after = sorted(after, key=lambda x: x.start) or [x for x, _ in (out[i + 1] if i + 1 < len(out) else []) if x.voice == n.voice and x.start == 0]
                n.tie = bool(after) and after[0].pitch == n.pitch
    return [[n for n, _ in bar] for bar in out]


def pair(a, b):
    """Pair true notes `a` with read notes `b`: [(true or None, read or None)]"""
    if not a or not b: return [(x, None) for x in a] + [(None, y) for y in b]
    big = 9.0
    cost = np.full((len(a) + len(b), len(a) + len(b)), 0.0)
    for i, x in enumerate(a):
        for j, y in enumerate(b):
            c = (.2 if x.pitch[0] == y.pitch[0] and x.pitch[2] == y.pitch[2] else 1.0) * (x.pitch != y.pitch)
            c += .9 * (x.start != y.start) + .4 * (x.dur != y.dur) + .5 * (x.voice != y.voice)
            cost[i, j] = c if c < 1.95 else big
        cost[i, len(b):] = 1.0
    cost[len(a):, :len(b)] = 1.0
    rows, cols = linear_sum_assignment(cost)
    out = []
    for i, j in zip(rows, cols):
        if i < len(a) and j < len(b): out.append((a[i], b[j]))
        elif i < len(a): out.append((a[i], None))
        elif j < len(b): out.append((None, b[j]))
    return out


def align(truth, got):
    """Pair measures, allowing for ones that were missed or invented."""
    def sim(a, b):
        ka, kb = Counter((n.start, n.pitch[0]) for n in a), Counter((n.start, n.pitch[0]) for n in b)
        return 1 - 2 * sum((ka & kb).values()) / max(1, len(a) + len(b)) if a or b else 0
    n, m = len(truth), len(got)
    d = np.zeros((n + 1, m + 1))
    d[:, 0], d[0, :] = np.arange(n + 1) * .7, np.arange(m + 1) * .7
    s = [[sim(a, b) for b in got] for a in truth]
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i, j] = min(d[i-1, j-1] + s[i-1][j-1], d[i-1, j] + .7, d[i, j-1] + .7)
    out, i, j = [], n, m
    while i or j:
        if i and j and abs(d[i, j] - d[i-1, j-1] - s[i-1][j-1]) < 1e-9: i, j = i - 1, j - 1; out.append((truth[i], got[j]))
        elif i and abs(d[i, j] - d[i-1, j] - .7) < 1e-9: i -= 1; out.append((truth[i], []))
        else: j -= 1; out.append(([], got[j]))
    return out[::-1]


def plain(s):
    return re.sub(r"[^a-z']", "", (s or "").lower().replace("’", "'"))


def compare(truth, got):
    c = Counter()
    for a, b in align(truth, got):
        c["measures"] += bool(a)
        errors = 0
        for x, y in pair(a, b):
            if x is None: c["extra"] += 1; errors += 1; continue
            c["notes"] += 1
            c["ties"] += x.tie
            c["lyrics"] += bool(x.lyric)
            if y is None:
                c["missing"] += 1; errors += 1
                c["tie_errors"] += x.tie
                c["lyric_errors"] += bool(x.lyric)
                continue
            bad_pitch, bad_rhythm = x.pitch != y.pitch, x.start != y.start or x.dur != y.dur
            c["pitch"] += bad_pitch
            c["rhythm"] += bad_rhythm
            c["voice"] += x.voice != y.voice
            wrong = bad_pitch or bad_rhythm or x.voice != y.voice
            c["wrong"] += wrong
            errors += wrong
            c["tie_errors"] += x.tie != y.tie
            c["lyric_errors"] += plain(x.lyric) != plain(y.lyric)
        c["perfect_measures"] += bool(a) and not errors
    return c


def octave_corrected(got):
    """The same reading with the top staff an octave lower, for readers that ignore the 8 under the clef."""
    return [[Note(n.voice, n.start, n.dur, (*n.pitch[:2], n.pitch[2] - 1), n.tie, n.lyric) if n.voice in "TL" else n for n in bar] for bar in got]


def compare_files(truth, got):
    """Returns (counts, True if the top staff had to be moved down an octave)."""
    t, g = read(truth), read(got)
    top = lambda s: sorted(n.midi for bar in s for n in bar if n.voice in "TL")
    a, b = top(t), top(g)
    fix = bool(a and b) and b[len(b) // 2] - a[len(a) // 2] > 6
    return compare(t, octave_corrected(g) if fix else g), fix


def summary(c):
    n = max(1, c["notes"])
    pct = lambda x, of=n: f"{100 * x / max(1, of):.1f}%"
    return dict(notes=c["notes"], errors=pct(c["wrong"] + c["missing"] + c["extra"]), pitch=pct(c["pitch"]), rhythm=pct(c["rhythm"]),
                voice=pct(c["voice"]), missing=pct(c["missing"]), extra=pct(c["extra"]), ties=pct(c["tie_errors"], c["ties"]),
                lyrics=pct(c["lyric_errors"], c["lyrics"]), perfect_measures=pct(c["perfect_measures"], c["measures"]))


if __name__ == "__main__":
    counts, moved = compare_files(*sys.argv[1:3])
    print(summary(counts), "(top staff moved down an octave)" if moved else "")
