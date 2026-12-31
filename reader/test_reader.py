"""Tests of everything after the model: nothing here runs homr or text recognition."""
import hashlib, json, pathlib, sys
from fractions import Fraction as F

import numpy as np
import pytest

HERE = pathlib.Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent / "contract")]

import agree, locate, lyrics, scan, slurs, timing, validate, verses, words
from kit import compare, engrave, songs
from score import Bar, Note, Score, Text, finish, musicxml, slur_ends, write
from words import Word

CHORD = dict(T=("C", 0, 4), L=("A", 0, 3), R=("F", 0, 3), B=("F", 0, 2))


def bar(change=None, durs=(2, 2)):
    notes = []
    for v, pitch in CHORD.items():
        t = F(0)
        for d in durs:
            notes.append(Note(v, t, F(d), pitch))
            notes[-1].raw = dict(slur=False)
            t += d
    b = Bar(-1, (4, 4), notes)
    if change: change(b)
    return b


def test_output_follows_the_contract(tmp_path):
    short = bar(lambda b: setattr(b.line("L")[1], "dur", F(1)))
    write(finish(Score([bar(), short], [Text("title", "Test & song")])), tmp_path, "x.pdf", "scanned-pdf", 1, "test", "0")
    sha = hashlib.sha256((tmp_path / "score.musicxml").read_bytes()).hexdigest()
    for name in ("analysis", "corrections"):
        data = json.loads((HERE.parent / "contract/sample" / f"{name}.json").read_text())
        data["scoreSha256"] = sha
        for key in ("chords", "progressions", "edits"):
            if key in data: data[key] = []
        (tmp_path / f"{name}.json").write_text(json.dumps(data))
    assert validate.check(tmp_path) == []


def test_a_short_line_is_reported_and_left_alone():
    s = finish(Score([bar(), bar(lambda b: setattr(b.line("L")[1], "dur", F(1)))]))
    assert [(i[0], i[1][0].voice) for i in s.issues] == [("measure-length", "L")]
    assert s.bars[1].line("L")[1].dur == 1


def test_repair_takes_the_only_second_choice_that_fits_and_says_so():
    def change(b): b.line("L")[1].dur, b.line("L")[1].other_durations = F(1), [(F(2), .3)]
    bars, issues = [bar(), bar(change)], []
    scan.repair_lengths(bars, issues)
    assert bars[1].filled("L") == 4 and len(issues) == 1


def test_the_reading_that_fills_the_measure_wins():
    wrong = bar(lambda b: setattr(b.line("B")[0], "dur", F(1)))
    for a, b in ((wrong, bar()), (bar(), wrong)):
        assert agree.combine([a], [b], [])[0].filled("B") == 4


def test_a_pitch_the_readings_dispute_is_reported():
    other = bar(lambda b: setattr(b.line("R")[1], "pitch", ("F", 1, 3)))
    s = finish(Score(agree.combine([bar()], [other], [])))
    assert [(i[0], i[1][0].voice, i[1][0].start) for i in s.issues] == [("low-confidence", "R", 2)]
    assert s.bars[0].line("R")[1].other_pitches


def test_a_guessed_meter_gives_way_to_the_page_before():
    page = [bar() for _ in range(3)]
    for b in page: b.time = (5, 4)
    agree.settle_meter([page], bar())
    assert {b.time for b in page} == {(4, 4)}
    waltz = [bar(durs=(2, 1)) for _ in range(3)]
    for b in waltz: b.time = (3, 4)
    agree.settle_meter([waltz], bar())
    assert {b.time for b in waltz} == {(3, 4)}


@pytest.mark.parametrize("seed", [1, 2])
def test_the_error_counter_finds_nothing_in_the_answer_key_and_one_planted_error(tmp_path, seed):
    text = engrave.musicxml(songs.make_song(seed))
    truth, wrong = tmp_path / "a.musicxml", tmp_path / "b.musicxml"
    truth.write_text(text)
    same = compare.compare(compare.read(truth), compare.read(truth))
    assert compare.summary(same)["errors"] == "0.0%"
    i = text.index("<step>")
    wrong.write_text(text[:i + 6] + "ABCDEFG"["ABCDEFG".index(text[i + 6]) - 1] + text[i + 7:])
    assert compare.summary(compare.compare(compare.read(truth), compare.read(wrong)))["pitch"] != "0.0%"


