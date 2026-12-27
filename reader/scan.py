"""Turns homr's reading of page images into the four singers' lines."""
import json, pathlib, re
from collections import defaultdict
from fractions import Fraction as F
from itertools import groupby

from lxml import etree

from score import LOUDNESS, SEMITONE, Bar, Note

STAFF_VOICES = {1: "TL", 2: "RB"}
SPAN = re.compile(r"imgpos:\s*(-?\d+),\s*(-?\d+)")


def num(el, path, default=0):
    v = el.findtext(path)
    return F(v.strip()) if v and v.strip() else F(default)


SMALL_SIGNS = {"accent", "strong-accent", "tenuto", "staccato", "staccatissimo"}


def raw_bars(root):
    """[(attributes, {staff: [(voice, start, dur, pitch, tie, slur, xy, whole, accidental)]})] for one page."""
    bars, base = defaultdict(lambda: [{}, defaultdict(list)]), 0
    for part in root.iter("part"):
        div, staves = F(1), 1
        for i, m in enumerate(part.findall("measure")):
            attrs, staff_notes = bars[i]
            t = last = F(0)
            small = defaultdict(list)  # grace notes that wait for their note
            for el in m:
                if el.tag == "attributes":
                    div = num(el, "divisions", div)
                    staves = max(staves, int(num(el, "staves", 1)))
                    if el.find("key") is not None: attrs.setdefault("fifths", int(num(el, "key/fifths")))
                    if el.find("time") is not None: attrs.setdefault("time", (int(num(el, "time/beats", 4)), int(num(el, "time/beat-type", 4))))
                    for c in el.iter("clef"):
                        attrs.setdefault("clefs", {})[base + int(c.get("number", 1))] = (c.findtext("sign"), int(num(c, "clef-octave-change")))
                elif el.tag == "barline":
                    signs = attrs.setdefault("signs", {}).setdefault(el.get("location", "right"), {})
                    if el.findtext("bar-style"): signs["style"] = ("style", el.findtext("bar-style"))
                    if el.find("ending") is not None: signs["ending"] = ("ending", el.find("ending").get("type", "start"), el.find("ending").get("number") or "1")
                    if el.find("repeat") is not None: signs["repeat"] = ("repeat", el.find("repeat").get("direction"))
                elif el.tag == "backup": t -= num(el, "duration") / div
                elif el.tag == "forward": t += num(el, "duration") / div
                elif el.tag == "direction":
                    for loud in el.iterfind("direction-type/dynamics/*"):
                        if LOUDNESS.fullmatch(loud.tag): attrs.setdefault("loud", []).append((base + int(num(el, "staff", 1)), t, loud.tag))
                elif el.tag == "note" and el.find("grace") is not None:
                    if el.find("pitch") is not None: small[el.findtext("staff"), el.findtext("voice")].append((el.findtext("pitch/step"), int(num(el, "pitch/alter")), int(num(el, "pitch/octave"))))
                elif el.tag == "note":
                    d = num(el, "duration") / div
                    if el.find("chord") is None: last, t = t, t + d
                    p = el.find("pitch")
                    pitch = p is not None and (p.findtext("step"), int(num(p, "alter")), int(num(p, "octave"))) or None
                    xy = next((tuple(map(int, SPAN.search(c.text).groups())) for c in el.iter(etree.Comment) if SPAN.search(c.text or "")), None)
                    staff_notes[base + int(num(el, "staff", 1))].append(dict(
                        voice=int(num(el, "voice", 1)), start=last, dur=d, pitch=pitch, xy=xy, whole=el.findtext("type") in ("whole", "breve"),
                        tie=any(x.get("type") == "start" for x in el.iter("tie", "tied")), slur=any(x.get("type") == "start" for x in el.iter("slur")), slur_end=any(x.get("type") == "stop" for x in el.iter("slur")),
                        accidental=el.findtext("accidental"), grace=small.pop((el.findtext("staff"), el.findtext("voice")), []),
                        signs=SMALL_SIGNS & {x.tag for x in el.iterfind("notations/articulations/*")}, fermata=next(el.iter("fermata"), None) is not None,
                        breath=next((k for k in ("breath-mark", "caesura") if next(el.iter(k), None) is not None), None)))
        base += staves
    return [bars[i] for i in sorted(bars)]


def split_double(bars, beats):
    """Where one staff misses a barline that the other has, it holds two measures in one and runs a measure ahead. Undo that."""
    staves = sorted({s for _, notes in bars for s in notes})
    used = {s: max((i for i, (_, notes) in enumerate(bars) if notes.get(s)), default=-1) for s in staves}
    for s in staves:
        time = beats
        for i, (attrs, notes) in enumerate(bars):
            if "time" in attrs: time = F(attrs["time"][0] * 4, attrs["time"][1])
            mine = notes.get(s, [])
            if used[s] >= max(used.values()): break
            if not mine or max(n["start"] + n["dur"] for n in mine) != 2 * time or any(n["start"] < time < n["start"] + n["dur"] for n in mine): continue
            late = [dict(n, start=n["start"] - time) for n in mine if n["start"] >= time]
            for j in range(used[s], i, -1): bars[j + 1][1][s] = bars[j][1][s]
            notes[s], bars[i + 1][1][s] = [n for n in mine if n["start"] < time], late
            used[s] += 1
    return bars


