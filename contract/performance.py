"""How printed marks change the singing: the order of the measures, the speed and the loudness.

contract/README.md states the rules in words, performance.json holds the numbers, and performance-cases.json holds
examples that this file and the viewer must both get right."""
import json
import re
from fractions import Fraction
from pathlib import Path

from lxml import etree

RULES = json.loads(Path(__file__).with_name("performance.json").read_text(encoding="utf-8"))
WEDGES = {"crescendo": "crescendo hairpin", "diminuendo": "diminuendo hairpin", "stop": "hairpin ends"}
JUMPS = {"segno": "segno", "coda": "coda", "tocoda": "to-coda", "fine": "fine", "dacapo": "da-capo", "dalsegno": "dal-segno"}  # MusicXML's names and ours
ORDER = ("repeat-start", "ending", "repeat-end", *JUMPS.values())
DYNAMICS = set(RULES["levels"]) | set(RULES["stress"]) - {"accent", "strong-accent"}


# What is printed

def signs_text(signs):
    """The signs of one measure in their fixed order, as a correction writes them."""
    return " ".join(sorted(signs, key=lambda s: next(i for i, name in enumerate(ORDER) if re.fullmatch(name + r"(-\d+)*", s))))


def check_signs(text):
    """Raise ValueError unless this is a list of signs in the fixed order."""
    signs = text.split()
    if any(not re.fullmatch(r"repeat-start|ending(-[1-9])+|repeat-end(-[2-9])?|segno|coda|to-coda|fine|da-capo|dal-segno", s) for s in signs) or signs_text(signs) != text:
        raise ValueError(f"has signs that are unknown or out of order: {text}")


def read_marks(path):
    """({measure id: [signs]}, {measure id: [(place in the measure, part, text)]}). Places are in quarter notes."""
    signs, marks, open_ending = {}, {}, None
    for part in etree.parse(str(path)).getroot().iter("part"):
        div, open_ending = Fraction(1), None
        for m in part.iter("measure"):
            name, t = m.get("id"), Fraction(0)
            mine, words = signs.setdefault(name, []), marks.setdefault(name, [])
            add = lambda s: mine.append(s) if s not in mine else None
            closes = False
            for el in m:
                if el.findtext("divisions"): div = Fraction(el.findtext("divisions"))
                if el.tag in ("backup", "forward"): t += Fraction(el.findtext("duration")) / div * (1 if el.tag == "forward" else -1)
                elif el.tag == "note" and el.find("grace") is None and el.find("chord") is None: t += Fraction(el.findtext("duration")) / div
                elif el.tag == "barline":
                    repeat, ending = el.find("repeat"), el.find("ending")
                    if repeat is not None: add("repeat-start" if repeat.get("direction") == "forward" else "repeat-end" + (f"-{repeat.get('times')}" if repeat.get("times", "2") != "2" else ""))
                    if ending is not None and ending.get("type") == "start": open_ending = "ending-" + "-".join(re.findall(r"\d+", ending.get("number") or "") or "1")
                    elif ending is not None: closes = True
                for sound in [el] if el.tag == "sound" else el.findall("sound"):
                    for key, sign in JUMPS.items():
                        if sound.get(key): add(sign)
                if el.tag == "direction":
                    if el.find("sound") is None or not set(JUMPS) & set(el.find("sound").keys()):
                        if el.find("direction-type/segno") is not None: add("segno")
                        text = " ".join("".join(w.itertext()).strip() for w in el.iter("words")) or " ".join(d.tag for d in el.iterfind("direction-type/dynamics/*") if d.tag in DYNAMICS) or next((WEDGES[w.get("type")] for w in el.iterfind("direction-type/wedge") if w.get("type") in WEDGES), "")
                        rate = el.findtext("direction-type/metronome/per-minute")
                        tempo = next((s.get("tempo") for s in el.iter("sound") if s.get("tempo")), None)
                        if tempo: text = f"{text} = {round(float(tempo))}".strip()
                        elif rate:
                            unit = dict(whole=4, half=2, quarter=1, eighth=.5).get(el.findtext("direction-type/metronome/beat-unit"), 1) * (1.5 if el.find("direction-type/metronome/beat-unit-dot") is not None else 1)
                            text = f"{text} = {round(float(re.sub('[^0-9.]', '', rate)) * unit)}".strip()
                        place = t + Fraction(el.findtext("offset") or 0) / div
                        if text and (place, part.get("id"), text) not in words: words.append((place, part.get("id"), text))
                elif el.tag == "sound" and el.get("tempo"): words.append((t, part.get("id"), f"= {round(float(el.get('tempo')))}"))
            if open_ending: add(open_ending)
            if closes: open_ending = None
    return {m: signs_text(s).split() for m, s in signs.items()}, {m: sorted(w, key=lambda x: x[0]) for m, w in marks.items()}


