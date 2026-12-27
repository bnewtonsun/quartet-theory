"""Corrects the lengths in a line that does not add up, from where its notes stand on the page.

Notes that sound together are printed one above the other, so the lines that do fill the measure tell when each note of
the odd one begins. homr often gives one singer a triplet that belongs to the other singer on the staff. Only the meter
and the page are used, never the harmony. A solid notehead stays solid and a hollow one hollow."""
from fractions import Fraction as F
from itertools import groupby
from statistics import median

from locate import span, stray
from score import TYPES, VOICES, written

NAMES = {name: length for length, name in TYPES.items()}
SAME, APART = .55, 1.5  # in staff spaces: nearer is the same moment, farther is another one, and between them it can't be told


def strikes(bar, voice): return [list(g) for _, g in groupby(bar.line(voice), key=lambda n: n.start)]


def choices(note):
    """{length: how far it is from what homr read}. The lengths that this notehead or rest can also have."""
    was = written(note.dur)
    if not was: return {note.dur: 0}
    base, dots, triplet = was
    out = {}
    for length, name in TYPES.items():
        steps = abs(list(NAMES).index(name) - list(NAMES).index(base))
        if steps > 1 or steps and max(length, NAMES[base]) > 1: continue  # one flag or beam more or less, but no other notehead
        for d in (0, 1):
            for t in (False, True):
                if d and t: continue
                out[length * (F(3, 2) if d else 1) * (F(2, 3) if t else 1)] = 2 * steps + 2 * (d != dots) + (t != triplet)
    for length, _ in note.other_durations:
        if not max(note.dur, NAMES[base]) <= 1 < length: out[length] = min(out.get(length, 9), 1)  # specks make a solid head look hollow, not the other way round
    out[note.dur] = 0
    return out


def solve(line, spots, known, length, gap):
    """[(cost, lengths)] of the ways to fill the measure that agree with the known moments, the cheapest first."""
    options = [sorted(choices(s[0]).items(), key=lambda c: c[1]) for s in line]
    def fits(i, t):
        x, exact = spots[i]
        for other, when in known:
            d = (x - other) / gap
            if exact and abs(d) <= SAME and t != when: return False
            if d > APART + (not exact) and t <= when or d < -APART - (not exact) and t >= when: return False
        return True
    found = []
    def go(i, t, cost, lengths):
        if len(found) > 400: return
        if i == len(line):
            if t == length: found.append((cost, lengths))
            return
        if t >= length or not fits(i, t): return
        for d, c in options[i]:
            if t + d <= length: go(i + 1, t + d, cost + c, (*lengths, d))
    go(0, F(0), 0, ())
    return sorted(found, key=lambda f: f[0])


def repair(bars, staves, heads, systems):
    """Correct the lines of one page that do not fill their measure where the page leaves one answer."""
    pairs = list(zip(staves[::2], staves[1::2]))
    for i, (bar, k) in enumerate(zip(bars, systems)):
        if k >= len(pairs): continue
        lines = {v: strikes(bar, v) for v in VOICES}
        full = {v for v in VOICES if lines[v] and sum(s[0].dur for s in lines[v]) == bar.length}
        if not full or len(full) == len(VOICES): continue
        gap = median((p[2] - p[1]) / 4 for p in pairs[k][0])
        near = {j: x for j in (i, i + 1) if j < len(bars) and systems[j] == k
                and (x := [n.x for v in VOICES if j != i or v in full for n in bars[j].line(v) if n.pitch and n.located])}
        if i not in near: continue
        known = []
        for v in full:
            t = F(0)
            for s in lines[v]:
                if s[0].pitch and s[0].located: known.append((s[0].x, t))
                t += s[0].dur
        lost = [(n.x, n.start) for v in full for n in bar.line(v) if n.pitch and not n.located and n.x is not None]
        if any(t != u and abs(x - y) <= SAME * gap for x, t in known + lost for y, u in known): continue  # they contradict each other
        for v in VOICES:
            if v in full or not lines[v]: continue
            which = 0 if v in "TL" else 1
            spots = stray([s[0] for s in lines[v]], heads, pairs[k][which], which, gap, span(near, i, gap))
            found = spots and solve(lines[v], spots, known, bar.length, gap)
            if not found or len(found) > 1 and found[0][0] == found[1][0]: continue
            t = F(0)
            for strike, d, (x, exact) in zip(lines[v], found[0][1], spots):
                for n in strike:
                    if n.dur != d:
                        n.other_durations = [(n.dur, .4)]
                        n.rhythm_conf = .9 if len(found) == 1 else .6  # reported when other lengths would fit too
                    n.start, n.dur = t, d
                    if exact and n.pitch: n.x = x
                t += d