def test_a_measure_split_over_two_lines_is_joined_but_a_pickup_is_not():
    half = lambda: bar(durs=(1, 1))
    bars = scan.join_split([half(), bar(), half(), half(), bar()])
    assert [b.filled("T") for b in bars] == [2, 4, 4, 4]


def test_a_credit_is_joined_to_the_name_below_it():
    found = lyrics.page_text([Word("Arrangement by", 100, 100, 300, 120, .9, 1), Word("JANE DOE", 120, 125, 280, 145, .9, 2),
                              Word("Copying this music is prohibited", 100, 900, 500, 920, .9, 3)], [], 1, (1000, 1000))
    assert [(t.role, t.text) for t in found] == [("arranger", "Arrangement by JANE DOE"), ("copyright", "Copying this music is prohibited")]


def test_the_lines_of_a_pdfs_own_text_stay_apart_whatever_their_order():
    line = lambda text, x, y, high=20: [Word(t, x + 60 * i, y, x + 60 * i + 50, y + high, .99, 0) for i, t in enumerate(text.split())]
    words = (line("Copyright 1974 Samples", 300, 900) + line("Arranged by", 700, 130) + line("Adam Example", 690, 152) + line("(Down The Hill)", 320, 40)
             + line("RIVER and STARS", 300, 66, 24) + line("3/14/21", 800, 860) + line("Words by Paul", 100, 130) + line("\u0153 \u02d9", 500, 160) + line("b", 400, 100, 90) + line("12", 100, 300))
    found = lyrics.page_text(words, [], 1, (1000, 1000), own=True)
    assert [(t.role, t.text) for t in found] == [("subtitle", "(Down The Hill)"), ("title", "RIVER and STARS"), ("lyricist", "Words by Paul"), ("arranger", "Arranged by Adam Example"),
                                                 ("other", "3/14/21"), ("copyright", "Copyright 1974 Samples")]
    assert [w.text for w in lyrics.signatures(words)] == ["Adam", "Example"]


def test_a_title_can_name_what_a_credit_names():
    words = [Word("THE MUSIC", 300, 60, 700, 90, .99, 0), Word("Stock 12", 800, 20, 900, 35, .99, 0), Word("Words by Paul", 700, 120, 900, 135, .99, 0), Word("Copyright 2020", 400, 900, 600, 912, .99, 0)]
    assert {t.text: t.role for t in lyrics.page_text(words, [], 1, (1000, 1000), own=True)}["THE MUSIC"] == "title"


@pytest.mark.parametrize("font, music", [("ABCDEF+Maestro", True), ("MaestroWide", True), ("OpusStd", True), ("Petrucci", True), ("OpusTextStd", False), ("EngraverTextT", False), ("TimesNewRomanPSMT", False)])
def test_letters_of_a_music_font_are_no_words(font, music):
    assert bool(words.MUSIC.search(font)) == music


def test_signs_of_a_music_font_still_end_a_line(monkeypatch):
    """Otherwise the number of the page and the tenor's words beyond the notes were one line, which passed for a heading."""
    chars = [("4", 0, 100), ("\u0153", 20, 60), ("m", 40, 100), ("y", 46, 100)]
    class Text:
        count_chars = lambda self: len(chars)
        get_text_range = lambda self, i, n: chars[i][0]
        get_charbox = lambda self, i, loose: (chars[i][1], chars[i][2], chars[i][1] + 6, chars[i][2] + 10)
    class Page:
        get_textpage, get_height = lambda self: Text(), lambda self: 200
    monkeypatch.setattr(words, "is_music", lambda text, i: i == 1)
    assert [(w.text, w.line) for w in words.from_pdf(Page(), 1)] == [("4", 0), ("my", 2)]


def test_a_page_whose_staves_have_different_measure_counts_still_has_a_line_for_each(tmp_path):
    part = lambda n: "<part>" + "<measure/>" * n + "</part>"
    (tmp_path / "p.musicxml").write_text(f"<score-partwise>{part(2)}{part(3)}</score-partwise>")
    (tmp_path / "p.json").write_text('{"staves": []}')
    assert len(scan.layout_of(tmp_path / "p.musicxml")[2]) == len(scan.bars_from_homr(tmp_path / "p.musicxml", 1)) == 3