# The order of the measures

def play_order(signs):
    """The places in `signs`, a list with the signs of each measure, in the order they are sung."""
    has = lambda i, name: name in signs[i]
    ending = [next((tuple(map(int, s.split("-")[1:])) for s in mine if s.startswith("ending")), None) for mine in signs]
    times = [next((int(s.split("-")[2]) if s.count("-") > 1 else 2 for s in mine if s.startswith("repeat-end")), 0) for mine in signs]
    after = lambda i, name: next((k for k in range(i + 1, len(signs)) if has(k, name)), None)
    out, i, section, turn, jumped = [], 0, 0, 1, False
    while i < len(signs) and len(out) < 5000:
        if has(i, "repeat-start") and i != section: section, turn = i, 1
        if ending[i]:
            end = next((k for k in range(i, len(signs)) if ending[k] != ending[i]), len(signs))
            # After a D.C. or D.S. the repeats are not taken again, so only the last ending is sung.
            if (end < len(signs) and ending[end]) if jumped else turn not in ending[i]:
                i = end
                continue
        elif i and ending[i - 1] and not has(i, "repeat-start"): section, turn = i, 1
        out.append(i)
        if jumped and has(i, "fine"): break
        if jumped and has(i, "to-coda") and after(i, "coda") is not None:
            i = after(i, "coda")
            continue
        if times[i] and not jumped:
            most, k = times[i], i
            while k < len(signs) and ending[k]:
                most = max(most, *ending[k])
                k += 1
            if turn < most:
                turn, i = turn + 1, section
                continue
            section, turn = i + 1, 1
        back = 0 if has(i, "da-capo") else next((k for k in range(i, -1, -1) if has(k, "segno")), None) if has(i, "dal-segno") else None
        if back is not None and not jumped:
            jumped, i = True, back
            continue
        i += 1
    return out


# Speed and loudness

def meaning(text, group):
    """The first rule of this group in performance.json that fits a printed text, or None."""
    return next((rule for rule in RULES[group] if re.search(rule["pattern"], text, re.I)), None)


def spoken_once(marks):
    """[(offset, rule, text)] for the marks of one measure that change the speed. One that is printed at both staves counts once."""
    out = []
    for at, part, text in marks:
        rule = meaning(text, "pace")
        if rule and not any(rule is r and part != p for _, r, _, p in out): out.append((at, rule, text, part))
    return [x[:3] for x in out]


def is_known(text): return any(meaning(text, g) for g in ("pace", "feel", "loudness")) or any(w in DYNAMICS for w in text.split())


def swing_of(text):
    """The share of the beat that a mark such as "Swing 60%" gives to the first of two eighths: 0.5 for straight ones. None when it is about something else."""
    feel, percent = meaning(text, "feel"), re.search(r"(\d{2}(?:\.\d+)?) ?%", text)
    if not feel: return None
    return .5 if not feel["swing"] else min(RULES["swingMost"], max(.5, float(percent[1]) / 100)) if percent else RULES["swingFirst"]


def beats(bpm, cut): return bpm * (RULES["cutTime"] if cut else 1)


def speed_of(rule, text, cut):
    """Quarter notes a minute for a mark that names a speed itself."""
    return float(re.search(r"= ?(\d{2,3})", text)[1]) if rule["kind"] == "number" else beats(rule["bpm"], cut)


def main_speed(bars, usual):
    """The first speed that the page names. `bars` are the measures as printed."""
    for bar in bars:
        for _, _, text in bar["marks"]:
            rule = meaning(text, "pace")
            if rule and rule["kind"] in ("number", "steady"): return speed_of(rule, text, bar.get("cut"))
    return float(usual)


