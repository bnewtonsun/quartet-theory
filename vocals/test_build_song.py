"""Songs written for these tests, and the contract's sample. build() already checks every song against the contract."""
import hashlib
import json
import shutil
from pathlib import Path

import pytest

from build_song import build, make as make_song, pure, settle
from pronounce import look_up, syllables, work_out

CONTRACT = Path(__file__).resolve().parent.parent / "contract"
LINES = {"T": ("P1", 1), "L": ("P1", 2), "R": ("P2", 1), "B": ("P2", 2)}
PITCH = {"T": "E4", "L": "C4", "R": "G3", "B": "C3"}


def measure_xml(measure, voice, number, bar, counter):
    """'2:all 1 1:day/end/fermata' is a half note with a word, a quarter without one, and one with extra marks. 'r1' is a rest.
    '1:day|night' has a word for each of two verses, and '1:in|ti-' the beginning of a word in the second."""
    out = ""
    for token in bar.split():
        length, *rest = token.split("/")[0].split(":")
        extra = token.split("/")[1:]
        counter[voice] = counter.get(voice, 0) + 1
        p = "F4" if "high" in extra else PITCH[voice]
        lyric = f"<lyric><syllabic>{next((x for x in extra if x in ('begin', 'middle', 'end')), 'single')}</syllabic><text>{rest[0].split("|")[0]}</text></lyric>" if rest else ""
        lyric += "".join(f'<lyric number="{k}"><syllabic>{"begin" if word.endswith("-") else "single"}</syllabic><text>{word.strip("-")}</text></lyric>' for k, word in enumerate(rest[0].split("|")[1:], 2)) if rest else ""
        marks = "".join({"fermata": "<notations><fermata/></notations>", "breath": "<notations><articulations><breath-mark/></articulations></notations>",
                         "accent": "<notations><articulations><accent/></articulations></notations>", "staccato": "<notations><articulations><staccato/></articulations></notations>",
                         "slide": '<notations><slide type="start"/></notations>', "slur": '<notations><slur type="start"/></notations>', "unslur": '<notations><slur type="stop"/></notations>'}.get(x, "") for x in extra)
        body = "<rest/>" if length[0] == "r" else f"<pitch><step>{p[0]}</step><octave>{p[1]}</octave></pitch>"
        out += (f'<note id="n{counter[voice]}{voice}">{body}<duration>{length.strip("r")}</duration>' + '<tie type="start"/>' * ("tie" in extra)
                + f"<voice>{number}</voice>{marks}{lyric}</note>")
        if "under" in extra:  # a second line that begins halfway through the note
            half = int(length) // 2
            out += (f'<backup><duration>{half}</duration></backup><note id="x{counter[voice]}{voice}"><pitch><step>A</step><octave>{PITCH[voice][1]}</octave></pitch>'
                    f"<duration>{half}</duration><voice>{number}</voice></note>")
    return out


def write_project(folder, bars, settings=None, signs={}, unit=1):
    """An unpacked project. `bars` is {voice: [measure, ...]}, with lengths in parts of a quarter note, `unit` of them to one."""
    parts, counter = "", {}
    for part in ("P1", "P2"):
        body = ""
        for i in range(len(bars["L"])):
            start, stop = signs.get(i + 1, ("", ""))
            body += f'<measure number="{i + 1}" id="m{i + 1}">' + (f"<attributes><divisions>{unit}</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>" if i == 0 else "")
            first, second = (v for v, (p, _) in LINES.items() if p == part)
            back = sum(int(t.split("/")[0].split(":")[0].strip("r")) for t in bars[first][i].split())
            body += start + f"<backup><duration>{back}</duration></backup>".join(measure_xml(i, v, LINES[v][1], bars[v][i], counter) for v in (first, second)) + stop + "</measure>"
        parts += f'<part id="{part}">{body}</part>'
    xml = '<score-partwise><part-list><score-part id="P1"/><score-part id="P2"/></part-list>' + parts + "</score-partwise>"
    shutil.rmtree(folder, ignore_errors=True)
    (folder / "corrected").mkdir(parents=True)
    (folder / "vocals").mkdir()
    sha = dict(contractVersion="0.7", scoreSha256=hashlib.sha256(xml.encode()).hexdigest())
    for f in (folder, folder / "corrected"): (f / "score.musicxml").write_text(xml)
    (folder / "corrections.json").write_text(json.dumps({**sha, "edits": []}))
    (folder / "corrected/analysis.json").write_text(json.dumps({**sha, "analyzer": dict(name="none", version="0"), "chords": [], "progressions": [], "suspectNotes": [],
        "keys": [dict(measureId="m1", offset="0", tonic="C", mode="major", confidence=1, matchesPrinted=True, fifthsFromC=0)]}))
    if settings is not None: (folder / "vocals/settings.json").write_text(json.dumps({"contractVersion": "0.7", **settings}))


