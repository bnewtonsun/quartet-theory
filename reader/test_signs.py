"""Tests of the signs for the order of singing, and of marks for tempo, loudness and expression."""
import pathlib
import sys
from fractions import Fraction as F

import cv2
import numpy as np
import pytest

HERE = pathlib.Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent / "contract")]

import agree, lyrics, performance, scan, signs, verses
from score import Score, finish, musicxml
from signs import Sign
from test_reader import STAVES, bar, sing
from words import Word


def song(count, **seen):
    """Bars where `seen` puts a sign on the barline before a measure: song(8, b3=("segno", ""))"""
    bars = [bar() for _ in range(count)]
    for where, sign in seen.items():
        k = int(where[1:])
        if k < count: bars[k].seen.append(("start", Sign(*sign)))
        else: bars[-1].seen.append(("end", Sign(*sign)))
    return bars


def order(bars, tmp_path):
    """(measures as sung, messages), through the file and the shared rules."""
    issues = []
    signs.settle(bars, issues)
    verses.settle(bars, issues)
    done = finish(Score(bars, [], issues))
    (tmp_path / "s.musicxml").write_text(musicxml(done), encoding="utf-8")
    found, _ = performance.read_marks(tmp_path / "s.musicxml")
    return "".join(str(k) for k in performance.play_order(list(found.values()))), [i[2] for i in done.issues]


@pytest.mark.parametrize("count, seen, sung", [
    (8, dict(b2=("segno",), b6=("dal-segno", "D.S. al Coda"), b4=("to-coda", "To Coda"), b7=("coda", "Coda")), "012345237"),
    (8, dict(b2=("segno",), b6=("dal-segno", "D.S. al Coda"), b4=("coda",), b7=("coda",)), "012345237"),  # signs only
    (8, dict(b2=("segno",), b6=("segno",), b4=("coda",)), "012345234567"),  # nowhere to go to: reported, not guessed
    (8, dict(b2=("segno",), b6=("segno",)), "012345234567"),  # a second sign and no words
    (5, dict(b5=("da-capo", "D.C. al Fine"), b2=("fine", "Fine")), "0123401"),
    (5, dict(b5=("da-capo", "D.C.")), "0123401234"),
    (4, dict(b4=("dal-segno", "D.S. al Fine")), "0123"),  # no sign to go back to
    (4, dict(b1=("coda",)), "0123"),
])
def test_the_signs_lead_the_singers(count, seen, sung, tmp_path):
    got, messages = order(song(count, **seen), tmp_path)
    assert got == sung and len(messages) >= 1  # what was understood, or what was not


def test_the_message_names_the_measures(tmp_path):
    _, messages = order(song(8, b2=("segno",), b6=("dal-segno", "D.S. al Coda"), b4=("coda",), b7=("coda",)), tmp_path)
    assert messages == ["From the end of measure 6, the song goes back to the sign at measure 3, and from the end of measure 4 on to the coda at measure 8. Compare this with the page."]


def test_dc_beside_a_repeat_sign_is_not_a_second_return(tmp_path):
    bars = song(4, b4=("da-capo", "D.C."))
    bars[3].right = [("repeat", "backward")]
    assert order(bars, tmp_path) == ("01230123", [])


def page(kind, x, y, tilt=0, font="bravura"):
    """A page with two staves and one sign."""
    img = np.full((500, 1000), 255, np.uint8)
    for top in (100, 300):
        for k in range(5): img[top + 10 * k, :] = 0
    shape = cv2.imread(str(HERE / "shapes" / f"{kind}-{font}.png"), 0)
    shape = cv2.resize(shape, (round(shape.shape[1] / 2), 30), interpolation=cv2.INTER_AREA)
    shape = cv2.warpAffine(shape, cv2.getRotationMatrix2D((shape.shape[1] / 2, 15), tilt, 1), shape.shape[::-1], borderValue=255)
    h, w = shape.shape
    img[y:y + h, x:x + w] = np.minimum(img[y:y + h, x:x + w], shape)
    return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)


@pytest.mark.parametrize("kind", ["segno", "coda"])
def test_signs_are_found_by_their_shape(kind):
    found = signs.find(page(kind, 400, 50, tilt=4), STAVES, [])
    assert [(k, round(x, -1)) for k, x, _ in found] == [(kind, 410)]
    assert signs.find(page(kind, 400, 200), STAVES, []) == []  # between the staves there are only words


def test_letters_and_noteheads_are_no_signs():
    img = np.full((500, 1000, 3), 255, np.uint8)
    cv2.putText(img, "S O 8 9 5 6 % & Q @ B", (50, 80), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 0, 0), 2)
    cv2.ellipse(img, (800, 60), (15, 11), -20, 0, 360, (0, 0, 0), 3)
    assert signs.find(img, STAVES, []) == []