@pytest.mark.parametrize("wrong", [1, 0])
def test_noteheads_settle_the_octave_when_the_clef_was_misread(wrong):
    staves = [[[0, 100, 140], [1000, 100, 140]], [[0, 300, 340], [1000, 300, 340]]]
    bars = [bar(durs=(1, 1, 1, 1)) for _ in range(3)]
    heads = []
    for k, b in enumerate(bars):
        for n in b.notes:
            x = 100 + 300 * k + 60 * int(n.start)
            which = n.voice in "RB"
            heads.append([x, locate.height(n, staves[which], int(which), x), 12, 10])
            n.raw = dict(xy=(x, 0), slur=False)
            if n.voice in "TL": n.pitch = (*n.pitch[:2], n.pitch[2] + wrong)
    locate.locate(bars, staves, heads, (1000, 500), [0, 0, 0])
    assert {n.pitch for b in bars for n in b.line("T")} == {("C", 0, 4)} and all(n.located for b in bars for n in b.notes)


def test_a_missed_barline_in_one_reading_does_not_put_the_rest_of_the_page_in_doubt():
    def song():
        out = [bar() for _ in range(5)]
        for k, b in enumerate(out):
            for n in b.line("T"): n.pitch = ("CDEFG"[k], 0, 4)
        return out
    good, bad = song(), song()
    for n in bad[1].notes: n.start += 4
    bad[0].notes += bad.pop(1).notes
    bad.append(bar())
    for readings in ((good, bad), (bad[:-1], song())):
        s = finish(Score(agree.combine(*readings, [])))
        assert len(s.bars) == 5 and s.issues == []


def test_a_barline_missed_on_one_staff_is_restored():
    notes = lambda *starts: [dict(start=F(t), dur=F(2)) for t in starts]
    bars = [[{}, {1: notes(0, 2), 2: notes(0, 2)}], [{}, {1: notes(0, 2, 4, 6), 2: notes(0, 2)}], [{}, {1: notes(0), 2: notes(0, 2)}], [{}, {2: notes(0, 2)}]]
    out = scan.split_double(bars, F(4))
    assert [[int(n["start"]) for n in b[1][1]] for b in out] == [[0, 2], [0, 2], [0, 2], [0]]


def test_repeats_endings_fermatas_breaths_and_marks_are_kept(tmp_path):
    from lxml import etree
    note = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><notations><articulations><breath-mark/></articulations><fermata/></notations></note>'
    part = f"""<part><measure><attributes><divisions>1</divisions></attributes><barline location="left"><repeat direction="forward"/></barline>{note}
        <barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline></measure></part>"""
    (tmp_path / "p.musicxml").write_text(f"<score-partwise>{part}{part}</score-partwise>")
    bars = scan.bars_from_homr(tmp_path / "p.musicxml", 1)
    bars[0].order["da-capo"] = "D.C. al Fine"
    out = etree.fromstring(musicxml(finish(Score(bars))).encode())
    assert [r.get("direction") for r in out.find("part").iter("repeat")] == ["forward", "backward"]
    assert out.find(".//ending").get("type") == "stop" and out.find(".//sound").get("dacapo") == "yes" and len(list(out.iter("fermata"))) == len(list(out.iter("breath-mark"))) == 4


def test_accidentals_are_written_where_the_pitches_need_them():
    def tune(*pitches, tie=None):
        def change(b):
            for n, p in zip(b.line("T"), pitches): n.pitch = p
            for v in "LRB":
                for n in b.line(v): n.pitch = None
            if tie is not None: b.line("T")[tie].tie = True
        return change
    b4, bn, fs = ("B", -1, 4), ("B", 0, 4), ("F", 1, 4)
    score = Score([bar(tune(b4, bn, bn, b4), (1,) * 4), bar(tune(b4, fs, fs, fs), (1,) * 4), bar(tune(fs, fs), (2, 2))])
    score.bars[1].line("T")[3].tie = True
    out = compare.etree.fromstring(musicxml(finish(score)).encode())
    # One flat in the key: a natural, then the flat again; one sharp per measure; none on the tied note, one after it.
    assert [n.findtext("accidental") for n in out.find("part").iter("note") if n.findtext("voice") == "1"] == [
        None, "natural", None, "flat", None, "sharp", None, None, None, "sharp"]