@pytest.fixture
def song(tmp_path):
    def make(bars, settings=None, signs={}, unit=1):
        """`bars` is {voice: [measure, ...]}. A voice that is left out sings the rhythm of the lead without printed words."""
        bars = {v: bars.get(v) or [" ".join(t.split(":")[0].split("/")[0] for t in b.split()) for b in bars["L"]] for v in LINES}
        folder = tmp_path / "project"
        write_project(folder, bars, settings, signs, unit)
        problems, report = build(folder, tmp_path / "song.json")
        assert problems == []
        data = json.loads((tmp_path / "song.json").read_text())
        return data, {p["voice"]: p["notes"] for p in data["parts"]}, report
    return make


def starts(note): return {p["symbol"]: p.get("start") for p in note["phonemes"]}


def test_the_sample_project_gives_the_sample_song(tmp_path):
    assert build(CONTRACT / "sample-project", tmp_path / "song.json") == ([], {})
    made, wanted = json.loads((tmp_path / "song.json").read_text()), json.loads((CONTRACT / "sample-song.json").read_text())
    assert made == wanted
    tenor = made["parts"][0]["notes"]
    assert [n["cents"] for n in tenor] == [-4, -24, 2, -14, 0]  # its two Cs share the way from a fifth to a flat seventh
    assert tenor[3]["bends"] == [dict(at="8", cents=-31)]  # the tied note over C7 and then Gb7
    assert max(n["cents"] for n in made["parts"][1]["notes"]) == 0 and not any("bends" in n for n in made["parts"][1]["notes"])


def test_the_balance_says_how_loud_each_singer_is_and_the_notes_do_not(tmp_path):
    shutil.copytree(CONTRACT / "sample-project", tmp_path / "p")
    path, settings = tmp_path / "p/corrected/analysis.json", tmp_path / "p/vocals/settings.json"
    def made(by=0, follow=1):
        analysis = json.loads((CONTRACT / "sample-project/corrected/analysis.json").read_text())
        for m in (m for c in analysis["chords"] for m in c["members"]): m["level"] += by if m["voice"] == "B" else 0
        path.write_text(json.dumps(analysis))
        settings.write_text(json.dumps({**json.loads(settings.read_text()), "followLevels": follow}))
        song = make_song(tmp_path / "p")[0]
        return song["contractVersion"], [p.get("level") for p in song["parts"]], [[n["loudness"] for n in p["notes"]] for p in song["parts"]]
    usual, softer = made(), made(-6)
    assert usual[0] == softer[0] == "0.37" and max(usual[1]) == max(softer[1]) == 0 and usual[2] == softer[2]
    gaps = [[level - x[1][3] for level in x[1][:3]] for x in (usual, softer)]
    assert [b - a for a, b in zip(*gaps)] == pytest.approx([6, 6, 6], abs=.11)
    assert made(follow=0)[1] == [None] * 4


def test_a_pitch_sung_again_moves_a_little_at_a_time():
    assert settle([0.0, -14.0, 5.0], [(0, 1), (1, 2)]) == [0, -14, 5]
    assert settle([2.0, -31.0], [(0, 1)]) == [-4.5, -24.5]
    tuned = settle([16.0, -31.0, -31.0, 18.0], [(0, 1), (1, 2), (2, 3)])
    assert max(abs(b - a) for a, b in zip(tuned, tuned[1:])) < 20.1


def test_the_key_note_stays_near_the_piano():
    chord = dict(quality="dominant-seventh", confidence=1)
    assert pure(chord, dict(degree="b7", pitch=53), "T", 5) == -14 and pure(chord, dict(degree="b7", pitch=53), "T", 0) == -31
    assert pure(chord, dict(degree="b7", pitch=53), "L", 0) == 0 and pure(chord, dict(degree="3", pitch=53), "L", 0) == -14
    assert pure({**chord, "confidence": .4}, dict(degree="b7", pitch=53), "T", 0) == 0


def test_a_whole_song_from_the_app(tmp_path):
    example = CONTRACT.parent / "app/test/aura-lee.barbershop"
    assert build(example, tmp_path / "song.json")[0] == []
    assert len(json.loads((tmp_path / "song.json").read_text())["parts"]) == 4


