"""Finds what tells the singers where to go next: segno and coda signs, "D.S.", "D.C.", "To Coda" and "Fine".

homr knows none of these. The two signs are found by their shape, the others among the page's words. What they mean
follows only when the whole song is read, because many arrangements print the two signs and no "D.S." at all."""
import pathlib, re
from dataclasses import dataclass
from fractions import Fraction as F
from functools import cache
from statistics import median

import cv2
import numpy as np

from lyrics import edges
from score import WEDGES

SURE = .85  # On 21 pages of real songs, true signs scored .89 to .96 and everything else above the staves less than .8
SIDE, EDGE = 40, 4  # pixels
WORDS = [("dal-segno", r"(D ?[.,] ?S\b|DS\b ?[.,]? ?al|dal segno)"), ("da-capo", r"(D ?[.,] ?C\b|DC\b ?[.,]? ?al|da capo)"), ("to-coda", r"to (the )?coda\b"),
         ("coda", r"coda\W*$"), ("fine", r"(?-i:F)ine\W*$")]


@dataclass
class Sign:
    kind: str  # segno, coda, to-coda, fine, da-capo or dal-segno
    text: str = ""  # as printed, or empty for a sign


def square(ink):
    """A shape in the middle of a square, with its proportions kept."""
    h, w = ink.shape
    scale = SIDE / max(h, w)
    small = cv2.resize(ink, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)
    out = np.zeros((SIDE + 2 * EDGE,) * 2, np.float32)
    y, x = ((SIDE + 2 * EDGE - n) // 2 for n in small.shape)
    out[y:y + small.shape[0], x:x + small.shape[1]] = small
    return cv2.GaussianBlur(out, (0, 0), 1.5)


@cache
def shapes():
    """[(kind, shape)] from several music fonts, also a little tilted, narrower and wider."""
    out = []
    for file in sorted((pathlib.Path(__file__).parent / "shapes").glob("*.png")):
        ink = cv2.copyMakeBorder(255 - cv2.imread(str(file), cv2.IMREAD_GRAYSCALE).astype(np.float32), 25, 25, 25, 25, cv2.BORDER_CONSTANT, value=0)
        h, w = ink.shape
        for tilt in (-8, 0, 8):
            for wide in (.85, 1, 1.15):
                turn = cv2.getRotationMatrix2D((w / 2, h / 2), tilt, 1)
                turn[0] *= wide
                turned = cv2.warpAffine(ink, turn, (round(w * wide), h))
                ys, xs = np.where(turned > 100)
                out.append((file.stem.split("-")[0], square(turned[ys.min():ys.max() + 1, xs.min():xs.max() + 1])))
    return out


def find(image, staves, words):
    """[(kind, x, y)] of the segno and coda signs above the systems of a page."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    out = []
    for top in staves[::2]:
        space = median(p[2] - p[1] for p in top) / 4
        y0, y1 = max(0, round(min(p[1] for p in top) - 9 * space)), round(max(p[1] for p in top))
        band = gray[y0:y1]
        if not band.size: continue
        size = max(3, round(.35 * space))
        joined = cv2.morphologyEx((band < 150).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((size, size), np.uint8))  # a segno has two loose dots
        for x, y, w, h, _ in cv2.connectedComponentsWithStats(joined, connectivity=8)[2][1:]:
            if not (2.1 * space <= h <= 5.2 * space and 1.2 * space <= w <= 4.6 * space): continue
            xc, yc = float(x + w / 2), float(y0 + y + h / 2)
            if any(o.x0 < xc < o.x1 and o.y0 < yc < o.y1 and len(re.sub(r"\W", "", o.text)) > 2 for o in words): continue
            shape = cv2.copyMakeBorder(square(255 - band[y:y + h, x:x + w].astype(np.float32)), 2, 2, 2, 2, cv2.BORDER_CONSTANT, value=0)
            score, kind = max((float(cv2.matchTemplate(shape, s, cv2.TM_CCOEFF_NORMED).max()), kind) for kind, s in shapes())
            if score >= SURE: out.append((kind, xc, yc))
    return out


def take_words(words, staves=()):
    """(the other words, [(kind, text, x0, x1, y)]): lines that hold nothing but an instruction for the order of singing."""
    lines, out, used = {}, [], set()
    for w in words: lines.setdefault(w.line, []).append(w)
    for line in lines.values():
        line.sort(key=lambda w: w.x0)
        text = " ".join(w.text for w in line)
        kind = next((k for k, p in WORDS if re.match(p, text, re.I)), None)
        if not kind or len(text) > 40: continue
        if kind == "fine" and any(edges(top, line[0].xc)[0] < line[0].yc < edges(low, line[0].xc)[1] for top, low in zip(staves[::2], staves[1::2])): continue  # a word of the song
        used |= {id(w) for w in line}
        out.append((kind, text, line[0].x0, max(w.x1 for w in line), median(w.yc for w in line)))
    return [w for w in words if id(w) not in used], out


def barlines(bars, top, low, page):
    """(bars, places) of one system. Place i is where bar i begins, and the last is the end of the system."""
    space = median(p[2] - p[1] for p in top) / 4
    def begin(bar):
        xs = [n.x for n in bar.notes if n.pitch and n.x is not None and n.y is not None and edges(top, n.x)[0] - 6 * space < n.y < edges(low, n.x)[1] + 6 * space]
        return min(xs, default=None)
    firsts = {i: x for i, b in enumerate(bars) if b.page == page and (x := begin(b)) is not None}
    if not firsts: return [], []
    span = range(min(firsts), max(firsts) + 1)
    known = sorted(firsts)
    xs = np.interp(list(span), known, [firsts[i] for i in known])  # a measure of rests lies between its neighbors
    return [bars[i] for i in span], [min(p[0] for p in top)] + [float(x) - 1.6 * space for x in xs[1:]] + [max(p[0] for p in top)]


def place(found, words, staves, bars, page):
    """Give every sign and instruction to the measure that begins or ends there, in `bar.seen` as (where, Sign)."""
    systems = [(top, low, *barlines(bars, top, low, page)) for top, low in zip(staves[::2], staves[1::2])]
    for kind, text, x, y in [(kind, "", x, y) for kind, x, y in found] + [(k, t, {"coda": x0, "fine": (x0 + x1) / 2}.get(k, x1), y) for k, t, x0, x1, y in words]:
        def far(s):
            (a, b), (_, c) = edges(s[0], x), edges(s[1], x)
            # between two systems, instructions stand above the one they belong to more often than below
            return a - y if y < a else 1.2 * (y - c) if y > c else 0
        near = min((s for s in systems if s[2]), key=far, default=None)
        if not near or far(near) > 3 * (edges(near[0], x)[1] - edges(near[0], x)[0]): continue
        top, low, mine, places = near
        k = min(range(len(places)), key=lambda k: abs(places[k] - x))
        if k < len(mine): mine[k].seen.append(("start", Sign(kind, text)))
        else: mine[-1].seen.append(("end", Sign(kind, text)))


def settle(bars, issues):
    """Work out what the signs mean, and give each measure its `order`. What is unclear is reported and left out."""
    def number(i): return bars[i].id.lstrip("m") if 0 <= i < len(bars) else "?"
    seen = sorted(((i + (where == "end"), s) for i, bar in enumerate(bars) for where, s in bar.seen), key=lambda x: x[0])
    at = lambda *kinds: [b for b, s in seen if s.kind in kinds]
    say = lambda message, b: issues.append(("other", [], message, bars[min(max(b, 0), len(bars) - 1)]))
    for b, s in seen:
        if s.text: s.text = re.sub(r"\s+", " ", s.text)
    def put(i, sign, text=""): bars[i].order[sign] = text
    segnos, back = at("segno"), [(b, s) for b, s in seen if s.kind in ("dal-segno", "da-capo") and b > 0]
    jump = None  # (the barline from which the singers go back, the measure they go to)
    if back and any(sign[:2] == ("repeat", "backward") for sign in bars[back[-1][0] - 1].right) and not at("coda", "to-coda", "fine"): back = []  # "D.C." beside a repeat sign says the same twice
    elif back:
        b, s = back[-1]
        if s.kind == "da-capo": jump = b, 0
        elif [x for x in segnos if x < b]: jump = b, [x for x in segnos if x < b][0]
        else: say(f'"{s.text}" is printed here, but the reader found no sign to go back to. Mark the measure that has it.', b - 1)
        if jump: put(b - 1, s.kind, s.text)
    if not back and len(segnos) > 1:
        jump = segnos[-1], segnos[0]  # a second sign without words means: go back to the first
        put(segnos[-1] - 1, "dal-segno")
    elif not back and len(segnos) == 1: say("There is a sign (segno) here, but the reader found no place that leads back to it.", segnos[0])
    if segnos and segnos[0] < len(bars): put(segnos[0], "segno")
    codas, leave = at("coda"), at("to-coda")
    if jump:
        leave = leave or [b for b in codas if b < jump[0]][-1:]
        start = [b for b in codas if b >= jump[0] and b < len(bars)][:1]
        if leave and start:
            put(leave[-1] - 1, "to-coda", next((s.text for b, s in seen if b == leave[-1] and s.kind == "to-coda"), ""))
            put(start[0], "coda", next((s.text for b, s in seen if b == start[0] and s.kind == "coda" and s.text), ""))
        elif leave or start or any("coda" in s.text.lower() for _, s in back):
            say("The way to the coda is not clear. The reader found " + ("no place where the singers leave for it." if not leave else "no coda to go to."), (leave or start or [jump[0]])[0] - 1)
            leave = start = []
        ends = [b for b in at("fine") if b > jump[1]]
        if ends: put(ends[0] - 1, "fine", "Fine")
        path = lambda: (f"From the end of measure {number(jump[0] - 1)}, the song goes back to " + (f"the sign at measure {number(jump[1])}" if jump[1] or not back or back[-1][1].kind != "da-capo" else "the beginning")
                        + (f", and from the end of measure {number(leave[-1] - 1)} on to the coda at measure {number(start[0])}" if leave and start else f", and ends after measure {number(ends[0] - 1)}" if ends else "")
                        + ". Compare this with the page.")
        issues.append(("other", [], path, bars[jump[0] - 1]))
    elif codas or leave: say("There is a coda sign here, but the reader found no sign, D.S. or D.C. that sends the singers back first.", (codas + leave)[0])


def wedge(shape, space):
    """(kind, narrow end, wide end) in staff spaces of a shape made of two straight lines that part, or None."""
    h, w = shape.shape
    xs, middle = np.arange(w), slice(round(.1 * w), round(.9 * w) + 1)
    lines = []
    for edge in (shape.argmax(0).astype(float), h - 1 - shape[::-1].argmax(0).astype(float)):
        line = np.polyfit(xs[middle], edge[middle], 1)
        for _ in range(2):
            close = abs(np.polyval(line, xs) - edge) < .2 * space
            if close.mean() < .85: return None
            line = np.polyfit(xs[close], edge[close], 1)
        lines.append(np.polyval(line, xs))
    gap = lines[1] - lines[0]
    narrow, wide = sorted((float(gap[0]), float(gap[-1])))
    inside = [shape[int(a + .35 * space):int(b - .35 * space), x].any() for x, a, b in zip(xs, *lines) if b - a > .9 * space]
    if wide - narrow < .35 * space or wide < .6 * space or np.median(shape.sum(0)) > .6 * space or np.mean(inside or [0]) > .15: return None
    return "crescendo" if gap[-1] > gap[0] else "diminuendo", narrow / space, wide / space


def find_hairpins(image, staves):
    """[(kind, x0, x1, y, open)] of the hairpins outside the staves. `open` marks one that goes on over the end of the line."""
    if not staves: return []
    space = median(p[2] - p[1] for s in staves for p in s) / 4
    ink = (cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) < 205).astype(np.uint8)  # its lines are the thinnest on the page
    _, labels, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    ink = (stats[:, 4] > 5)[labels].astype(np.uint8) & ink  # without the specks of a scan
    joined = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((3, max(3, round(.45 * space))), np.uint8))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(joined, connectivity=8)
    # The two lines of a hairpin that was cut in two do not meet, so they are put together here.
    level = [i for i, (_, _, w, h, area) in enumerate(stats) if i and w >= 3 * space and h < .9 * space and area < .3 * space * w]
    pairs = [(i, k) for i in level for k in level if .3 * space < stats[k][1] - stats[i][1] < 2.6 * space
             and abs(stats[i][0] - stats[k][0]) < .5 * space and abs(stats[i][0] + stats[i][2] - stats[k][0] - stats[k][2]) < .5 * space]
    shapes = [((i,), *stats[i]) for i in range(1, len(stats))]
    for i, k in pairs:
        x, y = min(stats[i][0], stats[k][0]), min(stats[i][1], stats[k][1])
        shapes.append(((i, k), x, y, *(max(stats[n][d] + stats[n][d + 2] for n in (i, k)) - a for d, a in ((0, x), (1, y))), stats[i][4] + stats[k][4]))
    out = []
    for parts, x, y, w, h, area in shapes:
        if not (3 * space <= w and .4 * space <= h <= 3.2 * space and h < .6 * w and area < .6 * w * h): continue
        xc, yc = float(x + w / 2), float(y + h / 2)
        if any(edges(s, xc)[0] - .3 * space < yc < edges(s, xc)[1] + .3 * space for s in staves): continue
        found = wedge(np.isin(labels[y:y + h, x:x + w], parts), space)
        if not found: continue
        kind, narrow, _ = found
        left, right = min(p[0] for s in staves for p in s), max(p[0] for s in staves for p in s)
        # Cut in two at the end of a line, one half does not close. Its narrow end is then at the edge of the music.
        cut = abs((x if kind == "crescendo" else x + w) - (left if kind == "crescendo" else right)) < 9 * space
        if narrow < .45 or narrow < 2 and cut: out.append((kind, int(x), int(x + w), yc, narrow >= .45))
    return out


def hairpins(image, staves, bars, page):
    """Put the two ends of every hairpin on the measures they stand at."""
    systems = [(top, low, *barlines(bars, top, low, page)) for top, low in zip(staves[::2], staves[1::2])]
    systems = [s for s in systems if s[2]]
    if not systems: return
    def height(s, x, y):
        (a, _), (_, d) = edges(s[0], x), edges(s[1], x)
        return max(a - y, y - d, 0)
    lines = {}
    for kind, x0, x1, y, _ in sorted(find_hairpins(image, staves), key=lambda f: f[1]):
        x = (x0 + x1) / 2
        k = min(range(len(systems)), key=lambda k: height(systems[k], x, y))
        top, low, mine, places = systems[k]
        space = (edges(top, x)[1] - edges(top, x)[0]) / 4
        if height(systems[k], x, y) > 9 * space: continue
        lines.setdefault((k, "P2" if y > edges(low, x)[1] else "P1"), []).append((kind, x0, x1, mine, places, space))
    def moment(x, mine, places, space):
        """(measure, place) of a spot on the page: the note that stands there, or a place between two."""
        i = min(max(sum(p <= x for p in places) - 1, 0), len(mine) - 1)
        bar = mine[i]
        at = {}
        for n in bar.notes:
            if n.x is not None and n.pitch: at[n.start] = min(n.x, at.get(n.start, n.x))
        size = F(bar.time[0] * 4, bar.time[1])
        known = sorted(at.items())
        near = min(known, key=lambda a: abs(a[1] - x), default=None)
        if near and abs(near[1] - x) < 1.6 * space: return i, near[0]
        spots = [(places[i], F(0))] * (not known or known[0][0] > 0) + [(b, a) for a, b in known] + [(places[i + 1], size)]
        spots = [s for k, s in enumerate(spots) if not k or s[0] > spots[k - 1][0] and s[1] > spots[k - 1][1]]
        return i, F(round(2 * float(np.interp(x, [float(a) for a, _ in spots], [float(b) for _, b in spots]))), 2)
    carried = {}  # hairpins that reach the end of a line, by staff
    for (k, part), found in sorted(lines.items(), key=lambda l: l[0]):
        going = carried.pop(part, None)
        for n, (kind, x0, x1, mine, places, space) in enumerate(found):
            (i, a), (j, b) = moment(x0, mine, places, space), moment(x1, mine, places, space)
            on = n == 0 and going == (k - 1, kind) and x0 < places[1]
            if not on: mine[i].marks.append((a, part, WEDGES[kind]))
            if n == len(found) - 1 and x1 > places[-1] - 3 * space and any(l == (k + 1, part) and f[0][0] == kind and f[0][1] < f[0][4][1] and f[0][1] < f[0][4][0] + 9 * space for l, f in lines.items()):
                carried[part] = k, kind  # the next line has the rest of it
                continue
            if (j, b) <= (i, a): j, b = i, a + 1
            size = F(mine[j].time[0] * 4, mine[j].time[1])
            if b >= size and j + 1 < len(mine): j, b = j + 1, F(0)
            mine[j].marks.append((min(b, size - F(1, 2)), part, WEDGES["stop"]))


def local_lines(ink, staff, x0, x1):
    """(height of the top line in the middle, slope, distance of the lines) of the five staff lines between x0 and x1, to the pixel."""
    top, bottom = edges(staff, (x0 + x1) / 2)
    gap = (bottom - top) / 4
    y0 = max(0, int(top - 1.5 * gap))
    part = ink[y0:int(bottom + 1.5 * gap), x0:x1].astype(float)
    high, away = len(part), np.arange(x1 - x0) - (x1 - x0) / 2
    best = (-1, top, 0, gap)
    for slope in np.arange(-.02, .0201, .004):
        shift, rows = np.round(slope * away).astype(int), np.zeros(high)
        for d in np.unique(shift): rows += np.roll(part[:, shift == d].sum(1), -d)
        rows = np.convolve(rows, [.5, 1, .5], "same")
        for g in np.arange(.94, 1.061, .02) * gap:
            for y in np.arange(-.6 * gap, .6 * gap) + top - y0:
                total = sum(rows[min(high - 1, max(0, round(y + k * g)))] for k in range(5))
                if total > best[0]: best = total, y + y0, slope, g
    return best[1:]


def step_slide(ink, staff, a, b, x0, x1, space):
    """Whether a straight line leads from note a to note b, one step away. It is so flat that it hides among the staff lines,
    so only the stretches clear of them count, and the same line leaning the other way must have less ink."""
    left, right = max(0, int(a.x - 3 * space)), min(ink.shape[1], int(b.x + 3 * space))
    top, slope, gap = local_lines(ink, staff, left, right)
    xs = np.arange(round(x0 + .4 * space), round(x1 - .4 * space))  # well clear of the noteheads
    if len(xs) < 1.5 * space: return False
    line = top + slope * (xs - (left + right) / 2)
    share = (xs - a.x) / (b.x - a.x)
    beside = round(.3 * space)
    def printed(y0, y1):
        best = 0
        for d0 in np.arange(-.4, .41, .1) * space:
            for d1 in np.arange(-.4, .41, .1) * space:
                y = y0 + d0 + (y1 + d1 - y0 - d0) * share
                if abs(y[-1] - y[0]) < .3 * space or (y[-1] - y[0]) * (y1 - y0) < 0: continue
                k = (y - line) / gap
                clear = (abs(k - np.round(k)) > .24) | (k < -.3) | (k > 4.3)
                if clear.mean() < .35: continue
                at = np.clip(np.round(y).astype(int), beside + 1, len(ink) - beside - 2)
                on = (ink[at - 1, xs] | ink[at, xs] | ink[at + 1, xs]) & (1 - (ink[at - beside, xs] & ink[at + beside, xs]))  # thin, not a beam or a notehead
                best = max(best, on[clear].mean())
        return best
    there = printed(a.y, b.y)
    # Of 251 such lines drawn on real pages, 217 pass. Of 2,082 real pairs of notes, only one with a true slide does.
    return bool(there >= .92 and there > printed(b.y, a.y))


def breaths(image, bars, staves):
    """Keep a breath mark or caesura only where the page shows one. homr sees them where nothing is printed, even in both of its readings."""
    ink = (cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) < 150).astype(np.uint8)
    onsets = sorted({(b.page, n.x) for b in bars for n in b.notes if n.pitch and n.located})
    for bar in bars:
        for n in bar.notes:
            if not (n.breath and n.pitch and n.located): continue  # what cannot be looked up stays
            staff = min(staves, key=lambda s: abs(sum(edges(s, n.x)) / 2 - n.y))
            top, bottom = edges(staff, n.x)
            space = (bottom - top) / 4
            after = min((x for page, x in onsets if page == bar.page and x > n.x + space and any(abs(o.x - x) < 1 and abs(o.y - n.y) < 12 * space for o in bar.notes if o.located)), default=n.x + 7 * space)
            x0, x1, y0 = round(n.x + .7 * space), round(after - .7 * space), max(0, round(top - 3.5 * space))
            part = ink[y0:round(top + 2.5 * space), x0:x1].copy()
            if not part.size:
                n.breath = None
                continue
            level = cv2.morphologyEx(part, cv2.MORPH_OPEN, np.ones((1, max(3, round(1.5 * space))), np.uint8))
            part = cv2.morphologyEx(part & ~level, cv2.MORPH_CLOSE, np.ones((max(2, round(.25 * space)), 1), np.uint8))  # without the staff lines
            tall = 3.6 if n.breath == "caesura" else 1.9
            shapes = [(w, h, y) for x, y, w, h, _ in cv2.connectedComponentsWithStats(part, connectivity=8)[2][1:]
                      if .6 * space <= h <= tall * space and .2 * space <= w <= 1.8 * space and y0 + y < top + .2 * space]
            if not shapes: n.breath = None


def slides(image, bars, staves=()):
    """Mark the notes from which a straight or wavy line leads to the singer's next note. homr does not know this sign either."""
    ink = (cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) < 150).astype(np.uint8)
    clean = {}
    for voice in "TLRB":
        notes = [n for b in bars for n in b.line(voice)]
        for a, b in zip(notes, notes[1:]):
            if not (a.pitch and b.pitch and a.pitch != b.pitch and a.located and b.located) or b.x <= a.x: continue
            space = a.box[3] * image.shape[0] / 1.1
            # past the dot of a dotted note, and up to the sign before the next note
            x0, x1 = round(a.x + (2 if a.dur.numerator == 3 else .8) * space), round(b.x - (2.4 if b.raw.get("accidental") else .8) * space)
            if x1 - x0 < 2 * space or abs(b.y - a.y) > 8 * space: continue
            key = round(space)
            if key not in clean:  # the page without the staff lines, which can be uneven
                level = cv2.morphologyEx(cv2.dilate(ink, np.ones((3, 1), np.uint8)), cv2.MORPH_OPEN, np.ones((1, 2 * key), np.uint8))
                clean[key] = ink & ~level  # a straight slide of a single step goes with them, see step_slide
            up, down = max(0, round(min(a.y, b.y) - .8 * space)), round(max(a.y, b.y) + .8 * space)
            path = np.zeros(x1 - x0, bool)
            slope = (b.y - a.y) / (b.x - a.x)
            for x, y, w, h, area in cv2.connectedComponentsWithStats(clean[key][up:down + 1, x0:x1], connectivity=8)[2][1:]:
                middle = a.y + slope * (x0 + x + w / 2 - a.x)
                if w >= .5 * space and .35 * space <= h < .8 * w and area < .6 * w * h and abs(up + y + h / 2 - middle) < .6 * space: path[x:x + w] = True
            rough = [clean[key][max(0, round(y - .5 * space)):round(y + .5 * space) + 1, x].any() for x in range(x0, x1) for y in [a.y + slope * (x - a.x)]]
            a.slide = bool(path.mean() > .33 and np.mean(rough) > .5)  # four true slides had at least .41 and .60, and of 1,400 other places none had more than .24
            if not a.slide and staves and .25 * space < abs(b.y - a.y) < 1.3 * space:
                a.slide = step_slide(ink, min(staves, key=lambda s: abs(sum(edges(s, a.x)) / 2 - a.y)), a, b, x0, x1, space)
