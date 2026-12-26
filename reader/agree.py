"""Combines two readings of the same page, one of the plain image and one of a slightly blurred copy.

Blurring closes the specks that some scans leave inside solid noteheads, which otherwise pass for half notes.
Where the readings differ, the one that fills the measure wins. Where both fill it, the more certain one wins
and the difference is reported, because nothing else would reveal a wrong pitch.
"""
from collections import Counter

VOICES = "TLRB"


def facts(line): return [(n.start, n.dur, n.pitch) for n in line]


def fits(bars): return sum(b.filled(v) == b.length for b in bars for v in VOICES)


def settle_meter(readings, before):
    """homr guesses a meter when a page prints none. Keep the meter of the page before unless the notes say otherwise."""
    fills = [f for bars in readings for b in bars for v in VOICES if (f := b.filled(v))]
    if before is None or not fills: return
    usual, count = Counter(fills).most_common(1)[0]
    for bars in readings:
        guess = bars[0].time if bars else None
        if usual != before.length and count * 2 > len(fills): continue
        for b in bars:
            if b.time != guess: break
            b.time = before.time


def alike(x, y, staff):
    """How alike one staff is in two measures, from 0 to 1."""
    p, q = ({(n.voice, n.start, n.dur, n.pitch) for n in b.notes if n.voice in staff} for b in (x, y))
    return 2 * len(p & q) / max(1, len(p) + len(q))


def pair(a, b, staff):
    """[(measure of a, measure of b or None)], in order. A reading can miss or add a barline on one staff alone."""
    best = [[(0.0, None)] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            best[i][j] = max((best[i-1][j-1][0] + alike(a[i-1], b[j-1], staff) ** 3, "both"), (best[i-1][j][0], "a"), (best[i][j-1][0], "b"))
    out, i, j = [], len(a), len(b)
    while i:
        step = best[i][j][1] if j else "a"
        if step == "both": i, j = i - 1, j - 1; out.append((a[i], b[j]))
        elif step == "b": j -= 1
        else: i -= 1; out.append((a[i], None))
    return out[::-1]


def confirm_small_signs(x, y, staff):
    """homr often sees loudness signs, accents, breath marks and grace notes that are not there. Keep those of `x` that `y` has too."""
    part = "P1" if staff == "TL" else "P2"
    x.marks = [m for m in x.marks if m[1] != part or y and any(o[1:] == m[1:] and abs(o[0] - m[0]) <= 1 for o in y.marks)]
    for v in staff:
        other = {n.start: n for n in y.line(v)} if y else {}
        for n in x.line(v):
            o = other.get(n.start)
            n.signs = n.signs & o.signs if o else set()
            if not o or o.breath != n.breath: n.breath = None
            if not o or o.grace != n.grace: n.grace = []
            n.raw["slur_seen_twice"] = bool(o and o.raw.get("slur") and n.raw.get("slur"))


def combine(a, b, issues):
    """The better reading of a page, improved line by line from the other one."""
    if fits(b) > fits(a) and len(a) != len(b): a, b = b, a
    if b and len(a) != len(b):
        issues.append(("other", [], f"Two readings of page {a[0].page} found {len(a)} and {len(b)} measures. The one that adds up better was used.", a[0]))
    for x, y, staff in [(*p, staff) for staff in ("TL", "RB") for p in pair(a, b, staff)]:
        if y:  # each reading's lines may end up in x, so both are checked
            before = list(y.marks)
            confirm_small_signs(y, x, staff)
            y.marks = before
        confirm_small_signs(x, y, staff)
        if y is None: continue
        x.left, x.right = x.left or y.left, x.right or y.right
        for v in staff:
            p, q = x.line(v), y.line(v)
            if facts(p) == facts(q): continue
            good = x.filled(v) == x.length, y.filled(v) == y.length
            sure = [min((min(n.pitch_conf, n.rhythm_conf, n.voice_conf) for n in line), default=0) for line in (p, q)]
            if good[1] > good[0] or (good[0] == good[1] and sure[1] > sure[0]):
                x.notes = [n for n in x.notes if n.voice != v] + q
                p, q = q, p
            if good[0] != good[1]: continue
            other = {n.start: n for n in q}
            for n in p:
                o = other.get(n.start)
                if o and (o.dur, o.pitch) == (n.dur, n.pitch): continue
                if o and o.pitch and n.pitch and o.pitch != n.pitch:
                    n.pitch_conf = min(n.pitch_conf, .6)
                    n.other_pitches = [(o.pitch, .4)] + [c for c in n.other_pitches if c[0] != o.pitch]
                else:
                    n.rhythm_conf = min(n.rhythm_conf, .6)
                    if o and o.dur != n.dur: n.other_durations = [(o.dur, .4)] + [c for c in n.other_durations if c[0] != o.dur]
    return a
