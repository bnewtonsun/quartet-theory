"""Moves a song to another key, as `transpose` in corrections.json asks. contract/README.md states the same rules in words.

Every note moves by one interval, counted in letters and half steps. A step on the line of fifths (F C G D A E B, then with sharps)
holds the letter and its sign together, so moving along it keeps both right."""
import re

from lxml import etree

LINE = "FCGDAEB"
MOST = 6  # a key signature with more sharps or flats gives way to the other spelling of the same key
SCALES = dict(lydian=1, major=0, mixolydian=-1, dorian=-2, minor=-3, phrygian=-4, locrian=-5)
SEMITONE = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
EVENTS = ("note", "backup", "forward")


def signatures(part):
    """{measure id: the key signatures that hold in it, in sharps, or in flats below 0}, the one at its start first."""
    now, out = 0, {}
    for m in part.iter("measure"):
        held, begun = [], False
        for el in m:
            if el.tag in EVENTS and not begun: begun, held = True, held + [now]
            for fifths in el.findall("key/fifths") if el.tag == "attributes" else ():
                now = int(fifths.text)
                if begun: held.append(now)
        out[m.get("id")] = held if begun else [now]
    return out


def shifts(keys, semitones):
    """{measure id: how many fifths every name moves}, from the signatures of the first part."""
    furthest = lambda held, by: max(abs(k + by) for k in held)
    up = semitones * 7 % 12
    cost = lambda by: (sum(furthest(held, by) > MOST for held in keys.values()), sum(abs(held[0] + by) for held in keys.values()))
    whole = up if up == 0 or cost(up) < cost(up - 12) else up - 12
    fit = lambda held: whole if not whole or furthest(held, whole) <= MOST else min((whole, whole - 12, whole + 12), key=lambda by: furthest(held, by))
    return {m: fit(held) for m, held in keys.items()}


def read_shifts(path, semitones, corrected=None):
    """`corrected` has the signature of each measure when a correction changed any of them."""
    keys = signatures(next(etree.parse(str(path)).getroot().iter("part")))
    return shifts({m: [corrected[m]] for m in keys} if corrected else keys, semitones)


def spell(at): return LINE[(at + 1) % 7], (at + 1) // 7


def place(name): return LINE.index(name[0]) - 1 + 7 * (name.count("#") - name[1:].count("b"))


def sign(alter): return "#" * alter if alter > 0 else "b" * -alter


def move_pitch(pitch, fifths, semitones):
    """B3 up a whole step is C#4 and never Db4."""
    name, octave = pitch[:-1], int(pitch[-1])
    at = place(name) + fifths
    if at > 19: at -= 12  # there is no sign for three sharps or flats
    if at < -15: at += 12
    letter, alter = spell(at)
    sound = 12 * octave + SEMITONE[name[0]] + name.count("#") - name[1:].count("b") + semitones
    return f"{letter}{sign(alter)}{(sound - SEMITONE[letter] - alter) // 12}"


def move_root(name, fifths, least, most):
    root = re.match(r"[A-G](##?|bb?)?", name)[0]
    at = place(root) + fifths
    while at > most: at -= 12
    while at < least: at += 12
    letter, alter = spell(at)
    return letter + sign(alter) + name[len(root):]


def move_chord(name, fifths):
    """A root never gets a double sharp or flat, and every note of the chord can be written."""
    if name == "N.C.": return name
    narrow = name[1:].lstrip("#b").startswith(("dim", "aug"))
    return move_root(name, fifths, *((-6, 11) if narrow else (-8, 12)))


def move_key(name, fifths):
    """The signature of a named key never has more than seven sharps or flats."""
    scale = SCALES.get(name.split(" ")[1], 0)
    return move_root(name, fifths, -7 - scale, 7 - scale)


def move_name(field, name, fifths): return name if field == "melody" else (move_chord if field == "chord-name" else move_key)(name, fifths)