def test_words_printed_once_are_sung_by_all_and_timed_alike(song):
    _, parts, _ = song({"L": ["1:sing/begin 1:ing/end 2:now"], "B": ["2 2"]})
    assert [(n["word"], n["syllable"]) for n in parts["T"]] == [("singing", 1), ("singing", 2), ("now", 1)]
    assert parts["T"][0]["wordFrom"] == "L" and "wordFrom" not in parts["L"][0]
    assert parts["T"][2]["phonemes"] == parts["L"][2]["phonemes"] == parts["B"][1]["phonemes"]
    assert [p["symbol"] for n in parts["L"][:2] for p in n["phonemes"]] == ["s", "ih", "ng", "ih", "ng"]


def test_a_note_without_a_word_goes_on_with_the_last_one(song):
    _, parts, _ = song({"L": ["1:home 3", "4:now"], "B": ["r1 3", "4"]})
    assert parts["L"][1]["extends"] and "word" not in parts["L"][1]
    assert starts(parts["L"][0])["m"] == pytest.approx(3 - .09 - .12)  # four beats at 80, less the next word's n and its own length
    assert "extends" not in parts["B"][0]


def test_a_printed_syllable_of_its_own_is_kept(song):
    _, parts, _ = song({"L": ["4:love"], "B": ["2:doom 2:doom"]})
    assert [n["word"] for n in parts["B"]] == ["doom", "doom"] and parts["R"][0]["word"] == "love"


def test_the_diphthong_turns_late_and_the_last_consonant_is_held_at_the_end(song):
    _, parts, _ = song({"L": ["4:time", "4:home"]})
    first, last = map(starts, parts["L"])
    assert list(first) == ["t", "aa", "iy", "m"] and first["aa"] == 0 and first["iy"] > 2.5
    assert last["m"] == pytest.approx(3 - .6)


def test_the_turn_is_quick_before_a_consonant(song):
    _, parts, _ = song({"L": ["4:shine", "4:I", "4:came"]})
    shine, i, came = map(starts, parts["L"][:3])
    assert shine["n"] - shine["iy"] == pytest.approx(.05) and i["iy"] == pytest.approx(3 - .15 - .07) and came["m"] - came["iy"] == pytest.approx(.15)


def test_now_starts_bright_and_opens_early(song):
    _, parts, _ = song({"L": ["4:now", "1:down 3:round"]})
    long, short, _ = map(starts, parts["L"])
    assert list(long) == ["n", "ae", "aa", "uh"] and (long["ae"], long["aa"]) == (0, .4) and long["uh"] > 2.5
    assert short["ae"] < short["aa"] < short["uh"] < short["n"]


def test_a_sung_consonant_gets_more_time_alone_than_in_a_group(song):
    _, parts, _ = song({"L": ["2:ring 2:spring"]})
    assert starts(parts["L"][0])["r"] == -.12 and starts(parts["L"][1])["r"] == -.05


def test_short_notes_keep_most_of_their_time_for_the_vowel(song):
    data, parts, _ = song({"L": ["1:streets 1:strength 1:streets 1:strength"]}, dict(tempo=[dict(at=dict(measureId="m1", offset="0"), bpm=200)]))
    for a, b in zip(parts["L"], parts["L"][1:]):
        after = [p["start"] for p in a["phonemes"] if p["start"] > 0]
        assert min(after) >= .3 * .349 and max(after) < .3 + b["phonemes"][0]["start"]


def test_first_consonants_can_be_heard_after_a_short_note(song):
    """They come before the beat, in the time of the note before, so a short note there must not squeeze them. The vowel stays on the beat."""
    tempo = lambda bpm: dict(tempo=[dict(at=dict(measureId="m1", offset="0"), bpm=bpm)])
    lead = lambda bpm, before: [p["start"] for p in song({"L": [f"1:{before} 3:stray"]}, tempo(bpm))[1]["L"][1]["phonemes"]][:4]
    assert lead(150, "the") == pytest.approx([-.18, -.09, -.05, 0]), "their full length, .18 seconds"
    assert -lead(180, "the")[0] >= .16 and -lead(180, "left")[0] >= .13
    assert -lead(340, "the")[0] >= .6 * .179, "at least .6 of it, even after a very short note"


def test_a_fermata_and_a_change_of_tempo(song):
    marks = [dict(at=dict(measureId=m, offset="0"), bpm=b) for m, b in (("m1", 100), ("m2", 60))]
    data, parts, _ = song({"L": ["2:ring 2:on/fermata", "4:now"]}, dict(tempo=marks, fermata=4))
    assert data["tempo"] == [dict(at="0", bpm=100), dict(at="2", bpm=25), dict(at="4", bpm=60)]
    assert parts["L"][1]["phraseEnd"] == "fermata" and parts["L"][1]["duration"] == "2"


