"""Finds the exact notehead on the page for every note.

homr knows the order and pitch of the notes but only roughly where they are. It separately finds noteheads
exactly, without knowing which note each is. Notes that start together stand in one column, so the columns
of a system are matched, left to right, to the places where the most noteheads sit at the expected heights.
A line that does not add up has wrong times, so its notes are found one by one instead.
"""
from statistics import median

from lyrics import edges
from score import VOICES

BOTTOM = {0: 3 * 7 + 2, 1: 2 * 7 + 4}  # bottom staff lines as they sound: E3 on the top staff, G2 on the lower


def steps(pitch): return pitch[2] * 7 + "CDEFGAB".index(pitch[0])


def height(note, staff, which, x):
    top, bottom = edges(staff, x)
    return bottom - (steps(note.pitch) - BOTTOM[which]) * (bottom - top) / 8


def shift(notes, octave):
    for n in notes: n.pitch, n.grace = (*n.pitch[:2], n.pitch[2] + octave), [(s, a, o + octave) for s, a, o in n.grace]


def stray(line, heads, staff, which, gap, span):
    """[(x, whether a notehead is there)] for the notes and rests of a line whose times can't be trusted, or None.

    homr's own places drift, but by about the same amount within a measure. So several shifts are tried, and the one
    counts where the most notes, in their order, find a notehead at their height. `span` is where the measure is."""
    rough, strikes = [], []
    for n in line:
        rough.append(n.raw["xy"][0] if n.raw.get("xy") else n.x)
        if rough[-1] is None: return None
        together = strikes and line[strikes[-1][0]].start == n.start and line[strikes[-1][0]].pitch and n.pitch
        if together: strikes[-1].append(len(rough) - 1)
        else: strikes.append([len(rough) - 1])
    options = []
    for strike in strikes:
        at = strike[0]
        y = [height(line[i], staff, which, rough[i]) for i in strike if line[i].pitch]
        options.append(sorted({h[0] for h in heads if span[0] < h[0] < span[1] and y and min(abs(h[1] - v) for v in y) < .6 * gap and abs(h[0] - rough[at]) < 7 * gap}))
    best = None
    for shift in range(-8, 9):
        off = shift * gap / 2
        ways = {float("-inf"): (.03 * abs(shift), [])}  # {the last notehead used: (cost, places)}
        for strike, spots in zip(strikes, options):
            x = rough[strike[0]] + off
            then = {last: (cost + 1, [*so, (x, False)]) for last, (cost, so) in ways.items()}
            for spot in spots:
                for last, (cost, so) in ways.items():
                    if spot < last + .5 * gap: continue
                    c = cost + .12 * abs(spot - x) / gap
                    if spot not in then or c < then[spot][0]: then[spot] = c, [*so, (spot, True)]
            ways = then
        way = min(ways.values(), key=lambda w: w[0])
        if best is None or way[0] < best[0]: best = way
    where = {i: place for strike, place in zip(strikes, best[1]) for i in strike}
    return [where[i] for i in range(len(line))]


def span(x, i, gap):
    """Where measure i is, from {measure: places of its notes that are known}."""
    return min(x[i]) - gap, min((min(v) - gap for k, v in x.items() if k == i + 1), default=float("inf"))


def locate(bars, staves, heads, size, page_bars_systems):
    """Set note.x (pixels) and note.box for one page. `page_bars_systems` gives each bar's system number."""
    for k, (top, low) in enumerate(zip(staves[::2], staves[1::2])):
        columns, odd = {}, []
        for i, bar in enumerate(bars):
            if page_bars_systems[i] != k: continue
            whole = {v for v in VOICES if bar.filled(v) == bar.length}
            odd += [(i, bar.line(v)) for v in VOICES if whole and v not in whole]
            for n in bar.notes:
                if n.pitch and (n.voice in whole or not whole): columns.setdefault((i, n.start), []).append(n)
        cols = [columns[c] for c in sorted(columns)]
        if not cols: continue
        gap = median((p[2] - p[1]) / 4 for p in top)
        y0, y1 = edges(top, top[0][0])[0] - 6 * gap, edges(low, low[0][0])[1] + 6 * gap
        near = [h for h in heads if y0 < h[1] < y1]
        spots = sorted({round(h[0]) for h in near})
        if not spots: continue

        def head(n, x):
            which = 0 if n.voice in "TL" else 1
            y = height(n, (top, low)[which], which, x)
            fit = [h for h in near if abs(h[0] - x) < 1.4 * gap and h[1] - h[3] / 2 - .3 * gap < y < h[1] + h[3] / 2 + .3 * gap]
            return min(fit, key=lambda h: abs(h[0] - x) + abs(h[1] - y)) if fit else None

        guess = [median(n.raw["xy"][0] for n in c if n.raw["xy"]) if any(n.raw["xy"] for n in c) else None for c in cols]
        m = len(spots)
        first = [next((j for j in range(m) if spots[j] > spots[i] - 1.6 * gap), i) for i in range(m)]

        def place():
            """(how well it fits, a spot or None for each column): the best increasing choice; a column may stay unplaced"""
            gain = [[sum(1 - .1 * abs(h[0] - x) / gap for n in c if (h := head(n, x))) / len(c) ** .5
                     - (.003 * abs(x - g) / gap if g is not None else 0) for x in spots] for c, g in zip(cols, guess)]
            best, back = [[0.0] * (m + 1)], []
            for g in gain:
                row, step = [best[-1][0]], [None]
                for j in range(1, m + 1):
                    take = best[-1][first[j-1]] + g[j-1]
                    options = [(best[-1][j], "skip"), (row[j-1], "left"), (take, "take")]
                    v, s = max(options, key=lambda o: o[0])
                    row.append(v); step.append(s)
                best.append(row); back.append(step)
            j, i = m, len(cols)
            placed = [None] * len(cols)
            while i and j:
                s = back[i-1][j]
                if s == "left": j -= 1
                elif s == "skip": i -= 1
                else: placed[i-1] = spots[j-1]; j = first[j-1]; i -= 1
            return best[-1][-1], placed

        score, placed = place()
        upper = [n for c in cols for n in c if n.voice in "TL"]
        odd_upper = [n for _, line in odd for n in line if n.pitch and n.voice in "TL"]
        for octave in (-1, 1):  # homr can miss the 8 under a clef; the noteheads show the true octave
            if not upper: break
            shift(upper, octave)
            other, spots_then = place()
            if other > 1.15 * score:
                score, placed = other, spots_then
                shift(odd_upper, octave)
            else: shift(upper, -octave)
        known, alone = {}, []
        for (i, _), x in zip(sorted(columns), placed):
            if x is not None: known.setdefault(i, []).append(x)
        for i, line in odd:
            if not line or i not in known: continue
            which = 0 if line[0].voice in "TL" else 1
            alone += [([n], x, None) for n, (x, _) in zip(line, stray(line, near, (top, low)[which], which, gap, span(known, i, gap)) or []) if n.pitch]
        for c, x, g in [*zip(cols, placed, guess), *alone]:
            for n in c:
                h = head(n, x) if x is not None else None
                n.x = h[0] if h else x if x is not None else g
                if n.x is None: continue
                which = 0 if n.voice in "TL" else 1
                n.y = height(n, (top, low)[which], which, n.x)
                n.located = h is not None
                n.box = ((n.x - .7 * gap) / size[0], (n.y - .55 * gap) / size[1], 1.4 * gap / size[0], 1.1 * gap / size[1])