def test_an_accidental_holds_for_both_singers_on_a_staff():
    def change(b):
        for v in "TL":
            for n in b.line(v): n.pitch = ("F", 1, 4)
        for v in "RB":
            for n in b.line(v): n.pitch = None
    out = compare.etree.fromstring(musicxml(finish(Score([bar(change)]))).encode())
    assert [n.findtext("accidental") for n in out.find("part").iter("note")] == ["sharp", None, None, None]


def test_a_hyphen_standing_alone_is_found_on_the_page_but_a_held_note_line_is_not():
    page = np.full((60, 400, 3), 255, np.uint8)
    page[29:32, 95:102] = page[42:44, 210:290] = 0  # a hyphen, then a line under a held note
    b = bar(durs=(1, 1, 2))
    for v, y in (("T", 5), ("L", 5), ("R", 55), ("B", 55)):
        for n, x in zip(b.line(v), (60, 150, 330)): n.x, n.y = x, y
    words = [Word(t, x - 20, 20, x + 20, 40, .9, 0) for t, x in (("sing", 60), ("ing", 150), ("all", 330))]
    staves = [[(0, 0, 10), (399, 0, 10)], [(0, 50, 60), (399, 50, 60)]]
    lyrics.attach(words, staves, [b], 1, {}, page)
    assert [n.lyrics for n in b.line("L")] == [[("sing", "begin")], [("ing", "end")], [("all", "single")]]


STAVES = [[(0, 100, 140), (999, 100, 140)], [(0, 300, 340), (999, 300, 340)]]


def sing(rows, marks=(), staves=STAVES, count=4, state=None):
    """Attach rows of (y, "text@x ...") to one measure of `count` notes at x = 200, 400, ..."""
    b = bar(durs=(F(4, count),) * count)
    for v, y in (("T", 105), ("L", 130), ("R", 305), ("B", 330)):
        for k, n in enumerate(b.line(v)): n.x, n.y = 200 + 200 * k, y
    words = [Word(t, int(x) - 6 * len(t), y - 10, int(x) + 6 * len(t), y + 10, .95, 10 * r + (k if y > 100 else 0))
             for r, (y, text) in enumerate(rows) for k, (t, x) in enumerate(w.split("@") for w in text.split())]
    spoken = lyrics.marks(words, staves, [b], 1)
    left = lyrics.attach([w for w in words if w not in spoken], staves, [b], 1, {} if state is None else state) + spoken
    return b, left


def test_a_tempo_beside_the_name_of_a_section_is_not_sung():
    b, left = sing([(80, "Slow@210 tempo@390"), (82, "Chorus@800"), (220, "old@200 songs@400 are@600 best@800")])
    assert not any(n.lyrics for n in b.line("T"))
    assert [n.lyrics[0][0] for n in b.line("L")] == ["old", "songs", "are", "best"]
    assert {w.text for w in left} == {"Slow", "tempo", "Chorus"}


def test_the_8_below_a_clef_and_noteheads_are_no_words():
    """A row of such an "o" made the line below it the baritone's."""
    b, _ = sing([(160, "o@60"), (220, "old@200 songs@400 are@600 best@800"), (305, "o@400")])
    assert [n.lyrics[0][0] for n in b.line("L")] == ["old", "songs", "are", "best"]
    assert not any(n.lyrics for v in "TRB" for n in b.line(v))


def test_words_between_two_systems_go_to_the_notes_they_stand_at():
    """High notes push the tenor's words up, so they can be nearer to the bass of the system above."""
    staves = STAVES + [[(0, 500, 540), (999, 500, 540)], [(0, 700, 740), (999, 700, 740)]]
    def attach(height, places):
        one, two = bar(durs=(1,) * 4), bar(durs=(1,) * 4)
        for b, down, shift in ((one, 0, 0), (two, 400, 70)):
            for v, y in (("T", 105), ("L", 130), ("R", 305), ("B", 330)):
                for k, n in enumerate(b.line(v)): n.x, n.y = 200 + 200 * k + shift, y + down
        words = [Word(t, x - 15, height - 10, x + 15, height + 10, .95, 0) for t, x in zip(("dy,", "there's", "the", "mel"), places)]
        lyrics.attach(words, staves, [one, two], 1, {})
        return [[n.lyrics[0][0] if n.lyrics else "" for n in line] for line in (one.line("B"), two.line("T"))]
    sung, none = ["dy,", "there's", "the", "mel"], [""] * 4
    assert attach(405, (270, 470, 670, 870)) == [none, sung]
    assert attach(405, (200, 400, 600, 800)) == [sung, none]
    assert attach(435, (200, 400, 600, 800)) == [sung, none]
    assert attach(435, (270, 470, 670, 870)) == [none, sung]