def words(text, x, y, line=1):
    out = []
    for w in text.split():
        out.append(Word(w, x, y - 8, x + 11 * len(w), y + 8, .9, line))
        x += 11 * len(w) + 6
    return out


def test_instructions_are_taken_out_of_the_words():
    for text, kind in (("D.S. al Coda", "dal-segno"), ("D. C. al Fine", "da-capo"), ("To Coda", "to-coda"), ("Fine", "fine"), ("CODA", "coda")):
        left, found = signs.take_words(words(text, 500, 70), STAVES)
        assert left == [] and [(f[0], f[1]) for f in found] == [(kind, text)]
    for text in ("fine", "Coda is a word", "Fine day", "DC"): assert signs.take_words(words(text, 500, 70), STAVES)[1] == []
    assert signs.take_words(words("Fine", 500, 200) , [STAVES[0], [(0, 300, 340), (999, 300, 340)]])[1] == []  # a sung word


def test_marks_stand_at_their_note_and_are_not_sung(tmp_path):
    b, left = sing([(70, "rit.@600"), (200, "Glo@200 ri@400 a@600")])
    assert b.marks == [(F(2), "P1", "rit.")] and not any(n.lyrics for n in b.line("T"))
    b, _ = sing([(70, "INTRO:@200 freely@300"), (200, "Glo@200")])
    assert b.marks == [(F(0), "P1", "INTRO:"), (F(0), "P1", "freely")]
    b.marks.append((F(1), "P2", "mf"))
    (tmp_path / "s.musicxml").write_text(musicxml(finish(Score([b]))), encoding="utf-8")
    assert performance.read_marks(tmp_path / "s.musicxml")[1]["m1"] == [(0, "P1", "INTRO:"), (0, "P1", "freely"), (1, "P2", "mf")]


HOMR = """<score-partwise><part><measure><attributes><divisions>1</divisions></attributes>
 <direction><direction-type><dynamics><f/></dynamics></direction-type></direction>
 <note><grace/><pitch><step>B</step><octave>3</octave></pitch><voice>1</voice><staff>1</staff></note>
 <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff>
 <notations><articulations><accent/><staccato/></articulations></notations></note></measure></part>
 <part><measure><note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note></measure></part></score-partwise>"""


def test_small_signs_count_when_both_readings_have_them(tmp_path):
    (tmp_path / "a.musicxml").write_text(HOMR)
    (tmp_path / "b.musicxml").write_text(HOMR.replace("<staccato/>", "").replace("<f/>", "<p/>"))
    read = lambda name: scan.bars_from_homr(tmp_path / f"{name}.musicxml", 1)
    both = agree.combine(read("a"), read("a"), [])[0]
    assert both.marks == [(0, "P1", "f")]
    note = both.line("T")[0]
    assert note.signs == {"accent", "staccato"} and note.grace == [("B", 0, 2)]
    xml = musicxml(finish(Score([both])))
    assert "<dynamics><f/></dynamics>" in xml and xml.count("<grace") == 1 and "<accent/><staccato/>" in xml
    unsure = agree.combine(read("a"), read("b"), [])[0]
    assert unsure.marks == [] and unsure.line("T")[0].signs == {"accent"}


@pytest.mark.parametrize("line, slides", [("straight", True), ("wavy", True), (None, False)])
def test_a_line_between_two_notes_is_a_slide(line, slides):
    img = cv2.cvtColor(np.full((500, 1000), 255, np.uint8), cv2.COLOR_GRAY2BGR)
    for k in range(5): img[100 + 12 * k:102 + 12 * k, :] = 0
    b = bar(durs=(2, 2))
    b.notes = b.line("T")
    first, second = b.notes
    second.pitch = ("G", 0, 3)
    for n, x, y in ((first, 300, 112), (second, 460, 148)):
        n.x, n.y, n.located, n.box = x, y, True, (0, 0, 0, 1.1 * 12 / 500)
        cv2.ellipse(img, (x, y), (8, 6), -20, 0, 360, (0, 0, 0), -1)
    if line == "straight": cv2.line(img, (316, 114), (444, 144), (0, 0, 0), 2)
    if line == "wavy": cv2.polylines(img, [np.array([(x, round(112 + 36 * (x - 300) / 160 + 4 * np.sin(x / 2.5))) for x in range(316, 444)])], False, (0, 0, 0), 2)
    signs.slides(img, [b])
    assert first.slide == slides
    if slides: assert musicxml(finish(Score([b]))).count("<slide ") == 2


def paper():
    """An empty page with the two staves of STAVES."""
    img = np.full((500, 1000), 255, np.uint8)
    for top in (100, 300):
        for k in range(5): img[top + 10 * k, :] = 0
    return img


def draw_hairpin(img, x0, x1, y, narrow=0, wide=12):
    """Opens from x0 to x1, or closes when x0 is on the right."""
    for side in (-1, 1): cv2.line(img, (x0, round(y + side * narrow / 2)), (x1, round(y + side * wide / 2)), 60, 1, cv2.LINE_AA)


