"""Finds the curves on a page and tells which notes each one joins. homr sees at most one curve at a note, and often only its start.

A curve between two neighboring notes of the same pitch is a tie. Every other curve is a slur, also when a tie lies under it."""
import ctypes
from dataclasses import dataclass
from itertools import groupby

import cv2
import numpy as np
import pypdfium2 as pdfium

from lyrics import edges


@dataclass
class Curve:
    x0: float  # the left tip
    y0: float
    x1: float  # the right tip
    y1: float
    up: bool  # bends up, away from what is below it


def points(path):
    """[(kind of segment, x, y)] of one shape in a PDF, in the page's own units."""
    turn, out = path.get_matrix(), []
    for i in range(pdfium.raw.FPDFPath_CountSegments(path)):
        part, x, y = pdfium.raw.FPDFPath_GetPathSegment(path, i), ctypes.c_float(), ctypes.c_float()
        pdfium.raw.FPDFPathSegment_GetPoint(part, x, y)
        out.append((pdfium.raw.FPDFPathSegment_GetType(part), *turn.on_point(x.value, y.value)))
    return out


def from_pdf(page, scale):
    """The curves that a PDF made by an engraving program holds as shapes: thin crescents, drawn from tip to tip and back."""
    tall, out = page.get_height(), []
    for path in page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_PATH], max_depth=4):
        if not 7 <= pdfium.raw.FPDFPath_CountSegments(path) <= 10: continue
        shape = points(path)
        kinds = [k for k, _, _ in shape]
        if kinds[0] != pdfium.raw.FPDF_SEGMENT_MOVETO or kinds[1:4] != [pdfium.raw.FPDF_SEGMENT_BEZIERTO] * 3 or kinds.count(pdfium.raw.FPDF_SEGMENT_BEZIERTO) != 6: continue
        at = [(x * scale, (tall - y) * scale) for _, x, y in shape]
        there, back = at[:4], at[-4:] if kinds[-1] == pdfium.raw.FPDF_SEGMENT_BEZIERTO else at[-5:-1]
        if there[0][0] > there[3][0]: there = there[::-1]
        (x0, y0), (a, b), (c, d), (x1, y1) = there
        if x1 - x0 < 8 or abs(y1 - y0) > x1 - x0 or not x0 - 2 <= min(a, c) <= max(a, c) <= x1 + 2: continue
        bend = (b + d - y0 - y1) / 2
        thick = abs(sum(y for _, y in back) - sum(y for _, y in there)) / 2
        if abs(bend) < 2 or thick > .6 * abs(bend) + 3: continue
        curve = Curve(x0, y0, x1, y1, bend < 0)
        if curve not in out: out.append(curve)
    return out


def threads(ink, thin):
    """Thin strokes, followed from column to column of the page: [array of (x, y)]."""
    edge = np.diff(np.pad(ink.astype(np.int8), ((1, 1), (0, 0))), axis=0)
    live, done = [], []
    for x in range(ink.shape[1]):
        first, last = np.flatnonzero(edge[:, x] == 1), np.flatnonzero(edge[:, x] == -1)
        middle = ((first + last - 1) / 2)[last - first <= thin]
        used, going = set(), []
        for t in live:
            slope = (t[-1][1] - t[-6][1]) / (t[-1][0] - t[-6][0]) if len(t) > 5 else 0
            y = t[-1][1] + slope * (x - t[-1][0])
            at = np.searchsorted(middle, y)
            near = [k for k in (at - 1, at) if 0 <= k < len(middle) and k not in used and abs(middle[k] - y) <= 1.6]
            if near:
                k = min(near, key=lambda k: abs(middle[k] - y))
                used.add(k)
                t.append((x, middle[k]))
            (going if near or x - t[-1][0] <= 2 else done).append(t)
        live = going + [[(x, y)] for k, y in enumerate(middle) if k not in used]
    return [np.array(t) for t in done + live if len(t) > 5]


def bow(thread, gap):
    """The curve that a thread follows, or None where it is straight or crooked."""
    x, y = thread[:, 0], thread[:, 1]
    wide = x[-1] - x[0]
    a, b, c = np.polyfit(x - x[0], y, 2)
    bend = abs(a) * wide * wide / 4
    off = np.sqrt(np.mean((np.polyval((a, b, c), x - x[0]) - y) ** 2))
    y0, y1 = c, a * wide * wide + b * wide + c
    if bend < max(1.5, .1 * gap, .035 * wide) or bend > .45 * wide or off > .05 * gap + .12 * bend or abs(y1 - y0) > .5 * wide: return None
    return Curve(float(x[0]), float(y0), float(x[-1]), float(y1), bool(a > 0))