def test_a_row_that_goes_on_a_little_higher_is_one_row():
    b, _ = sing([(26, "laugh@200"), (23, "ed@400"), (28, "mel@600 there's@800")])
    assert [verse(b, "T", 1)] == [["laugh", "ed", "mel", "there's"]]
    b, left = sing([(28, "laugh@200 ed@400"), (2, "Love@600 Song@800")])
    assert verse(b, "T", 1) == ["laugh", "ed", "", ""] and len(left) == 2


def verse(b, voice, k): return [n.lyrics[k-1][0] if len(n.lyrics) >= k else "" for n in b.line(voice)]


def test_numbered_rows_are_verses_of_the_lead_and_go_on_without_numbers():
    state = {}
    for one, two in (("1.@165", "2.@165"), ("", "")):
        b, _ = sing([(200, one + " An@200 gels@400 we@600 have@800"), (230, two + " Shep@200 herds@400 why@600 this@800")], state=state)
        assert verse(b, "L", 1) == ["An", "gels", "we", "have"] and verse(b, "L", 2) == ["Shep", "herds", "why", "this"]
        assert not any(n.lyrics for n in b.line("R"))
    b, _ = sing([(200, "Glo@200 ri@600 a@800")], state=state)  # the refrain
    assert verse(b, "L", 1) == ["Glo", "", "ri", "a"] and state["verses"] == 1
    b, _ = sing([(200, "Keep@200 the@400 world@600"), (250, "Keep@200 oh@400 world@600")], state=state)
    assert verse(b, "R", 1) == ["Keep", "oh", "world", ""]


def test_words_between_the_rows_belong_to_every_verse():
    b, _ = sing([(200, "1.@165 help@200 me@400"), (230, "2.@165 gon@200 na@400"), (215, "There's@600 a@800")])
    assert verse(b, "L", 1) == ["help", "me", "There's", "a"] and verse(b, "L", 2) == ["gon", "na", "There's", "a"]


def test_a_word_missing_in_one_verse_is_not_taken_from_the_other():
    b, _ = sing([(200, "1.@165 heard@200 on@400 high@600"), (230, "2.@165 bi@400 lee@600")])
    assert verse(b, "L", 2) == ["", "bi", "lee", ""]


@pytest.mark.parametrize("heading", ["REFRAIN:@120", "Traditional@90 French@190", "CHORUS@200"])
def test_headings_and_credits_above_the_staff_are_not_sung(heading):
    b, left = sing([(70, heading), (200, "Glo@200")])
    assert not any(n.lyrics for n in b.line("T")) and left[0].text == heading.split("@")[0]
    assert [m[2] for m in b.marks] == ([heading.split("@")[0]] if len(heading.split()) == 1 else [])


def test_the_tenors_own_words_are_still_sung():
    b, _ = sing([(70, "Oh@200 sing@400"), (200, "Glo@200")])
    assert verse(b, "T", 1) == ["Oh", "sing", "", ""]


def test_a_speck_makes_no_row_of_words():
    b, _ = sing([(170, "P@600"), (215, "Gl0@200 0.@400")])
    assert verse(b, "L", 1) == ["Glo", "o.", "", ""] and not any(n.lyrics for n in b.line("R"))


def test_a_closer_look_adds_what_the_page_missed_and_keeps_the_surer_word():
    page = [Word("mel", 190, 190, 220, 210, .96, 0), Word("1.An", 90, 190, 130, 210, .9, 1), Word("title", 100, 10, 200, 30, .9, 2)]
    look = lambda strip: [Word("ncl", 190, 50, 220, 70, .5, 0), Word("ju", 400, 50, 420, 70, .9, 1), Word("dP", 500, 40, 530, 90, .9, 2)]
    found = lyrics.look_closer(np.zeros((500, 1000, 3), np.uint8), STAVES, page, look)
    assert sorted(w.text for w in found) == ["1.An", "ju", "mel", "title"] and next(w for w in found if w.text == "ju").y0 == 190