def test_a_breath_is_taken_together_and_can_be_moved(song):
    bars = {"L": ["2:ring/breath 2:on", "4:now"]}
    _, parts, _ = song(bars)
    assert all((v[0]["phraseEnd"], v[0]["gap"]) == ("breath", .3) for v in parts.values())
    at = lambda m, o: {"at": dict(measureId=m, offset=o)}
    _, parts, _ = song(bars, dict(adjustments=[dict(where=at("m1", "0"), phraseEnd=False), dict(where=at("m1", "2"), phraseEnd=True)]))
    assert "gap" not in parts["L"][0] and parts["L"][1]["phraseEnd"] == "breath" and parts["L"][1]["gap"] == .3


def test_whoever_rests_after_the_word_stops_with_those_who_breathe(song):
    _, parts, _ = song({"L": ["2:stand/begin 2:ing/end/breath", "4:now"], "B": ["2 2", "r1 3:oh"]})
    assert [(v[1]["phraseEnd"], v[1]["gap"]) for v in (parts["L"], parts["B"])] == [("breath", .3), ("rest", .3)]
    assert parts["L"][1]["phonemes"] == parts["B"][1]["phonemes"]


def test_a_slight_problem_does_not_stop_a_song_and_others_are_placed(tmp_path, monkeypatch):
    import build_song
    from song import Slight
    found = [Slight("song: T and L sing 'once' together in m2 but time it differently")]
    monkeypatch.setattr(build_song.validate, "check", lambda folder, song: found)
    assert build_song.build(Path(__file__).resolve().parent.parent / "app/test/aura-lee.barbershop", tmp_path / "song.json")[0] == [] and (tmp_path / "song.json").exists()
    found += ["song: n4L.1 needs the syllable before it", "song: m3 should start at 8", "song: the tempo must begin at 0 and go forward"]
    problems, _ = build_song.build(Path(__file__).resolve().parent.parent / "app/test/aura-lee.barbershop", tmp_path / "other.json")
    assert not any(p.lengths for p in problems)
    found.append("song: m12 should start at 44")
    assert [voice for voice, *_ in build_song.build(Path(__file__).resolve().parent.parent / "app/test/aura-lee.barbershop", tmp_path / "other.json")[0][-1].lengths] == ["R"]
    assert [(p.number, p.voice) for p in problems] == [("1", "L"), ("3", None), (None, None)] and not (tmp_path / "other.json").exists()


def test_a_breath_mark_inside_a_word_is_not_followed(song):
    for bar in ("2:ti/begin/breath 2:dings/end", "1:glo/begin 1/breath 2:ry/end", "2:in|ti-/breath 2:re|dings"):
        _, parts, _ = song({"L": [bar, "4:now"]})
        assert all("gap" not in n for v in parts.values() for n in v), bar
    wish = dict(adjustments=[dict(where={"at": dict(measureId="m1", offset="0")}, phraseEnd=True)])
    _, parts, _ = song({"L": ["2:ti/begin/breath 2:dings/end", "4:now"]}, wish)
    assert parts["L"][0]["gap"] == .3, "a person can still ask for it"


def test_repeats_and_endings_are_written_out(song):
    left = lambda x: f'<barline location="left">{x}</barline>'
    right = lambda x: f'<barline location="right">{x}</barline>'
    signs = {2: (left('<repeat direction="forward"/>'), ""),
             3: (left('<ending number="1" type="start"/>'), right('<ending number="1" type="stop"/><repeat direction="backward"/>')),
             4: (left('<ending number="2" type="start"/>'), right('<ending number="2" type="stop"/>'))}
    data, parts, _ = song({"L": ["4:one", "4:two", "4:three", "4:four", "4:five"]}, signs=signs)
    assert [m["measureId"] for m in data["order"]] == ["m1", "m2", "m3", "m2", "m4", "m5"]
    assert [n["id"] for n in parts["L"]] == ["n1L.1", "n2L.1", "n3L.1", "n2L.2", "n4L.1", "n5L.1"]


def test_each_time_through_has_its_own_verse_and_a_refrain_has_the_same_words(song):
    again = {3: ("", '<barline location="right"><repeat direction="backward"/></barline>')}
    _, parts, _ = song({"L": ["2:one|sing 2:now", "4:love", "2:one|ring 2"]}, signs=again)
    words = lambda v: [n.get("word") for n in parts[v]]
    assert words("L") == words("T") == ["one", "now", "love", "one", None, "sing", None, "love", "ring", None]


