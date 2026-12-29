"""The dashed lines that show where the melody goes, on pages drawn here."""
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

import handover

GAP, TOPS = 14, (200, 420)


def page(systems=1):
    """Two staves for each system, as gray ink on white."""
    img = np.full((900, 1200), 255, np.uint8)
    for s in range(systems):
        for top in TOPS:
            for line in range(5): cv2.line(img, (80, top + 380 * s + line * GAP), (1120, top + 380 * s + line * GAP), 0, 1)
    return img


def note(voice, x, y): return SimpleNamespace(voice=voice, x=x, y=y)


def dashed(img, a, b, dash=11, space=9):
    a, b = np.float64(a), np.float64(b)
    way = (b - a) / np.hypot(*(b - a))
    for at in np.arange(0, np.hypot(*(b - a)) - dash, dash + space):
        cv2.line(img, *(tuple(int(v) for v in np.round(p)) for p in (a + way * at, a + way * (at + dash))), 0, 2)


def notes():
    return dict(tenor=note("T", 500, 205), lead=note("L", 500, 240), bari=note("R", 500, 425), bass=note("B", 500, 470),
                tenor2=note("T", 640, 205), lead2=note("L", 640, 236), bari2=note("R", 640, 420), bass2=note("B", 640, 466))


def order(n): return [(i // 4, x) for i, x in enumerate(n.values())]


def lines(img, *systems): return handover.settle(handover.find(handover.ink_of(img), systems, GAP))
def found(img, *systems): return [line[:2] for line in lines(img, *systems)]


def test_a_line_leads_from_the_lead_to_the_bass():
    img, n = page(), notes()
    dashed(img, (508, 250), (634, 454))
    assert found(img, order(n)) == [(n["lead"], n["bass2"])]


def test_a_line_within_one_staff():
    img, n = page(), notes()
    n["tenor2"].y = 140
    dashed(img, (512, 236), (630, 146))
    assert found(img, order(n)) == [(n["lead"], n["tenor2"])]


def test_the_melody_leaves_the_singer_who_has_it():
    img, n = page(), notes()
    later = dict(bari3=note("R", 800, 452), bass3=note("B", 800, 466), lead4=note("L", 900, 240), tenor4=note("T", 900, 205))
    dashed(img, (508, 250), (634, 454))
    dashed(img, (806, 446), (894, 252))
    where = order(n) + [(2, later["bari3"]), (2, later["bass3"]), (3, later["lead4"]), (3, later["tenor4"])]
    assert found(img, where) == [(n["lead"], n["bass2"]), (later["bass3"], later["lead4"])]


def test_a_line_goes_on_in_the_next_system():
    img = page(2)
    a = dict(lead=note("L", 1050, 240), bass=note("B", 1050, 470))
    b = dict(lead=note("L", 220, 620), bass=note("B", 220, 850))
    dashed(img, (1058, 250), (1115, 345))
    dashed(img, (140, 730), (214, 838))
    systems = [(0, a["lead"]), (0, a["bass"])], [(1, b["lead"]), (1, b["bass"])]
    assert found(img, *systems) == [(a["lead"], b["bass"])]
    np.testing.assert_allclose(lines(img, *systems)[0][2], [(1058, 250, 1115, 345), (140, 730, 214, 838)], atol=18)  # both pieces are told
    alone = page(2)
    dashed(alone, (1058, 250), (1115, 345))
    assert found(alone, *systems) == []


@pytest.mark.parametrize("draw", [
    lambda img: None,
    lambda img: cv2.line(img, (508, 250), (634, 454), 0, 2),  # a line without gaps
    lambda img: dashed(img, (300, 340), (900, 340)),  # level, as under a long word
    lambda img: [cv2.putText(img, "hap - py hol - i - day", (450, 340), cv2.FONT_HERSHEY_SIMPLEX, .8, 0, 2)],
    lambda img: cv2.ellipse(img, (570, 230), (60, 30), 0, 180, 360, 0, 2),
])
def test_other_things_on_the_page_are_no_such_line(draw):
    img = page()
    draw(img)
    assert found(img, order(notes())) == []