def from_image(image, staves, words):
    """The curves on a scanned page, as far as they can be followed. Staff lines and stems can cut a piece off their ends."""
    ink = (cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) < 150).astype(np.uint8)
    gap = np.median([(b - t) / 4 for s in staves for _, t, b in s])
    for w in words: ink[max(0, int(w.y0)):int(w.y1) + 1, max(0, int(w.x0)):int(w.x1) + 1] = 0
    pieces = sorted((t for t in threads(ink, max(3, round(.42 * gap))) if t[-1][0] - t[0][0] > .45 * gap), key=lambda t: t[0][0])
    joined = True
    while joined:  # a stem or barline can cut a curve in pieces
        joined = False
        for i, a in enumerate(pieces):
            for j in range(i + 1, len(pieces)):
                b = pieces[j]
                space = b[0][0] - a[-1][0]
                if space > 1.3 * gap: break
                if space < 0 or abs(b[0][1] - a[-1][1]) > .8 * gap or len(a) + len(b) < 1.5 * gap: continue
                both = np.vstack([a, b])
                if bow(both, gap) and (bow(a, gap) or bow(b, gap)):
                    pieces[i] = both
                    del pieces[j]
                    joined = True
                    break
            if joined: break
    return [c for t in pieces if t[-1][0] - t[0][0] > 1.1 * gap and (c := bow(t, gap))]