def test_ties_are_one_note_and_an_order_in_the_settings_wins(song):
    data, parts, _ = song({v: ["4/tie", "4", "4"] if v != "L" else ["4:one/tie", "4", "4:two"] for v in LINES}, dict(order=["m3", "m1", "m2", "m3"]))
    assert [n["noteIds"] for n in parts["L"]] == [["n3L"], ["n1L", "n2L"], ["n3L"]] and parts["L"][-1]["id"] == "n3L.2"


def test_what_could_not_be_done_is_reported(song):
    jump = ("", '<direction><direction-type><words>D.S. al Coda</words></direction-type></direction>')
    _, parts, report = song({"L": ["2:zzyx 2:now"]}, dict(adjustments=[dict(where=dict(noteId="gone"), cents=3)]), signs={1: jump})
    assert report["unknown words"] == ["zzyx"] and report["jumps that were not followed"] == ["D.S. al Coda (m1)"]
    assert "gone" in report["settings that fit no note"][0] and "phonemes" not in parts["L"][0]


def test_pieces_of_a_word_are_joined_only_when_they_make_a_known_one(song):
    _, parts, report = song({"L": ["1:voi 1:ces 1:zzyx 1:now"]})
    assert [(n["word"], n["syllable"]) for n in parts["L"]] == [("voices", 1), ("voices", 2), ("zzyx", 1), ("now", 1)]
    _, parts, report = song({"L": ["1:Au/begin 1:ra/end 1:Au 1:ra"]})
    assert [n["word"] for n in parts["L"]] == ["Aura"] * 4


@pytest.mark.parametrize("word, count, wanted", [
    ("Aura", 2, "ao|r ax"), ("every", 2, "eh v|r iy"), ("singin'", 2, "s ih ng|ih n"), ("fire", 1, "f ay r"), ("flower", 1, "f l aw er"),
    ("moonlight's", 2, "m uw n|l ay t s"), ("zzyx", 1, None), ("now", 3, None),
    ("o'er", 1, "ao r"), ("O'erhead", 2, "ao r|hh eh d"), ("where'er", 2, "w eh|r eh r"), ("heav'n", 1, "hh eh v n"), ("heav'nly", 2, "hh eh v n|l iy"),
    ("pow'r", 1, "p aw r"), ("wand'ring", 2, "w aa n|d r ih ng"), ("murm'ring", 2, "m er m|r ih ng"), ("ev'ning", 2, "iy v|n ih ng"), ("'neath", 1, "n iy th"),
    ("'twill", 1, "t w ih ll"), ("heav'n's", 1, "hh eh v n z"), ("don't", 1, "d ow n t"), ("zz'yx", 1, None),
    ("excelsis", 3, "eh k|sh eh ll|s ih s"), ("Deo", 2, "d ey|ow"), ("Gloria", 3, "g l ao|r iy|ax"), ("eleison", 4, "eh|l ey|iy|s ow n"), ("eleison", 3, "eh|l ey|s ow n"),
])
def test_words_are_cut_into_syllables(word, count, wanted):
    assert syllables(word, count) == (wanted and [s.split() for s in wanted.split("|")])


def test_corrections_by_ear_win_and_their_rules_reach_other_words(tmp_path, monkeypatch):
    import pronounce
    sung = lambda word, count=1: "|".join(" ".join(s) for s in syllables(word, count))
    assert sung("solid", 2) == "s ao|l ih d" and sung("hatred", 2) == "hh ey|tr eh d"
    assert (sung("simplify", 3), sung("testify", 3)) == ("s ih m|p l ih|f ay", "t eh|s t ih|f ay")
    assert (sung("possibility", 5), sung("abilities", 4)) == ("p aa|s ax|b ih|l ih|dx iy", "ax|b ih|l ih|dx iy z")
    assert (sung("and"), sung("song"), sung("call"), sung("more")) == ("ae n d", "s aa ng", "k aa ll", "m ao r")
    assert (sung("darkness", 2), sung("endless", 2), sung("sadness", 2)) == ("d aa r k|n eh s", "eh n d|l eh s", "s ae d|n eh s")
    assert (sung("water", 2), sung("party", 2), sung("wanted", 2)) == ("w aa|dx er", "p aa r|d iy", "w aa n|t eh d")
    assert pronounce.shape(["d", "ae+iy"]) == (["d"], "ae", ["iy"])
    (tmp_path / "Barbershop").mkdir()
    (tmp_path / "Barbershop/dictionary.json").write_text(json.dumps(dict(version=2, data=[dict(w="Song", p="s ao ng")])))
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    pronounce.dictionary.cache_clear()
    assert sung("song") == "s ao ng"
    pronounce.dictionary.cache_clear()