def height(n): return 12 * n["pitch"][2] + SEMITONE[n["pitch"][0]] + n["pitch"][1]


def divided(groups):
    """The (voice, start) of the noteheads on one stem that belong to one singer, because the other sings a note of their own meanwhile."""
    alone = {key: group[0] for key, group in groups.items() if len(group) == 1 and group[0]["pitch"]}
    finish, out = max((n["start"] + n["dur"] for group in groups.values() for n in group), default=0), set()

    def fills(line):
        """Whether these notes and rests follow each other through the whole measure."""
        line = sorted(line, key=lambda n: n["start"])
        return bool(line) and [n["start"] for n in line] + [finish] == [F(0)] + [n["start"] + n["dur"] for n in line]

    for (voice, start), group in groups.items():
        if sum(bool(n["pitch"]) for n in group) < 2: continue
        end = start + min(n["dur"] for n in group)
        others = [n for (v, _), n in alone.items() if v % 2 != voice % 2]
        meanwhile = [n for n in others if n["start"] < end and n["start"] + n["dur"] > start]
        whole = fills([group[0] for (v, _), group in groups.items() if v % 2 != voice % 2])
        if any(n["start"] == start or n["start"] < start and n["start"] + n["dur"] >= end or whole for n in meanwhile): out.add((voice, start))
    return out


def singers(raw, names, page):
    """Give one staff's notes in one bar to its upper and lower singer."""
    lines = {names[0]: [], names[1]: []}
    numbers = sorted({n["voice"] for n in raw})
    groups = defaultdict(list)
    for n in raw: groups[n["voice"], n["start"]].append(n)
    split = divided(groups)
    for (voice, start), group in sorted(groups.items()):
        notes = sorted((n for n in group if n["pitch"]), key=height, reverse=True)
        own = names[0] if voice % 2 else names[1]
        if len(numbers) == 1 and not notes: own = names[0]
        if len(notes) < 2: pairs = [(own, n) for n in group]
        elif (voice, start) in split: pairs = [(own, n) for n in notes]
        else: pairs = [(names[0], notes[0]), (names[1], notes[-1])]
        for name, n in pairs:
            lines[name].append(Note(name, n["start"], n["dur"], n["pitch"], n["tie"], page=page, voice_conf=.99 if len(notes) < 2 else .95))
            lines[name][-1].raw, lines[name][-1].fermata, lines[name][-1].breath = n, n.get("fermata", False), n.get("breath")
            lines[name][-1].signs, lines[name][-1].grace = set(n.get("signs", ())), list(n.get("grace", ()))
    # A single notehead without a stem, or a single rest, stands for both singers when the other has nothing there.
    for a, b in (names, names[::-1]):
        for n in list(lines[a]):
            if (n.raw["whole"] or not n.pitch) and not any(o.start < n.end and n.start < o.end for o in lines[b]):
                twin = Note(b, n.start, n.dur, n.pitch, n.tie, page=page, voice_conf=.8 if n.pitch else .9)
                twin.raw, twin.fermata, twin.breath, twin.signs = n.raw, n.fermata, n.breath, set(n.signs)
                if n.pitch: n.voice_conf = .9
                lines[b].append(twin)
    return lines[names[0]] + lines[names[1]]


def length(token):
    """Quarter notes in a homr rhythm name such as note_4. or rest_12"""
    m = re.fullmatch(r"(note|rest)_(\d+)(\.*)", token)
    if not m or m[2] == "0": return None
    return F(4, int(m[2])) * (2 - F(1, 2 ** len(m[3])))


ALTER = {"_": 0, ".": 0, "N": 0, "#": 1, "b": -1, "##": 2, "bb": -2}


def add_scores(note, scores, down):
    """Turn homr's certainty about each symbol into the note's confidence and its other possible readings."""
    if not scores: return
    (rhythm, p), (rhythm2, p2) = scores["rhythm"]
    note.rhythm_conf = round(.99 * min(1, p / .88), 3)  # homr's rhythm scores top out near .9 when it is certain
    if length(rhythm2) and p2 > .02: note.other_durations = [(length(rhythm2), p2)]
    if not note.pitch: return
    (pitch, q), (pitch2, q2) = scores["pitch"]
    (acc, r), (acc2, r2) = scores["accidental"]
    note.pitch_conf = round(.99 * q * r, 3)
    if q2 > .05 and re.fullmatch(r"[A-G]\d", pitch2):
        note.other_pitches.append(((pitch2[0], note.pitch[1], int(pitch2[1]) - down), q2))
    if r2 > .05 and acc2 in ALTER and ALTER[acc2] != note.pitch[1]:
        note.other_pitches.append(((note.pitch[0], ALTER[acc2], note.pitch[2]), r2))