def two_rows(lower="abcd", repeat=True):
    out = [bar(durs=(1,) * 4) for _ in range(3)]
    for b in out:
        for v, words in (("L", "stuv"), ("R", lower)):
            for n, t in zip(b.line(v), words): n.lyrics = [(t, "single")]
    if repeat: out[-1].right = [("repeat", "backward")]
    return out


def test_two_rows_without_numbers_are_verses_only_in_a_repeated_part_with_different_words():
    for bars, joined in ((two_rows(), True), (two_rows(repeat=False), False), (two_rows("stuv"), False), (two_rows("a"), False)):
        issues = []
        verses.settle(bars, issues)
        assert (verse(bars[0], "L", 2) == list("abcd")) == joined == bool(issues)
        assert any(n.lyrics for n in bars[0].line("R")) != joined


def test_every_verse_gets_its_turn_or_the_reader_says_so():
    bars = two_rows()
    for n in bars[0].line("L"): n.lyrics = [("a", "single")] * 3
    verses.settle(bars, issues := [])
    assert issues == [] and '<repeat direction="backward" times="3"/>' in musicxml(finish(Score(bars)))
    bars[-1].right = []
    verses.settle(bars, issues)
    assert "no repeat sign" in issues[0][2]


@pytest.mark.parametrize("row, sung", [
    ("theplains;@400", ["the", "plains;"]), ("meetin'here.@400", ["meetin'", "here."]), ("I'mgonna@400", ["I'm", "gonna"]),
    ("strengthen@400", ["strengthen", ""]), ("Szabolcs@400", ["Szabolcs", ""])])
def test_words_run_together_are_cut_over_two_notes(row, sung):
    text = row.split("@")[0]
    tokens = [[text, 380, 520, False, None]]
    out = lyrics.unjoin(tokens, [400, 480], 40)
    assert [t[0] for t in out] == [s for s in sung if s]
    assert lyrics.unjoin(tokens, [400], 40) == tokens  # over one note, it stays as it is


def test_beside_a_hyphen_a_piece_can_be_a_syllable():
    pieces = lambda *tokens, notes: [t[0] for t in lyrics.unjoin([[*t, None] for t in tokens], notes, 40)]
    assert pieces(("clo", 300, 340, True), ("verclear", 380, 520, False), notes=[310, 390, 470]) == ["clo", "ver", "clear"]
    assert pieces(("beena", 380, 480, True), ("round", 520, 600, False), notes=[400, 465, 540]) == ["been", "a", "round"]


def heads(b, voice, start, *notes):
    """Raw noteheads on one stem, as the scanner gives them."""
    return {(voice, F(start)): [dict(start=F(start), dur=F(d), pitch=p) for p, d in notes]}


def test_two_noteheads_on_one_stem_are_one_singers_when_the_other_sings_something_else():
    D, F_, A = ("D", 0, 3), ("F", 0, 3), ("A", 0, 3)
    held = heads(0, 1, 0, (A, 4)) | heads(0, 2, 0, (F_, 2), (D, 2)) | heads(0, 2, 2, (F_, 2), (D, 2))
    assert scan.divided(held) == {(2, F(0)), (2, F(2))}
    assert scan.divided(heads(0, 1, 0, (F_, 2), (D, 2)) | heads(0, 1, 2, (F_, 2), (D, 2))) == set()  # both singers share the stems


def test_notes_struck_together_by_one_singer_are_a_chord_and_keep_their_own_ties():
    b, c = bar(durs=(4,)), bar(durs=(4,))
    for x in (b, c):
        low = Note("B", F(0), F(4), ("C", 0, 2))
        low.raw = dict(slur=False)
        x.notes.append(low)
    b.notes[-1].tie = True
    assert b.filled("B") == 4
    xml = musicxml(finish(Score([b, c])))
    assert xml.count("<chord/>") == 2 and xml.count('<tie type="start"/>') == 1 == xml.count('<tie type="stop"/>')