def test_the_is_sung_by_what_follows(song):
    _, parts, _ = song({"L": ["1:the 1:air 1:the 1:sea", "1:the 1:hour 1:the 1:union", "1:The 1 1:Au/begin 1:ra/end", "1:the 1:Ozzyx 1:the r1"]})
    assert [n["phonemes"][1]["symbol"] for n in parts["L"] if n.get("word", "").lower() == "the"] == ["iy", "ax", "iy", "ax", "iy", "iy", "ax"]


def test_a_singer_with_one_word_of_their_own_still_shares_the_others(song):
    """Words stand between the staves for all. Above a staff stand only those that differ, such as a word on a note that others hold."""
    sung = lambda part: [n.get("word", "-") for n in part]
    lead, tenor = "1:doo 1:dah 1:dee 1:doo", "1 1 1 1:doo"
    assert sung(song({"L": [lead], "T": [tenor]})[1]["T"]) == ["doo", "dah", "dee", "doo"]
    # A slur goes on with the syllable, and a tie is one note.
    assert sung(song({"L": [lead], "T": ["1:doo/slur 1/unslur 1 1:doo"]})[1]["T"]) == ["doo", "-", "dee", "doo"]
    assert sung(song({"L": [lead, lead], "T": ["1 1 1 1:doo/tie", "1 1 1 1"]})[1]["T"]) == ["doo", "dah", "dee", "doo", "dah", "dee", "doo"]
    # Other words at the same time mean that the singer goes their own way.
    assert sung(song({"L": [lead], "T": ["1:love 1 1 1:me"]})[1]["T"]) == ["love", "-", "-", "me"]
    assert sung(song({"L": [lead, lead], "T": ["1:love 1:me 1:so 1:well", "1 1 1 1:doo"]})[1]["T"])[4:] == ["-", "-", "-", "doo"]
    assert sung(song({"L": [lead, lead], "T": ["1:love/slur 1/unslur 1:so 1:well", "1 1 1 1:doo"]})[1]["T"])[4:] == ["doo", "dah", "dee", "doo"]


def test_a_misread_word_is_sung_as_the_others_sing_it(song):
    lead = "4:down 2:do 2:your"
    _, notes, report = song({"L": [lead], "R": ["2:doyn 2:down 2 2"]}, unit=2)
    assert [n.get("word") for n in notes["R"]] == ["down", "down", "do", "your"]
    assert report["misread words"] == ['"doyn" as "down"'] and "unknown words" not in report
    # A word that is right, or one that is nothing like the other, stays as it is printed.
    _, notes, report = song({"L": [lead], "R": ["2:town 2:down 2 2"]}, unit=2)
    assert notes["R"][0]["word"] == "town" and "misread words" not in report
    _, notes, report = song({"L": [lead], "R": ["2:zzyx 2:down 2 2"]}, unit=2)
    assert notes["R"][0]["word"] == "zzyx" and report["unknown words"] == ["zzyx"] and "misread words" not in report


def test_a_singer_without_words_shares_those_that_fall_on_their_notes(song):
    """The lead has other words than the rest, and the bass, with no words of its own, moves with the baritone."""
    sung = lambda part: [n.get("word", "-") for n in part]
    bars = {"L": ["r3 1:when/tie 1 1:will 1:you 1:stay"], "T": ["3:stay 1:and/tie/slur 2 2/unslur"], "R": ["3:stay 1:and/tie/slur 2 2/unslur"], "B": ["3 1/tie 4"]}
    assert sung(song(bars, unit=2)[1]["B"]) == ["stay", "and"]
    assert sung(song({**bars, "B": ["3 1 2 2"]}, unit=2)[1]["B"]) == ["stay", "and", "-", "-"], "a note where only the lead has a word goes on"
    # Both lines fit as well: the words of most singers, then those at the same staff.
    alike = {"L": ["1:love 1:me 1:ten 1:der"], "R": ["1:doo 1:dah 1:doo 1:dah"]}
    assert [sung(song(alike)[1][v])[0] for v in "TB"] == ["love", "doo"]
    assert sung(song({**alike, "T": alike["R"]})[1]["B"])[0] == "doo"