def bars_from_homr(path, page, before=None):
    """Bars of one page. `before` is the last bar of the page before, which carries key and meter forward."""
    side = pathlib.Path(path).with_suffix(".json")
    extra = json.loads(side.read_text()) if side.exists() else {}
    fifths, time = (before.fifths, before.time) if before else (0, (4, 4))
    out, clefs = [], {}
    for attrs, staves in split_double(raw_bars(etree.parse(str(path)).getroot()), F(time[0] * 4, time[1])):
        fifths, time = attrs.get("fifths", fifths), attrs.get("time", time)
        clefs.update(attrs.get("clefs", {}))
        notes = []
        for staff, names in STAFF_VOICES.items():
            mine = singers(staves.get(staff, []), names, page)
            sign, shift = clefs.get(staff, ("G" if staff == 1 else "F", 0))
            down = staff == 1 and sign == "G" and shift == 0  # men's voices sound an octave below a plain treble clef
            for n in mine:
                if n.pitch and down: n.pitch, n.grace = (*n.pitch[:2], n.pitch[2] - 1), [(s, a, o - 1) for s, a, o in n.grace]
                if n.raw["xy"]:
                    # homr names pitches as written, so an 8 under the clef also counts here
                    add_scores(n, extra.get("scores", {}).get("%d,%d" % n.raw["xy"]), 1 if sign == "G" and staff == 1 else 0)
            notes += mine
        signs = attrs.get("signs", {})
        out.append(Bar(fifths, time, notes, page, left=list(signs.get("left", {}).values()), right=list(signs.get("right", {}).values()),
                       marks=[(place, "P1" if staff == 1 else "P2", text) for staff, place, text in attrs.get("loud", [])]))
    close_gaps(out)
    return out


def join_ties(bars):
    """homr sometimes writes a tie as a slur. A slur straight to the same pitch is a tie, and a tie to another pitch is not."""
    for v in "TLRB":
        strikes = [list(g) for bar in bars for _, g in groupby(bar.line(v), key=lambda n: n.start)]
        for strike, after in zip(strikes, strikes[1:] + [[]]):
            for n in strike: n.tie = bool(n.pitch) and any(o.pitch == n.pitch for o in after) and (n.tie or n.raw["slur"])


def close_gaps(bars):
    """Where the notes of a line fill their measure exactly but leave gaps between them, let each begin where the last one ends.

    homr can give the noteheads of one stem different lengths, and then what follows begins too late."""
    for bar in bars:
        for v in "TLRB":
            strikes = [list(g) for _, g in groupby(bar.line(v), key=lambda n: n.start)]
            if any(len({n.dur for n in strike}) > 1 for strike in strikes) or sum(s[0].dur for s in strikes) != bar.length: continue
            t = F(0)
            for strike in strikes:
                for n in strike: n.start = t
                t += strike[0].dur


def repair_lengths(bars, issues):
    """If one line in a bar has the wrong length and homr's second choice for exactly one symbol makes it right, take it.

    The change rests on the printed meter and on the page image, never on the harmony, and it is always reported.
    """
    for i, bar in enumerate(bars):
        if i == 0 and len({bar.filled(v) for v in "TLRB"}) == 1: continue  # a pickup
        for v in "TLRB":
            got = bar.filled(v)
            if got is None or got == bar.length or not bar.line(v): continue
            fits = [(n, d) for n in bar.line(v) for d, _ in n.other_durations if got - n.dur + d == bar.length]
            if len(fits) != 1: continue
            note, dur = fits[0]
            for later in bar.line(v):
                if later.start > note.start: later.start += dur - note.dur
            note.other_durations = [(note.dur, .4)]
            note.dur, note.rhythm_conf = dur, .6
            issues.append(("low-confidence", [note], "The length was changed to the reader's second choice so that the measure adds up.", bar))


def join_split(bars):
    """A measure broken over two lines, or by a double bar, reads as two short bars. Join them again.

    homr may give the second half a meter of its own, such as 2/4, when it starts a page.
    """
    def size(bar):
        sizes = {bar.filled(v) for v in "TLRB"}
        return sizes.pop() if len(sizes) == 1 else None

    out = []
    for i, bar in enumerate(bars):
        a, b = size(out[-1]) if out else None, size(bar)
        # the first bar of a song may be a true pickup, whose missing beats are at the end of a later line
        if len(out) > 1 and a and b and a < out[-1].length and a + b == out[-1].length and (out[-1].time == bar.time or b == bar.length):
            for n in bar.notes: n.start += a
            out[-1].notes += bar.notes
            out[-1].right = bar.right
            out[-1].marks += [(place + a, part, text) for place, part, text in bar.marks]
            out[-1].seen += bar.seen
        else: out.append(bar)
    return out


def layout_of(path):
    """(staves, noteheads, system number of each bar) for a page."""
    side = json.loads(pathlib.Path(path).with_suffix(".json").read_text())
    systems, k = [], 0
    longest = max((p.findall("measure") for p in etree.parse(str(path)).getroot().iter("part")), key=len)
    for i, m in enumerate(longest):
        k += bool(i) and m.find("print[@new-system='yes']") is not None
        systems.append(k)
    return sorted(side["staves"], key=lambda s: sum(p[1] for p in s) / len(s)), side.get("heads", []), systems