def test_a_short_syllable_between_two_others_is_read_again():
    img = np.full((500, 1000, 3), 255, np.uint8)
    img[196:206, 248:256] = 0  # something is printed under the second note
    ver, clear = Word("ver-", 190, 190, 225, 210, .9, 1), Word("clear", 290, 190, 330, 210, .9, 1)
    tokens, notes = lyrics.syllables([ver, clear]), [(200, 0, None), (250, 0, None), (300, 0, None)]
    left, top = 188, 184  # where the picture of this place begins
    spot = lambda text, x: Word(text, 2 * (x - left) + 20, 2 * (192 - top) + 20, 2 * (x + 9 - left) + 20, 2 * (208 - top) + 20, .95, 0)
    reads = lambda *found: lambda picture: list(found)
    got = lyrics.missed(tokens, notes, 36, img, reads(spot("ver", 200), spot("y", 247), spot("clear", 300)))
    assert [(w.text, round(w.xc)) for w in got] == [("y", 252)]
    assert lyrics.missed(tokens, notes, 36, img, reads(spot("y", 247))) == []  # it did not see the neighbors
    assert lyrics.missed(tokens, notes[::2], 36, img, reads(spot("ver", 200), spot("y", 247), spot("clear", 300))) == []  # no note for it
    img[:] = 255
    assert lyrics.missed(tokens, notes, 36, img, None) == []  # nothing is printed there


def test_false_gaps_are_closed_only_when_the_line_fills_its_measure():
    def late(b):
        b.line("B")[1].start = F(5, 2)
    b, short = bar(late), bar(lambda b: (late(b), setattr(b.line("B")[0], "dur", F(1))))
    scan.close_gaps([b, short])
    assert [n.start for n in b.line("B")] == [0, 2] and [n.start for n in short.line("B")] == [0, F(5, 2)]


ON_PAGE = [[(0, 100, 140), (900, 100, 140)], [(0, 240, 280), (900, 240, 280)]]  # the two staves, 10 pixels between lines
LOW = dict(T=("A", 0, 3), L=("F", 0, 3), R=("C", 0, 3), B=("F", 0, 2))


def printed(**rows):
    """One measure of 4/4 and its noteheads. Each row is one singer's [(place on the page, length as read, pitch or None)]."""
    notes, heads = [], []
    for v, row in rows.items():
        t, which = F(0), 0 if v in "TL" else 1
        for x, length, *pitch in row:
            n = Note(v, t, F(length), pitch[0] if pitch else LOW[v], x=float(x))
            n.located, n.raw = True, dict(slur=False, xy=(x + 6, 0))
            notes.append(n)
            if n.pitch:
                n.y = locate.height(n, ON_PAGE[which], which, x)
                heads.append((float(x), n.y))
            t += F(length)
    return Bar(0, (4, 4), notes), heads


def lengths(b, v): return [n.dur for n in b.line(v)]


THIRD = F(2, 3)
IN_THREES = [(100, 1), (170, THIRD), (220, THIRD), (270, THIRD), (330, 1)]


def test_a_line_that_does_not_add_up_takes_its_lengths_from_the_notes_above_and_below():
    misread = [(100, 1), (170, 1), (220, THIRD), (270, THIRD), (330, 1)]
    b, heads = printed(T=misread, L=IN_THREES, R=misread, B=IN_THREES)
    timing.repair([b], ON_PAGE, heads, [0])
    for v in "TR":
        assert lengths(b, v) == [length for _, length in IN_THREES]
        assert [n.start for n in b.line(v)] == [n.start for n in b.line("L")]


def test_a_triplet_of_the_other_singer_is_not_shared():
    b, heads = printed(T=[(100, 1), (200, 1), (300, F(1, 3)), (350, F(1, 3)), (400, 1)], L=[(100, 1), (200, 1), (300, F(1, 3)), (333, F(1, 3)), (367, F(1, 3)), (400, 1)],
                       R=[(100, 1), (200, 1), (300, F(1, 2)), (350, F(1, 2)), (400, 1)], B=[(100, 4)])
    timing.repair([b], ON_PAGE, heads, [0])
    assert lengths(b, "T") == lengths(b, "R")


def test_lengths_that_the_page_does_not_settle_stay_and_are_reported():
    b, heads = printed(T=[(100, 1), (200, 1), (300, 1)], L=[(100, 4)], R=[(100, 4)], B=[(100, 4)])
    timing.repair([b], ON_PAGE, heads, [0])
    assert lengths(b, "T") == [1, 1, 1]
    assert ("measure-length", "T") in [(i[0], i[1][0].voice) for i in finish(Score([b])).issues]


def test_a_solid_notehead_never_becomes_a_hollow_one():
    n = Note("T", F(0), F(1), ("C", 0, 4))
    assert max(timing.choices(n)) < 2


