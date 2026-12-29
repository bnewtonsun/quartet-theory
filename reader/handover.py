"""Finds the dashed lines that show where the melody goes from one singer to another.

The Barbershop Harmony Society's notation manual (B.11) has such a line lead from the last melody note of one part to the
first of the next. At the end of a system it stops halfway, and its second half leads to the note on the next one."""
import cv2
import numpy as np

SHARE = .4


def ink_of(image):
    """What is printed on a gray page. A thin dash on a pale or blurred copy is much lighter than the notes, so the paper around it decides."""
    soft = cv2.GaussianBlur(image, (0, 0), .7).astype(np.float32)
    paper = cv2.resize(cv2.medianBlur(cv2.resize(image, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA), 31), image.shape[::-1]).astype(np.float32)
    dark = np.percentile(soft, 2)
    return (soft < paper - SHARE * (paper - dark)).astype(np.uint8)


def without_staves(ink, gap):
    """The page without its staff lines, which run through the dashes. What is taller than a line where it crosses one is kept."""
    level = cv2.morphologyEx(cv2.dilate(ink, np.ones((3, 1), np.uint8)), cv2.MORPH_OPEN, np.ones((1, round(4 * gap)), np.uint8))
    tall = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((max(5, round(.45 * gap)), 1), np.uint8))
    return ink & ~(level & ~tall)


def dashes(ink, gap):
    """[(x, y, angle, length)] of the short straight strokes."""
    _, labels, boxes, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    out = []
    for i, (x, y, w, h, area) in enumerate(boxes[1:], 1):
        if not .25 * gap <= max(w, h) <= 2.2 * gap or area < 5: continue
        ys, xs = np.nonzero(labels[y:y + h, x:x + w] == i)
        spot = np.c_[xs + x, ys + y].astype(float)
        middle = spot.mean(0)
        way = np.linalg.svd(spot - middle, full_matrices=False)[2][0]
        along, across = (spot - middle) @ way, (spot - middle) @ (-way[1], way[0])
        long, thick = np.ptp(along) + 1, len(spot) / (np.ptp(along) + 1)
        if thick > .4 * gap or long < 1.7 * thick or np.ptp(across) + 1 > max(.35 * gap, .5 * long): continue
        out.append((*middle, np.degrees(np.arctan2(way[1], way[0])) % 180, long))
    return np.array(out).reshape(-1, 4)


def turned(a, b): return np.abs((a - b + 90) % 180 - 90)


def chains(marks, gap, least=4):
    """[(x0, y0, x1, y1, number of dashes)] of evenly spaced dashes on one straight, slanted line. The left end comes first."""
    found, middles = [], marks[:, :2]
    for i in range(len(marks)):
        apart = np.hypot(*(middles - middles[i]).T)
        for j in np.flatnonzero((apart > .5 * gap) & (apart < 3 * gap)):
            step = middles[j] - middles[i]
            if step[0] < 0: continue
            angle = np.degrees(np.arctan2(step[1], step[0])) % 180
            if min(angle, 180 - angle) < 8 or abs(angle - 90) < 2 or turned(marks[i, 2], angle) > 20: continue
            way = step / np.hypot(*step)
            along, off = (middles - middles[i]) @ way, np.abs((middles - middles[i]) @ (-way[1], way[0]))
            near = np.flatnonzero((off < .2 * gap + .012 * np.abs(along)) & (turned(marks[:, 2], angle) < 25))
            near = near[np.argsort(along[near])]
            at, run = list(near).index(i), [i]
            reach = 2.3 * apart[j] + .3 * gap  # one dash may be hidden behind a word or a note
            for k in near[at + 1:]:
                if along[k] - along[run[-1]] > reach: break
                run.append(k)
            for k in near[:at][::-1]:
                if along[run[0]] - along[k] > reach: break
                run.insert(0, k)
            if len(run) < least: continue
            spaces = np.diff(along[run])
            usual = np.median(spaces)
            even = np.mean(np.abs(spaces / usual - np.maximum(1, np.round(spaces / usual))) < .3)
            size = marks[run, 3]
            same = np.mean(np.abs(size / np.median(size) - 1) < .35)
            if even < .7 or same < .6 or not .2 < np.median(size) / usual < .9: continue
            a, b = middles[run[0]] - way * size[0] / 2, middles[run[-1]] + way * size[-1] / 2
            if a[0] > b[0]: a, b = b, a
            found.append((len(run) * even * same, set(run), (*a, *b, len(run))))
    out, used = [], set()
    for _, run, line in sorted(found, key=lambda f: -f[0]):
        if len(run & used) > .2 * len(run): continue
        used |= run
        out.append(line)
    return out