def join(curves, image, words, bars, staves, open_ends):
    """Give the notes of one page their slurs. `curves` are those that a PDF holds as shapes, if it does.

    Such shapes are exact, so if they show nearly all the ties that homr saw, they replace them. Curves followed on a picture only add slurs."""
    line_of = [min(range(len(staves) // 2), key=lambda s: abs(np.mean([n.y for n in b.notes if n.y is not None] or [0]) - middle(staves, s))) for b in bars]
    if not curves:
        soft = cv2.GaussianBlur(image, (0, 0), 1.2)
        place(from_image(soft, staves, words), staves, bars, line_of, open_ends, exact=False)
        drop_pieces(bars)
        return add_seen(bars)
    seen = [n for b in bars for n in b.notes if n.tie]
    ties = place(curves, staves, bars, line_of, open_ends)
    if sum(id(n) in ties for n in seen) >= .75 * len(seen):
        for b in bars:
            for n in b.notes: n.tie, n.raw["slur"] = id(n) in ties, False
        for n, _ in (e for ends in open_ends.values() for e in ends): n.raw["slur"] = True  # a tie, if the next page begins with the same pitch


def drop_pieces(bars):
    """Where two slurs of one singer begin or end together, the shorter one is a piece of the longer one."""
    order = {id(n): (b, n.start) for b, bar in enumerate(bars) for n in bar.notes}
    pairs = [(n, end, up) for bar in bars for n in bar.notes for kind, end, up in n.slurs if kind == "start"]
    for a, b, up in pairs:
        if id(b) not in order: continue
        for c, d, _ in pairs:
            longer = id(d) in order and a.voice == c.voice and (c is a and order[id(d)] > order[id(b)] or d is b and order[id(c)] < order[id(a)])
            if longer and ("start", b, up) in a.slurs:
                a.slurs.remove(("start", b, up))
                b.slurs.remove(("stop", a, up))


def add_seen(bars):
    """Add the slurs that homr saw in both readings of the page and that could not be followed on the picture."""
    other = dict(T="L", L="T", R="B", B="R")
    for v in "TLRB":
        line = [list(g) for bar in bars for _, g in groupby((n for n in bar.line(v)), key=lambda n: n.start)]
        for i, strike in enumerate(line):
            first = strike[0]
            if not first.raw.get("slur_seen_twice") or any(n.tie or n.slurs and n.slurs[-1][0] == "start" for n in strike): continue
            last = next((s[0] for s in line[i + 1:i + 9] if s[0].raw.get("slur_end")), None)
            if not last or not last.pitch or any(kind == "stop" for kind, _, _ in last.slurs): continue
            beside = next(bar for bar in bars if any(n is first for n in bar.notes)).line(other[v])
            if any(o.tie and o.start == first.start and o.pitch == last.pitch for o in beside): continue  # the other singer's tie, to a note that both sing
            first.slurs.append(("start", last, v in "TR"))
            last.slurs.append(("stop", first, v in "TR"))


def middle(staves, s): return np.mean([(t + b) / 2 for k in (2 * s, 2 * s + 1) for _, t, b in staves[k]])


def place(curves, staves, bars, systems, open_ends, exact=True):
    """Slur the notes that the curves of one page join. Returns the ids of the notes that a curve ties to the next.

    With `exact` false the curves come from a picture: those that end far from any note, pass a rest or join more than two notes of one pitch are specks or bits of lines.

    `open_ends` holds the curves that ran past the end of the line before, also from the page before: {singers: [(note, up)]}"""
    ties = set()
    for k, staff in enumerate(staves):
        singers = "RB" if k % 2 else "TL"
        gap = sum(b - t for _, t, b in staff) / len(staff) / 4
        strikes, rested = {v: [] for v in singers}, set()  # rested: the strikes that follow a rest
        for v in singers:
            silent = False
            for bar in (b for b, s in zip(bars, systems) if s == k // 2):
                for _, strike in groupby(bar.line(v), key=lambda n: n.start):
                    strike = [n for n in strike if n.x is not None or not n.pitch]
                    if any(not n.pitch for n in strike): silent = True
                    elif strike:
                        strikes[v].append(strike)
                        if silent: rested.add(id(strike))
                        silent = False
        def far(x, y):
            top, bottom = edges(staff, x)
            return max(top - y, y - bottom, 0)
        mine = sorted((c for c in curves if k == min(range(len(staves)), key=lambda j: max(edges(staves[j], c.x0)[0] - c.y0, c.y0 - edges(staves[j], c.x0)[1], 0))
                       and far(c.x0, c.y0) < 9 * gap), key=lambda c: c.x0 - c.x1)
        tied = [(a[0].x, b[0].x) for v in singers for a, b in zip(strikes[v], strikes[v][1:]) if any(n.tie for n in a)]
        waiting, open_ends[singers] = open_ends.get(singers, []), []
        for c in mine:
            if not exact and any(abs(c.x0 - x0) < 1.7 * gap and abs(c.x1 - x1) < 1.7 * gap for x0, x1 in tied): continue  # homr has seen this one
            best = None
            for v in singers:
                line = strikes[v]
                if not line: continue
                def away(strike, x, y): return min(abs(n.x - x) / gap + .25 * abs(n.y - y) / gap for n in strike)
                first, last = line[0][0].x, line[-1][0].x
                wrong = 1.5 * (c.up != (v == singers[0]))
                carried = c.x0 < first - .9 * gap and any(up == c.up for _, up in waiting)
                goes_on = c.x1 > last + 1.6 * gap
                i = None if carried else min(range(len(line)), key=lambda i: away(line[i], c.x0, c.y0))
                j = None if goes_on else min(range(len(line)), key=lambda j: away(line[j], c.x1, c.y1))
                if i is not None and j is not None and i >= j: continue
                cost = wrong + (0 if i is None else away(line[i], c.x0, c.y0)) + (0 if j is None else away(line[j], c.x1, c.y1))
                if best is None or cost < best[0]: best = cost, v, i, j
            if not best: continue
            cost, v, i, j = best
            line = strikes[v]
            if not exact and (cost > 6 or i is not None and j is not None and (len({s[0].pitch for s in line[i:j + 1]}) == 1 < j - i or any(id(s) in rested for s in line[i + 1:j + 1]))): continue
            if i is None:
                come = next((w for w in waiting if w[1] == c.up and w[0].voice == v), None)
                if not come: continue
                waiting.remove(come)
                start = [come[0]]
            else: start = line[i]
            if j is None:
                open_ends[singers].append((min(start, key=lambda n: abs((n.y or 0) - c.y0)), c.up))
                continue
            stop = line[j]
            neighbors = (i is not None and j == i + 1) or i is None and j == 0
            same = [n for n in start if any(o.pitch == n.pitch for o in stop)]
            if neighbors and same:
                n = min(same, key=lambda n: abs(n.y - c.y0))
                ties.add(id(n))
            else:
                a, b = start[0 if c.up else -1], stop[0 if c.up else -1]
                a.slurs.append(("start", b, c.up))
                b.slurs.append(("stop", a, c.up))
    return ties