def test_an_underscore_goes_on_with_the_syllable_before(song):
    sung = lambda part: [n.get("word", "-") for n in part]
    lead = "1:when 1:will 1:you 1:stay"
    parts = song({"L": [lead], "T": ["1 1:_ 1:_ 1"], "B": ["1:oh 1:_ 1 1:stay"]})[1]
    assert sung(parts["T"]) == ["when", "-", "-", "stay"] and sung(parts["L"]) == lead.replace("1:", "").split()
    assert sung(parts["B"])[:2] == ["oh", "-"] and "_" not in sung(parts["R"])


def test_a_word_that_no_dictionary_has_is_worked_out(song):
    """Two known words, a letter too many or too few where the word is cut, or pieces that sound as they do in other words."""
    said = lambda word: (found := work_out(word.split("-"))) and (" | ".join(map(" ".join, found[0])), found[1])
    assert said("moon-struck") == ("m uw n | s t r ah k", True)
    assert said("mel-there's") == ("m eh ll | dh eh r z", True), "a hyphen between two words"
    assert said("run-in'") == said("runn-in'") == ("r ah | n ih n", True)
    assert said("ding-a") == ("d ih ng | ax", False)
    assert said("zz-yx") is None and work_out(["zzyx"]) is None
    _, parts, report = song({"L": ["2:ding/begin 2:a/end", "2:moon/begin 2:struck/end"]})
    assert dict(report)["words sung as they are spelled"] == ["dinga"] and "unknown words" not in report
    assert all(n["phonemes"] for n in parts["L"])


def test_dropping_a_g_does_not_change_the_vowel():
    """The dictionary has names such as Lovin, which are said in another way."""
    assert [" ".join(look_up(w)[0]) for w in ("lovin'", "fallin'", "singin'")] == ["l ah v ih n", "f aa l ih n", "s ih ng ih n"]


def test_the_end_of_a_word_that_is_printed_for_another_singer_goes_on(song):
    """As at the start of a new line, where only one of two rows of words has the last syllable."""
    bars = {"L": ["2:mel/begin 2:o/middle", "4:dy/end"], "T": ["2:mel/begin 2:o/middle", "4"]}
    _, parts, report = song(bars)
    assert [(n["word"], n.get("syllable", 1)) for n in parts["T"]] == [("melody", 1), ("melody", 2), ("melody", 3)]
    assert not {"unknown words", "words sung as they are spelled"} & set(report)


def test_a_letter_alone_is_a_beat_unless_it_spells_something(song):
    _, parts, report = song({"L": ["1:dm 1:d 1:dmm 1:D", "1:T 1:is 1:b 1:t", "1:sing 1:L 1:O 1:V", "1:mm 1:m 1:hmm 1:sh", "1:bm 1:dn 1:n 1:nnn", "4:mmm"]})
    assert "unknown words" not in report
    assert ["".join(p["symbol"] for p in n["phonemes"]) for n in parts["L"]] == ["dahm", "dah", "dahm", "dah", "tiy", "ihz", "bah", "tah", "sihng", "ehll", "aouh", "viy", "m", "m", "hhm", "sh", "bahm", "dahn", "n", "n", "m"]
    assert [[p["start"] for p in parts["L"][i]["phonemes"]][1:] for i in (0, 2, 16)] == [[0, .08]] * 3, "a tiny vowel, and the hum lasts to the end"


def test_a_latin_refrain_is_smooth(song):
    """Every sound is timed, so that Synthesizer V leaves no long gaps of its own between the syllables."""
    _, parts, report = song({"L": ["1:in 1:ex/begin 1:cel/middle 1:sis/end", "2:De/begin 2:o/end"]})
    assert "unknown words" not in report
    notes = parts["L"]
    for n in notes[:-1]:
        assert all("start" in p for p in n["phonemes"][len(n["phonemes"]) == 1:])
        vowel_ends = next((p["start"] for p in n["phonemes"] if p["symbol"] in ("k", "s") and p["start"] > 0), None)
        if vowel_ends: assert .75 - vowel_ends < .15  # seconds without a singing tone, up to the next beat
    assert [p["symbol"] for n in notes[4:] for p in n["phonemes"]] == ["d", "eh", "iy", "ao", "uh"]


def test_every_word_in_the_lists_divides_into_syllables():
    from pronounce import VOWELS, divide, look_up
    for name in ("carols.json", "singing.json"):
        for entry in json.loads((Path(__file__).parent / name).read_text(encoding="utf-8"))["data"]:
            assert all(set(part) & VOWELS for part in divide(look_up(entry["w"])[0])), entry