def fits(end, away, notes, gap, leaving):
    """{singer: (cost, note)}: how badly the likeliest note of each singer fits one end of a line. `away` points out of the line.

    The line aims at its note but can stop well short of it. Where the melody leaves a long note, it can also start level
    with it and far behind it."""
    out = {}
    for n in notes:
        to = (n.x - end[0], n.y - end[1])
        along, off = np.dot(to, away) / gap, abs(np.dot(to, (-away[1], away[0]))) / gap
        cost = 1.3 * off + (.1 * along if along > 0 else -1.2 * along) if -1.5 < along < 6 else np.inf
        if leaving and 0 < -to[0] < 20 * gap: cost = min(cost, .8 + abs(to[1]) / gap + .08 * abs(to[0]) / gap)
        if cost < min(3.2, out.get(n.voice, (np.inf,))[0]): out[n.voice] = cost, n
    return out


def find(ink, systems, gap):
    """The lines on one page that lead from one singer's note to another's, in order, as (when, `fits` where it leaves, `fits` where it
    arrives, [its two ends]).

    `systems` has the notes of each system as [(when, note)]. `when` puts them in order. Where the end of the system cuts a
    line in two, each half is an entry with an empty side."""
    lines, out = chains(dashes(without_staves(ink, gap), gap), gap), []
    for notes in systems:
        when, sung, here = {id(n): t for t, n in notes}, [n for _, n in notes], []
        if not sung: continue
        top, low = min(n.y for n in sung) - 2 * gap, max(n.y for n in sung) + 2 * gap
        for line in lines:
            if not top < (line[1] + line[3]) / 2 < low: continue
            a, b = np.array(line[:2]), np.array(line[2:4])
            way = (b - a) / np.hypot(*(b - a))
            left, right = fits(a, -way, sung, gap, True), fits(b, way, sung, gap, False)
            tall = abs(line[3] - line[1]) > 2 * gap
            if any(v != w and when[id(m)] < when[id(n)] for v, (_, m) in left.items() for w, (_, n) in right.items()): pass
            elif left and tall and line[2] > max(n.x for n in sung) - gap: right = {}
            elif right and tall and line[0] < min(n.x for n in sung) + gap: left = {}
            else: continue
            here.append((line[0], when, left, right, [line[:4]]))
        out += [h[1:] for h in sorted(here, key=lambda h: h[0])]
    return out


def on_page(image, bars, staves):
    """What `find` gives for a page whose notes have their places, with each piece of a line as (page, x0, y0, x1, y1) in fractions of the page.

    A line between two pages has its second half on the next one."""
    if len(staves) < 2: return []
    gray, middle = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image, lambda s: np.mean([(p[1] + p[2]) / 2 for p in s])
    centers = [(middle(a) + middle(b)) / 2 for a, b in zip(staves[::2], staves[1::2])]
    systems = [[] for _ in centers]
    for i, bar in enumerate(bars):
        placed = [n for n in bar.notes if n.pitch and n.x is not None and n.y is not None]
        if placed: systems[np.argmin([abs(np.mean([n.y for n in placed]) - c) for c in centers])] += [((i, n.start), n) for n in placed]
    size, number = np.tile(gray.shape[::-1], 2), bars[0].page
    return [(when, left, right, [(number, *(np.array(ends) / size)) for ends in pieces])
            for when, left, right, pieces in find(ink_of(gray), systems, np.median([(low - top) / 4 for s in staves for _, top, low in s]))]


def settle(lines):
    """[(note, note, pieces of the line)] that the lines of the whole song join, from what `find` gave for each page.

    Two singers' notes often stand so close that a line could mean either. The melody can only leave the singer who has it,
    so the choices are made together. It starts in the lead, and where a line fits two singers of one staff about equally,
    the lead or the bass is likelier than the tenor or the baritone. Half a line without its other half is left out."""
    joined = []
    for when, left, right, pieces in lines:
        if not left and joined and not joined[-1][2]: joined[-1] = joined[-1][0], joined[-1][1], right, joined[-1][3] + pieces
        else: joined.append((when, left, right, pieces))
    joined = [line for line in joined if line[1] and line[2]]
    ways = {"L": (0, [])}  # {who has the melody: (cost, notes so far)}
    for when, left, right, pieces in joined:
        then = {}
        for has, (cost, so) in ways.items():
            for v, (c, a) in left.items():
                for w, (d, b) in right.items():
                    if v == w or id(b) in when and when[id(a)] >= when[id(b)]: continue
                    total = cost + c + d + (1.5 if v != has else 0) + (.9 if w in "TR" else 0)
                    if w not in then or total < then[w][0]: then[w] = total, [*so, (a, b, pieces)]
        ways = then or ways
    return min(ways.values(), key=lambda way: way[0])[1]
