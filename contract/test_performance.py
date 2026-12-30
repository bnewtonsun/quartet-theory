"""Tests for the order, the speed and the loudness. Run: python -m pytest contract"""
import json
from fractions import Fraction as F
from pathlib import Path

import pytest

import performance as p
from edits import apply_marks

CASES = json.loads(Path(__file__).with_name("performance-cases.json").read_text(encoding="utf-8"))
SCORE = """<score-partwise version="4.0"><part-list/>{}</score-partwise>"""


def bars(case):
    out = []
    for i, b in enumerate(case["bars"]):
        marks = [(F(at), "P1", text) for at, text in b.get("marks", [])] + [(F(at), "P2", text) for at, text in b.get("lower", [])]
        out.append(dict(at=F(4 * i), size=F(4), cut=b.get("cut", False), compound=b.get("compound", False), marks=marks, held=[F(x) for x in b.get("held", [])], onsets=[F(x) for x in b.get("onsets", range(4))]))
    return out


@pytest.mark.parametrize("case", CASES["order"], ids=lambda c: " | ".join(c["signs"]))
def test_the_order(case): assert p.play_order([s.split() for s in case["signs"]]) == case["sung"]


@pytest.mark.parametrize("case", CASES["pace"], ids=lambda c: c["what"])
def test_the_speed(case):
    got = [[float(at), bpm] for at, bpm in p.paces(bars(case), p.main_speed(bars(case), case["bpm"]))]
    assert got[-1] == case["last"] if "last" in case else got == case["speeds"]


@pytest.mark.parametrize("case", CASES["loudness"], ids=lambda c: c["what"])
def test_the_loudness(case):
    for part, name in (("P1", "upper"), ("P2", "lower")):
        if name in case: assert [[float(at), db] for at, db in p.loudness(bars(case), part)] == case[name]


def test_a_stressed_note(): assert p.stress(bars(CASES["stress"]), "P1") == {F(at): db for at, db in CASES["stress"]["upper"]}


def test_signs_and_marks_are_read_from_a_score(tmp_path):
    bar = '<barline location="{}">{}</barline>'
    upper = ('<measure id="m1"><attributes><divisions>2</divisions></attributes>' + bar.format("left", '<repeat direction="forward"/>')
             + '<direction><direction-type><segno/></direction-type><sound segno="segno"/></direction><direction><direction-type><words>rit.</words></direction-type><offset>3</offset></direction><note id="a"><duration>8</duration></note></measure>'
             '<measure id="m2">' + bar.format("left", '<ending number="1, 2" type="start"/>') + '<note id="b"><duration>4</duration></note><direction><direction-type><dynamics><mf/></dynamics></direction-type></direction><note id="c"><duration>4</duration></note></measure>'
             '<measure id="m3"><direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>60</per-minute></metronome></direction-type><sound tempo="120"/></direction>'
             + bar.format("right", '<ending number="1, 2" type="stop"/><repeat direction="backward" times="3"/>') + '</measure><measure id="m4"/>')
    lower = '<measure id="m1">' + bar.format("left", '<repeat direction="forward"/>') + "</measure>"
    file = tmp_path / "s.musicxml"
    file.write_text(SCORE.format(f'<part id="P1">{upper}</part><part id="P2">{lower}</part>'))
    signs, marks = p.read_marks(file)
    assert signs == {"m1": ["repeat-start", "segno"], "m2": ["ending-1-2"], "m3": ["ending-1-2", "repeat-end-3"], "m4": []}
    assert marks == {"m1": [(F(3, 2), "P1", "rit.")], "m2": [(F(2), "P1", "mf")], "m3": [(F(0), "P1", "= 120")], "m4": []}


PERSON, AI = dict(by=dict(kind="person")), dict(by=dict(kind="ai", name="x"))
def signs(before, after, m="m1", **k): return dict(id="e", op="set", field="signs", at=dict(measureId=m, offset="0"), before=before, after=after, **k)
def mark(before, after, **k): return dict(id="e", op="set", field="mark", at=dict(measureId="m1", offset="1"), before=before, after=after, **k)


@pytest.mark.parametrize("edits, fault", [
    ([signs("segno", "segno fine", **PERSON)], None), ([signs("", "fine", **PERSON)], "expects no signs but m1 has segno"),
    ([signs("segno", "fine segno")], "out of order"), ([signs("segno", "loop")], "unknown"), ([signs("", "", m="m9")], "does not have"),
    ([signs("segno", "", **PERSON), signs("", "segno", **AI)], "override a person"),
    ([signs("segno", "", status="proposed", **AI), dict(id="r", op="reject", answers="e", **PERSON), signs("segno", "", **AI)], "override a person"),
    ([mark("rit.", "accel.", **PERSON), mark("accel.", "")], None), ([mark("", "mf")], None), ([mark("p", "mf")], "expects p"), ([mark("", "hello")], "does not know"),
])
def test_corrections_of_signs_and_marks(edits, fault):
    problems, *_ = apply_marks(edits, dict(m1=["segno"]), dict(m1=[(F(1), "P1", "rit.")]))
    assert fault in problems[0] if fault else problems == []