def placed(img, count=2):
    bars = [bar(durs=(1, 1, 1, 1)) for _ in range(count)]
    for k, b in enumerate(bars):
        b.page = 1
        for n in b.notes: n.x, n.y = 100 + 400 * k + 90 * float(n.start), 120 if n.voice in "TL" else 320
    signs.hairpins(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), STAVES, bars, 1)
    return bars


def test_hairpins_begin_and_end_at_their_notes(tmp_path):
    img = paper()
    draw_hairpin(img, 100, 280, 70)
    draw_hairpin(img, 590, 370, 72)
    draw_hairpin(img, 510, 680, 370)
    bars = placed(img)
    assert bars[0].marks == [(F(0), "P1", "crescendo hairpin"), (F(2), "P1", "hairpin ends"), (F(3), "P1", "diminuendo hairpin")]
    assert bars[1].marks == [(F(1), "P1", "hairpin ends"), (F(0), "P2", "crescendo hairpin"), (F(2), "P2", "hairpin ends")]
    (tmp_path / "s.musicxml").write_text(musicxml(finish(Score(bars))), encoding="utf-8")
    assert performance.read_marks(tmp_path / "s.musicxml")[1]["m1"] == bars[0].marks


def test_a_hairpin_that_is_cut_at_the_end_of_a_line_is_found_by_its_two_lines():
    img = paper()
    draw_hairpin(img, 990, 700, 70, narrow=8, wide=16)
    assert [(f[0], f[4]) for f in signs.find_hairpins(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), STAVES)] == [("diminuendo", True)]


def test_other_lines_are_no_hairpins():
    img = paper()
    cv2.line(img, (100, 60), (300, 60), 0, 1)  # two level lines, such as an ending's bracket
    cv2.line(img, (100, 72), (300, 72), 0, 1)
    cv2.ellipse(img, (450, 80), (80, 14), 0, 180, 360, 0, 2)  # a slur
    cv2.line(img, (600, 80), (760, 66), 0, 5)  # a beam
    cv2.putText(img, "<> rit. VAW", (800, 75), cv2.FONT_HERSHEY_SIMPLEX, .6, 0, 1)
    draw_hairpin(img, 300, 500, 120)  # inside a staff
    assert signs.find_hairpins(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), STAVES) == []


@pytest.mark.parametrize("drawn, slides", [(1, True), (-1, False), (0, False)])
def test_a_straight_slide_of_one_step_is_seen_between_the_staff_lines(drawn, slides):
    img = paper()
    b = bar(durs=(2, 2))
    b.notes = b.line("T")
    first, second = b.notes
    second.pitch = ("B", 0, 3)
    for n, x, y in ((first, 300, 110), (second, 420, 115)):
        n.x, n.y, n.located, n.box = x, y, True, (0, 0, 0, 1.1 * 10 / 500)
        cv2.ellipse(img, (x, y), (7, 5), -20, 0, 360, 0, -1)
    if drawn: cv2.line(img, (312, 112 - drawn * 2), (408, 112 + drawn * 3), 0, 1, cv2.LINE_AA)
    signs.slides(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), [b], STAVES)
    assert first.slide == slides


@pytest.mark.parametrize("drawn, y, kept", [("comma", 88, True), ("comma", 112, False), ("dots", 0, False), ("words", 0, False), (None, 0, False), ("caesura", 0, True)])
def test_a_breath_mark_stays_only_where_the_page_shows_one(drawn, y, kept):
    img = paper()
    b = bar(durs=(2, 2))
    for n in b.notes:
        top = 100 if n.voice in "TL" else 300
        n.x, n.y, n.located = (300 if n.start == 0 else 420), top + (5 if n.voice in "TR" else 15), True
        cv2.ellipse(img, (n.x, n.y), (7, 5), -20, 0, 360, 0, -1)
        cv2.line(img, (n.x + 6, n.y), (n.x + 6, n.y - 35), 0, 1)
    if drawn == "comma":
        cv2.circle(img, (370, y), 3, 0, -1)
        cv2.line(img, (372, y), (368, y + 8), 0, 2)
    if drawn == "dots":
        for at in (105, 115): cv2.circle(img, (316, at), 2, 0, -1)  # a dotted note
    if drawn == "words": cv2.putText(img, "in re-ply", (300, 165), cv2.FONT_HERSHEY_SIMPLEX, .5, 0, 1)
    if drawn == "caesura":
        for x in (366, 373): cv2.line(img, (x, 112), (x + 6, 88), 0, 2)
    first = b.line("T")[0]
    first.breath = "caesura" if drawn == "caesura" else "breath-mark"
    signs.breaths(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), [b], STAVES)
    assert bool(first.breath) == kept