def test_a_t_before_the_vowel_keeps_its_puff_of_air():
    from build_song import lead_lengths
    assert lead_lengths(["t", "r"]) == [.14, .08] and lead_lengths(["s", "p", "r"])[1] == .04


def test_the_silence_of_a_stop_between_two_words_is_short():
    from build_song import lead_lengths, tail_lengths
    assert sum(tail_lengths(["k"], 0) + lead_lengths(["b"])) <= .08  # black|bird
    assert sum(tail_lengths(["p", "t"], 0)) <= .08  # piped


def words(text, sound=""): return f"<direction><direction-type><words>{text}</words></direction-type>{sound}</direction>"


def test_the_coda_is_reached_after_the_jump_back(song):
    segno = '<direction><direction-type><segno/></direction-type><sound segno="segno"/></direction>'
    signs = {2: (segno, ""), 3: ("", words("To Coda", '<sound tocoda="coda"/>')), 4: ("", words("D.S. al Coda", '<sound dalsegno="segno"/>')),
             5: ('<direction><direction-type><coda/></direction-type><sound coda="coda"/></direction>', "")}
    data, _, report = song({"L": ["4:one", "4:two", "4:three", "4:four", "4:five"]}, signs=signs)
    assert [m["measureId"] for m in data["order"]] == ["m1", "m2", "m3", "m4", "m2", "m3", "m5"] and "jumps that were not followed" not in report


def test_printed_speeds_keep_their_proportion_to_the_chosen_one(song):
    bars, signs = {"L": ["4:one", "4:two", "4:three"]}, {1: (words("= 100"), ""), 2: (words("rit."), ""), 3: (words("a tempo"), "")}
    tempo = lambda settings: song(bars, settings, signs)[0]["tempo"]
    first, faster = tempo({}), tempo(dict(contractVersion="0.12", speed=120))
    assert [t["at"] for t in first] == ["0", "4", "5", "6", "7", "8"] and (first[0]["bpm"], first[4]["bpm"], first[5]["bpm"]) == (100, 70, 100)
    assert [t["bpm"] for t in faster] == pytest.approx([t["bpm"] * 1.2 for t in first])
    assert tempo(dict(contractVersion="0.12", speed=120, followMarks=False)) == [dict(at="0", bpm=120)]


def test_loudness_marks_accents_and_staccato_reach_the_singers(song):
    bars, signs = {"L": ["2:soft 2:one", "2:loud/accent 2:bit/staccato"]}, {1: (words("p"), ""), 2: (words("f"), "")}
    signs = {k: (a.replace("<words>p</words>", "<dynamics><p/></dynamics>").replace("<words>f</words>", "<dynamics><f/></dynamics>"), b) for k, (a, b) in signs.items()}
    _, parts, _ = song(bars, signs=signs)
    loud = [n["loudness"] for n in parts["L"]]
    assert [round(x - loud[0], 1) for x in loud] == [0, 0, 12, 9] and sum(loud) == pytest.approx(0, abs=.3)
    assert parts["B"][3]["gap"] == parts["L"][3]["gap"] == pytest.approx(.75) and "gap" not in parts["L"][2]
    _, parts, _ = song(bars, dict(contractVersion="0.12", followMarks=False), signs)
    assert not any({"loudness", "gap"} & n.keys() for n in parts["L"])


def test_a_slide_goes_to_the_next_pitch(song):
    data, parts, _ = song({"L": ["2:one/slide 2:two/high"]})
    assert parts["L"][0]["slideTo"] == "F4" and "slideTo" not in parts["T"][0] and data["contractVersion"] == "0.12"
    data, parts, _ = song({"L": ["2:one/slide 2:two"]})
    assert "slideTo" not in parts["L"][0] and data["contractVersion"] == "0.7"  # the same pitch, so there is nothing to slide to


def test_a_hairpin_grows_through_its_notes(song):
    wedge = lambda kind, at: f'<direction><direction-type><wedge type="{kind}"/></direction-type><offset>{at}</offset></direction>'
    _, parts, _ = song({"L": ["1:one 1:two 1:three 1:four"]}, signs={1: (wedge("crescendo", 0) + wedge("stop", 3), "")})
    loud = [n["loudness"] for n in parts["L"]]
    assert loud[0] < loud[1] < loud[2] == loud[3]


def test_a_note_that_begins_while_another_is_held_is_left_out_and_reported(song):
    _, parts, report = song({"L": ["4:one/under"], "T": ["4"], "R": ["4"], "B": ["4"]})
    assert [n["noteIds"] for n in parts["L"]] == [["n1L"]]
    assert report["notes left out because another one is still held"] == ["x1L"]