def curve(x0, x1, y, up=True): return slurs.Curve(float(x0), float(y), float(x1), float(y), up)


def test_a_tie_under_a_longer_slur_leaves_both(tmp_path):
    c, d = ("C", 0, 4), ("D", 0, 4)
    b, _ = printed(T=[(100, 1, d), (200, 1, c), (260, F(1, 2), c), (350, F(3, 2), d)], L=[(100, 4)], R=[(100, 4)], B=[(100, 4)])
    ties = slurs.place([curve(210, 252, 96), curve(204, 345, 88)], ON_PAGE, [b], [0], {})
    tenor = b.line("T")
    assert ties == {id(tenor[1])}
    assert [(kind, other) for kind, other, _ in tenor[1].slurs] == [("start", tenor[3])] and tenor[3].slurs[0][:2] == ("stop", tenor[1])
    tenor[1].tie = True
    xml = musicxml(finish(Score([b])))
    assert '<slur type="start" number="1" placement="above"/>' in xml and xml.count("<slur") == 2 and xml.count("<tied") == 2


def test_a_curve_that_goes_on_in_the_next_line_of_music_is_one_slur():
    below = [[(x, t + 300, b + 300) for x, t, b in staff] for staff in ON_PAGE]
    one, _ = printed(T=[(100, 2), (700, 2)], L=[(100, 4)], R=[(100, 4)], B=[(100, 4)])
    two, _ = printed(T=[(100, 2, ("C", 0, 4)), (500, 2)], L=[(100, 4)], R=[(100, 4)], B=[(100, 4)])
    for n in two.notes: n.y += 300
    slurs.place([curve(705, 890, 110), curve(40, 95, 405)], ON_PAGE + below, [one, two], [0, 1], {})
    assert one.line("T")[1].slurs[0][:2] == ("start", two.line("T")[0])


def test_slurs_that_are_open_together_get_different_numbers():
    notes = [Note("T", F(k), F(1), (p, 0, 4)) for k, p in enumerate("CDEF")]
    for n in notes: n.raw = dict(slur=False)
    for a, b in ((0, 3), (1, 2)):
        notes[a].slurs.append(("start", notes[b], True))
        notes[b].slurs.append(("stop", notes[a], True))
    ends = slur_ends(Score([Bar(0, (4, 4), notes)]), "TL")
    assert [[(kind, k) for kind, k, _ in ends[id(n)]] for n in notes] == [[("start", 1)], [("start", 2)], [("stop", 2)], [("stop", 1)]]


def test_a_curve_on_a_picture_is_followed_and_a_straight_line_is_not():
    image = np.full((400, 900, 3), 255, np.uint8)
    x = np.arange(200, 320)
    y = 80 - 14 * (1 - ((x - 260) / 60) ** 2)
    for a, b in zip(x, y): image[round(b):round(b) + 3, a] = 0
    image[60:63, 500:620] = 0
    found = slurs.from_image(image, ON_PAGE, [])
    assert len(found) == 1 and found[0].up and abs(found[0].x0 - 200) < 8 and abs(found[0].x1 - 320) < 8


def test_a_slur_on_a_picture_does_not_pass_a_rest_or_repeat_itself():
    b, _ = printed(T=[(100, 1), (200, 1, None), (300, 1), (400, 1)], L=[(100, 4)], R=[(100, 4)], B=[(100, 4)])
    slurs.place([curve(105, 295, 100)], ON_PAGE, [b], [0], {}, exact=False)
    assert not any(n.slurs for n in b.notes)
    b, _ = printed(T=[(100, 1), (200, 1), (300, 2, ("F", 0, 3))], L=[(100, 4)], R=[(100, 4)], B=[(100, 4)])
    slurs.place([curve(105, 295, 100), curve(205, 295, 105)], ON_PAGE, [b], [0], {}, exact=False)
    slurs.drop_pieces([b])
    assert [[kind for kind, _, _ in n.slurs] for n in b.line("T")] == [["start"], [], ["stop"]]


def test_a_line_in_which_the_text_recognition_read_nothing_is_skipped(monkeypatch):
    class Found: word_results = [("", 0.0, None), (("love", .9, [(1, 2), (9, 2), (9, 8), (1, 8)]),)]
    monkeypatch.setattr(words, "_engine", lambda image, return_word_box: Found)
    assert [w.text for w in words.from_image(None)] == ["love"]
