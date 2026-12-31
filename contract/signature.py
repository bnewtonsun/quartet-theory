"""Puts right a key signature that was misread, and the notes under it, as `key-signature` in corrections.json asks.
contract/README.md states the same rules in words, and signature-cases.json keeps the viewer's own copy alike."""
import re
from fractions import Fraction

FLATS = "BEADGCF"
NAMES = {-2: "bb", -1: "b", 0: "", 1: "#", 2: "##"}


def is_signature(e): return e.get("field") == "key-signature" and e["op"] == "set" and e.get("status", "applied") == "applied"


def key_alter(step, fifths): return -1 if step in FLATS[:max(0, -fifths)] else 1 if step in FLATS[::-1][:max(0, fifths)] else 0


def written(part):
    """The signature in each measure, as the file has it. A change inside a measure counts for all of it."""
    now, out = 0, []
    for m in part.findall("measure"):
        for fifths in m.findall("attributes/key/fifths"): now = int(fifths.text)
        out.append(now)
    return out


def wanted(part, edits):
    """The signature of each measure after the corrections."""
    said = {e["at"]["measureId"]: int(e["after"]) for e in edits if is_signature(e)}
    old, now, out = written(part), None, []
    for i, m in enumerate(part.findall("measure")):
        if m.get("id") in said: now = said[m.get("id")]
        elif i and old[i] != old[i - 1]: now = None
        out.append(old[i] if now is None else now)
    return out


def timed(measure):
    """[(time, note)], where a note with a printed sign comes first among those that sound together"""
    t = last = Fraction(0)
    out = []
    for el in measure:
        length = Fraction(el.findtext("duration") or 0)
        if el.tag == "backup": t -= length
        elif el.tag == "forward": t += length
        elif el.tag == "note":
            chord = el.find("chord") is not None
            out.append((last if chord else t, el))
            if not chord and el.find("grace") is None: last, t = t, t + length
    return sorted(out, key=lambda x: (x[0], x[1].find("accidental") is None))


def correct(part, edits):
    """({measure id: signature}, {note id: pitch}) with only the measures and notes that change"""
    if not any(e.get("field") == "key-signature" for e in edits): return {}, {}
    found = {}  # what the first correction of a note found there
    for e in edits:
        if e.get("field") == "pitch" and e["op"] in ("set", "confirm") and e.get("status", "applied") == "applied" and e.get("before"): found.setdefault(e.get("noteId"), e["before"])
    old, now, held, pitches = written(part), wanted(part, edits), {}, {}
    for i, m in enumerate(part.findall("measure")):
        signed = {}
        for _, note in timed(m):
            if note.find("pitch") is None: continue
            step, octave, was = note.findtext("pitch/step"), note.findtext("pitch/octave"), int(note.findtext("pitch/alter") or 0)
            grace, sign = note.find("grace") is not None, note.find("accidental") is not None
            line, own = (note.findtext("staff"), step, octave), (note.findtext("voice"), step, octave)
            before, now_is = held.get(own), was
            if before and before[0] == was and not sign and not grace: now_is = before[1]
            elif sign or was != signed.get(line, key_alter(step, old[i])):
                if not grace: signed[line] = was
            elif line not in signed: now_is = key_alter(step, now[i])
            settled = re.fullmatch(r"([A-G])([#b]*)(\d)", found.get(note.get("id"), ""))
            if settled and (settled[1], settled[3]) == (step, octave): now_is = len(settled[2]) * (-1 if settled[2].startswith("b") else 1)
            if grace: continue
            held.pop(own, None)
            if note.find("tie[@type='start']") is not None: held[own] = was, now_is
            if now_is != was: pitches[note.get("id")] = step + NAMES[now_is] + octave
    if now == old: return {}, pitches
    return {m.get("id"): fifths for m, fifths in zip(part.findall("measure"), now)}, pitches