def stretch(start, stops):
    """Where a gradual change that begins at `start` ends, and its steps of one quarter note: [(at, share of the change)]."""
    end = min(s for s in (*stops, start + RULES["longestGradual"]) if s > start)
    count = -((start - end) // 1)  # rounded up
    return end, [(start + k, Fraction(k + 1, count)) for k in range(int(count))]


def paces(bars, usual):
    """[(at, quarter notes a minute)] for measures in the order they are sung.

    Each is {at, size, cut, marks: [(offset, part, text)], held: [ends of fermatas], onsets: [starts of notes]}, and `usual` is the main speed.
    `compound` is true where eighth notes are counted, as in 6/8."""
    finish = bars[-1]["at"] + bars[-1]["size"]
    events = [(bar["at"] + at, rule, text, bar.get("cut")) for bar in bars for at, rule, text in spoken_once(bar["marks"])]
    held = [bar["at"] + end for bar in bars for end in bar["held"]]
    steps, steady, now = {bars[0]["at"]: usual}, usual, usual
    for i, (at, rule, text, cut) in enumerate(events):
        if rule["kind"] == "gradual":
            following = [e[0] for e in events[i + 1:] if e[0] > at][:1]
            if at >= finish: continue
            end, parts = stretch(at, following + held + [finish])
            before = now
            for place, share in parts: steps[place] = now = before * (1 + (rule["times"] - 1) * float(share))
            if end not in following: steps[end] = now = before
        else:
            if rule["kind"] in ("number", "steady"): steady = speed_of(rule, text, cut)
            steps[at] = now = steady * rule.get("times", 1)
    places = sorted(steps)
    speed = lambda time: steps[next(p for p in reversed(places) if p <= time)]
    first = .5
    for bar in bars:
        turns = [(at, swing_of(text)) for at, _, text in bar["marks"] if swing_of(text)]
        for beat in range(int(bar["size"])):
            for at, share in turns:
                if at < beat + 1 and at >= beat: first = share
            inside = {x - beat for x in bar["onsets"] if beat < x < beat + 1}
            if first == .5 or bar.get("compound") or inside != {Fraction(1, 2)}: continue
            # The first of two eighths lasts longer, and the beat keeps its length.
            here = bar["at"] + beat
            base = speed(here)
            after = speed(here + 1)
            steps[here], steps[here + Fraction(1, 2)] = base * .5 / first, base * .5 / (1 - first)
            steps.setdefault(here + 1, after)
            places = sorted(steps)
    out = []
    for at in places:
        if at >= finish: continue
        bpm = round(min(400, max(10, steps[at])), 3)
        if not out or out[-1][1] != bpm: out.append((at, bpm))
    return out


def loudness(bars, part):
    """[(at, decibels)] for one part. A mark that is printed at one staff counts for all, unless the other staff has its own in that measure."""
    finish, events = bars[-1]["at"] + bars[-1]["size"], []
    level = lambda text: next((RULES["levels"][w] for w in text.split() if w in RULES["levels"]), None)
    for bar in bars:
        marks = [m for m in bar["marks"] if level(m[2]) is not None or meaning(m[2], "loudness")]
        own = [m for m in marks if m[1] == part]
        events += [(bar["at"] + at, text) for at, _, text in own or marks]
    steps, now = {bars[0]["at"]: 0}, 0
    for i, (at, text) in enumerate(events):
        if level(text) is not None: steps[at] = now = level(text)
        elif at < finish and meaning(text, "loudness")["kind"] != "end":
            later = events[i + 1:]
            end, parts = stretch(at, [e[0] for e in later if e[0] > at][:1] + [finish])
            wait = 1 if any(a == end and level(t) is None and meaning(t, "loudness")["kind"] == "end" for a, t in later) else 0
            following = [(a, t) for a, t in later if end <= a <= end + wait and (level(t) is not None or a > end and meaning(t, "loudness")["kind"] != "end")]
            to = level(following[0][1]) if following else None
            low, high = min(RULES["levels"].values()), max(RULES["levels"].values())
            before, now = now, min(high, max(low, now + meaning(text, "loudness")["add"])) if to is None else to
            steps.update({place: before + (now - before) * float(share) for place, share in parts})
    out = []
    for at in sorted(steps):
        if not out or out[-1][1] != round(steps[at], 2): out.append((at, round(steps[at], 2)))
    return out


def stress(bars, part):
    """{place: decibels} for signs such as sfz that stress the notes that begin there."""
    out = {}
    for bar in bars:
        marks = [(at, p, max((RULES["stress"][w] for w in text.split() if w in RULES["stress"]), default=0)) for at, p, text in bar["marks"]]
        marks = [m for m in marks if m[2]]
        for at, _, db in [m for m in marks if m[1] == part] or marks: out[bar["at"] + at] = db
    return out
