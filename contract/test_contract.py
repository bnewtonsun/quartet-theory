"""The sample must pass the contract, and each kind of broken file must be caught."""
import hashlib, json, pathlib, shutil, zipfile

import pytest

import signature
import transpose
import validate

SAMPLE = pathlib.Path(__file__).parent / "sample"
PROJECT = pathlib.Path(__file__).parent / "sample-project"


@pytest.fixture
def folder(tmp_path):
    return pathlib.Path(shutil.copytree(SAMPLE, tmp_path / "sample"))


def edit(folder, name, change):
    path = folder / f"{name}.json"
    data = json.loads(path.read_text())
    change(data)
    path.write_text(json.dumps(data))


def test_sample_follows_the_contract():
    assert validate.check(SAMPLE) == []


@pytest.mark.parametrize("name, change, problem", [
    ("analysis", lambda d: d["chords"][1]["members"][0].update(degree="5"), "is not the 5 of D"),
    ("analysis", lambda d: d["chords"][4]["members"][0].update(spelled="F4"), "to a different sound"),
    ("reading", lambda d: d["notes"].pop("n1T"), "notes do not match the score"),
    ("analysis", lambda d: d.update(scoreSha256="0" * 64), "describes a different score"),
])
def test_broken_files_are_caught(folder, name, change, problem):
    edit(folder, name, change)
    assert any(problem in p for p in validate.check(folder))


def test_short_measure_must_be_reported(folder):
    score = folder / "score.musicxml"
    score.write_text(score.read_text().replace("<duration>2</duration>", "<duration>1</duration>", 1))
    sha = hashlib.sha256(score.read_bytes()).hexdigest()
    for name in ("reading", "analysis", "corrections"):
        edit(folder, name, lambda d: d.update(scoreSha256=sha))
    assert any("fills 3 of 4 beats in m1" in p for p in validate.check(folder))


AI = dict(by=dict(kind="ai", name="sample-model"), confidence=.9, reason="Seen on the page.")


def pitch_edit(**changes):
    return {**dict(id="e9", op="set", noteId="n1L", field="pitch", before="A3", after="G3"), **changes}


@pytest.mark.parametrize("edit_, problem", [
    (pitch_edit(noteId="n99L"), "refers to unknown note"),
    (pitch_edit(before="B3"), "expects B3 but n1L is A3"),
    (pitch_edit(noteId="n5T", before="E4", after="F4", **AI), "lets an AI override a person"),
    (pitch_edit(by=dict(kind="ai", name="sample-model")), "'reason' is a required property"),
    (pitch_edit(verse=2), "'lyric' was expected"),
])
def test_bad_corrections_are_caught(folder, edit_, problem):
    edit(folder, "corrections", lambda d: d["edits"].append(edit_))
    assert any(problem in p for p in validate.check(folder))


def test_a_person_decides_about_the_words_of_one_verse_only(folder):
    word = lambda **more: dict(op="set", noteId="n1L", field="lyric", before="", after="x", **more)
    edit(folder, "corrections", lambda d: d["edits"].extend([word(id="e3"), word(id="e4", verse=2, **AI)]))
    assert validate.check(folder) == []
    edit(folder, "corrections", lambda d: d["edits"].append(word(id="e5", verse=1, **AI)))
    assert any("lets an AI override a person" in p for p in validate.check(folder))


def test_an_undone_or_proposed_edit_leaves_the_note_alone(folder):
    edits = [pitch_edit(id="e3", status="undone", **AI), pitch_edit(id="e4", status="proposed", **AI), pitch_edit(id="e5")]
    edit(folder, "corrections", lambda d: d["edits"].extend(edits))
    assert validate.check(folder) == []


@pytest.mark.parametrize("change, problem", [
    (lambda d: d["chords"][4].update(fifthsFromC=6), "c5 should have fifthsFromC -6"),
    (lambda d: d["chords"][1]["motion"].update(steps=1), "c2 motion should be"),
    (lambda d: d["chords"][2].pop("motion"), "c3 motion should be"),
    (lambda d: d["chords"][4]["standsFor"].update(fifthsFromC=6), "c5 standsFor should have fifthsFromC 0"),
    (lambda d: d["chords"][0].update(keyIndex=1), "c1 needs a keyIndex"),
    (lambda d: d["chords"][0].update(name="N.C."), "c1 must have no root"),
    (lambda d: d["chords"][0]["members"][0].update(nonChordKind="passing"), "nonChordKind to a chord tone"),
    (lambda d: d["progressions"][0]["chordIds"].pop(2), "p1 must list chords in order"),
    (lambda d: d["chords"][0]["members"][0].pop("level"), "c1 needs a level for every note, or for none"),
    (lambda d: [m.pop("level") for m in d["chords"][0]["members"]], "c1 needs a level for every note, or for none"),
    (lambda d: [m.update(level=m["level"] - 1) for m in d["chords"][0]["members"]], "the loudest note of c1 must have the level 0"),
])
def test_harmony_mistakes_are_caught(folder, change, problem):
    edit(folder, "analysis", change)
    assert any(problem in p for p in validate.check(folder))


def test_motion_and_progressions_skip_moments_without_a_chord(folder):
    def silence_g7(d):
        d7, g7 = d["chords"][1:3]
        g7.update(root=None, name="N.C.", function="", quality="none")
        g7.pop("fifthsFromC"), g7.pop("motion")
        d7["motion"] = dict(toChordId="c4", steps=-2, kind="whole-step")
        d["progressions"][0]["chordIds"].remove("c3")
    edit(folder, "analysis", silence_g7)
    assert validate.check(folder) == []


def test_levels_can_be_left_out(folder):
    def without_levels(d):
        for chord in d["chords"]:
            chord.pop("balance")
            for member in chord["members"]: member.pop("level")
    edit(folder, "analysis", without_levels)
    assert validate.check(folder) == []


def test_every_root_has_one_place_on_the_circle():
    clockwise = ["C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#", "F"]
    assert [validate.fifths_from_c(n) % 12 for n in clockwise] == list(range(12))
    assert (validate.fifths_from_c("Gb"), validate.fifths_from_c("F#")) == (-6, 6)


INSERT = dict(op="insert", noteId="x9", duration="1", voice="L", after="G3")


def at(measure, offset): return dict(measureId=measure, offset=offset)


def follow(folder, *edits):
    """(problems, {note id: start, length, pitch}) after these edits"""
    notes, lengths = validate.read_score(folder / "score.musicxml")
    voices = validate.read_voices(notes)
    problems, after = validate.apply_edits([dict(id=f"e{i}", **e) for i, e in enumerate(edits)], notes, lengths, voices)
    return problems, {k: (str(n["start"]), str(n["dur"]), n["pitch"], n["singer"]) for k, n in after.items()}


def test_an_added_note_moves_the_next_one_only_as_far_as_needed(folder):
    shorten = [dict(op="set", noteId=n, field="duration", before="2", after="1") for n in ("n1L", "n2L")]
    problems, notes = follow(folder, *shorten, dict(INSERT, at=at("m1", "1")))
    assert problems == [] and notes["x9"][:2] == ("1", "1") and notes["n2L"][:2] == ("2", "1")
    problems, notes = follow(folder, *shorten, dict(INSERT, at=at("m1", "3")))
    assert problems == [] and notes["n2L"][:2] == ("1", "1")


def test_a_divided_part_moves_together(folder):
    score = folder / "score.musicxml"
    second = '<note id="n2M"><chord/><pitch><step>F</step><octave>3</octave></pitch><duration>2</duration><voice>2</voice><type>half</type></note>'
    before, after = score.read_text().split('<note id="n2L">')
    score.write_text(before + '<note id="n2L">' + after.replace("</note>", "</note>" + second, 1))
    shorten = [dict(op="set", noteId=n, field="duration", before="2", after="1") for n in ("n1L", "n2L")]
    problems, notes = follow(folder, *shorten, dict(INSERT, at=at("m1", "1")))
    assert problems == [] and notes["x9"][0] == "1" and notes["n2L"][:2] == notes["n2M"][:2] == ("2", "1")
    assert follow(folder, dict(op="set", noteId="n2T", field="voice", before="T", after="L"))[0] == ["corrections: L sings two notes at once in m1"]


def test_two_singers_can_swap_notes(folder):
    swap = [dict(op="set", noteId="n1T", field="voice", before="T", after="L"), dict(op="set", noteId="n1L", field="voice", before="L", after="T")]
    problems, notes = follow(folder, *swap)
    assert problems == [] and (notes["n1T"][3], notes["n1L"][3]) == ("L", "T")
    assert follow(folder, swap[0])[0] == ["corrections: L sings two notes at once in m1"]


@pytest.mark.parametrize("edits, problem", [
    ([dict(INSERT, at=at("m1", "1"))], "e0 starts in the middle of another note"),
    ([dict(INSERT, at=at("m1", "0"))], "L has too many beats in m1"),
    ([dict(INSERT, at=at("m9", "0"))], "e0 needs a measure and a singer that the score has"),
    ([dict(INSERT, at=at("m1", "0"), noteId="n1L")], "e0 inserts a note that already exists"),
    ([dict(op="delete", noteId="n1L"), dict(INSERT, at=at("m1", "0"), **AI)], "e1 lets an AI override a person who wants no note there"),
])
def test_bad_note_changes_are_caught(folder, edits, problem):
    assert f"corrections: {problem}" in follow(folder, *edits)[0]


TIE = dict(op="set", noteId="n4T", field="tie", before="", after="start")


def is_tied(folder, *edits):
    notes, lengths = validate.read_score(folder / "score.musicxml")
    return validate.apply_edits([dict(id=f"e{i}", **e) for i, e in enumerate(edits)], notes, lengths, validate.read_voices(notes))[1]["n4T"]["tie"]


def test_a_tie_holds_only_while_the_next_note_has_the_same_sound(folder):
    pitch = dict(op="set", noteId="n5T", field="pitch", before="E4")
    assert follow(folder, TIE)[0] == [] and is_tied(folder, TIE)
    assert not is_tied(folder, TIE, dict(pitch, after="F4")) and is_tied(folder, TIE, dict(pitch, after="Fb4"))
    assert not is_tied(folder, TIE, dict(TIE, before="start", after=""))
    assert not is_tied(folder, TIE, dict(op="set", noteId="n4T", field="duration", before="2", after="1"))
    assert follow(folder, dict(TIE, noteId="n3T"))[0] == ["corrections: e0 ties n3T to nothing, because no note of the same pitch follows it directly"]


SPLIT = [dict(op="set", noteId="n6L", field="duration", before="4", after="2", group="g"),
         dict(op="insert", noteId="x9", at=at("m4", "2"), duration="2", voice="L", after="A3", group="g"),
         dict(op="set", noteId="n6L", field="tie", before="", after="start", group="g")]
PROPOSED = dict(AI, status="proposed")


def grouped(edits, **changes): return [dict(e, **changes) for e in edits]


def test_a_group_counts_as_one_decision(folder):
    problems, notes = follow(folder, *SPLIT)
    assert problems == [] and notes["n6L"][1] == notes["x9"][1] == "2"
    problems, notes = follow(folder, *grouped(SPLIT, **PROPOSED))
    assert problems == [] and notes["n6L"][1] == "4" and "x9" not in notes
    problems, notes = follow(folder, *grouped(SPLIT, **PROPOSED), *grouped(SPLIT, group="mine", answers="g"))
    assert problems == [] and "x9" in notes


@pytest.mark.parametrize("edits, problem", [
    ([SPLIT[0], dict(SPLIT[1], status="undone")], "g must be one decision, with one author and one status"),
    ([SPLIT[0], dict(SPLIT[1], **AI)], "g must be one decision, with one author and one status"),
    ([SPLIT[0], TIE, SPLIT[1]], "g is used twice, or its edits do not stand together"),
    (grouped(SPLIT[1:], **PROPOSED), "e0 starts in the middle of another note"),
    ([dict(op="set", noteId="n6L", field="duration", before="4", after="5", **PROPOSED)], "e0 does not fit: L has too many beats in m4"),
    ([dict(op="reject", answers="g")], "e0 answers g, which is not an earlier proposal"),
    ([*grouped(SPLIT, **PROPOSED), dict(op="reject", answers="g", **AI)], "e3 answers a proposal, which only a person can do"),
    ([dict(TIE, **PROPOSED), dict(op="reject", answers="e0"), dict(TIE, **AI)], "e2 lets an AI override a person on n4T"),
    ([dict(op="delete", noteId="n6L"), dict(op="set", noteId="n6L", field="pitch", before="", after="A3", **AI)], "e1 lets an AI override a person on n6L"),
    ([dict(op="delete", noteId="n6L"), dict(op="delete", noteId="n6L")], "e1 deletes n6L, which is a rest"),
])
def test_bad_groups_and_answers_are_caught(folder, edits, problem):
    assert f"corrections: {problem}" in follow(folder, *edits)[0]


def test_an_added_note_needs_a_place(folder):
    edit(folder, "corrections", lambda d: d["edits"].append(dict(INSERT, id="e9")))
    assert any("'at' is a required property" in p for p in validate.check(folder))


@pytest.fixture
def project(tmp_path):
    return pathlib.Path(shutil.copytree(PROJECT, tmp_path / "project"))


def test_a_saved_project_passes_as_a_folder_and_as_one_file(tmp_path):
    assert validate.check(PROJECT) == []
    path = tmp_path / "tag.barbershop"
    with zipfile.ZipFile(path, "w") as z:
        for f in PROJECT.rglob("*.*"): z.write(f, f.relative_to(PROJECT))
    assert validate.check(path) == []


@pytest.mark.parametrize("name, change, problem", [
    ("corrections", lambda d: d["edits"][0].update(after="D3"), "x1 does not follow from the corrections"),
    ("corrections", lambda d: d["edits"][0].update(status="undone"), "x1 does not follow from the corrections"),
    ("corrections", lambda d: d["edits"][1].update(after="C7"), "c5 should be C7, from correction e2"),
    ("corrections", lambda d: d["edits"][1].update(status="undone"), "c5 claims a correction that does not exist"),
    ("corrections", lambda d: d["edits"][6].update(status="undone"), "n4T does not follow from the corrections"),
    ("corrections", lambda d: d["edits"][7].pop("answers"), "'answers' is a required property"),
    ("corrections", lambda d: d["edits"][2].update(after="D minor"), "the key should be D minor, from correction e3"),
    ("corrections", lambda d: d["edits"].append(dict(d["edits"][1], id="e4", at=at("m2", "2"), duration="6", after="C7", **AI)), "lets an AI override a person's chord-name"),
    ("corrected/analysis", lambda d: d["chords"][0].update(fromCorrection="e2"), "c1 claims a correction that does not exist"),
    ("corrected/analysis", lambda d: d["keys"][0].pop("fromCorrection"), "the key should be F major"),
])
def test_a_project_that_does_not_add_up_is_caught(project, name, change, problem):
    edit(project, name, change)
    assert any(problem in p for p in validate.check(project))


@pytest.mark.parametrize("change, problem", [
    (lambda d: d["notes"][0].update(voice="X"), "n1 is for an unknown singer X"),
    (lambda d: d["notes"][1].update(id="n1"), "two notes have the same id"),
    (lambda d: d["notes"][0].update(text=""), "notes"),
    (lambda d: d["notes"][0].pop("voice"), "'voice' is a required property"),
])
def test_bad_notes_for_the_singers_are_caught(project, change, problem):
    edit(project, "viewer/notes", change)
    assert any(problem in p for p in validate.check(project))


def test_notes_may_be_missing_or_about_a_measure_that_is_gone(project):
    edit(project, "viewer/notes", lambda d: d["notes"][0].update(measureId="gone"))
    assert validate.check(project) == []
    (project / "viewer/notes.json").unlink()
    assert validate.check(project) == []


@pytest.mark.parametrize("change, problem", [
    (lambda d: d["notes"][0].update(kind="loud"), "plan"),
    (lambda d: d["line"].pop(), "the line does not fit"),
    (lambda d: d["line"].__setitem__(0, 1.2), "plan"),
    (lambda d: d["sections"][0].update(at=1), "does not begin with the song"),
    (lambda d: d["sections"].append(dict(at=0, letter="B", name="")), "not in order"),
    (lambda d: d.update(peak=999), "after the end"),
    (lambda d: d["notes"][1].update(id="n1"), "two notes have the same id"),
])
def test_a_bad_song_map_is_caught(project, change, problem):
    edit(project, "viewer/plan", change)
    assert any(problem in p for p in validate.check(project))


@pytest.mark.parametrize("change, problem", [
    (lambda d: d["chords"][0]["levels"].update(L=3), "balance"),
    (lambda d: d["chords"].append(d["chords"][0]), "two entries are for the same chord"),
    (lambda d: d["chords"][0]["levels"].update(X=-1), "unknown singer X"),
    (lambda d: d["chords"][0]["levels"].update(L=-3), "does not follow what a person set"),
])
def test_a_bad_balance_is_caught(project, change, problem):
    edit(project, "viewer/balance", change)
    assert any(problem in p for p in validate.check(project))


def test_a_balance_may_be_for_a_chord_that_is_gone(project):
    edit(project, "viewer/balance", lambda d: d["chords"].append(dict(measureId="gone", offset="0", levels=dict(L=-1))))
    assert validate.check(project) == []


def test_a_song_map_may_be_missing_or_name_a_measure_that_is_gone(project):
    edit(project, "viewer/plan", lambda d: d["measures"][0].update(id="gone"))
    assert validate.check(project) == []
    (project / "viewer/plan.json").unlink()
    assert validate.check(project) == []


def test_a_project_without_its_corrected_score_is_caught(project):
    (project / "corrected/score.musicxml").unlink()
    assert validate.check(project) == ["project: corrected/score.musicxml is missing"]


@pytest.mark.parametrize("version", ["0.1", "0.2", "0.3", "0.4", "0.5", "0.6", "0.7"])
def test_files_from_older_versions_still_pass(folder, version):
    for name in ("reading", "analysis", "corrections"):
        edit(folder, name, lambda d: d.update(contractVersion=version))
    def without_circle(d):
        d.pop("progressions"), d["keys"][0].pop("fifthsFromC")
        for chord in d["chords"]:
            for field in ("fifthsFromC", "keyIndex", "motion", "standsFor"): chord.pop(field, None)
    if version in ("0.1", "0.2"): edit(folder, "analysis", without_circle)
    edit(folder, "corrections", lambda d: d.update(edits=[pitch_edit()]))
    assert validate.check(folder) == []


def test_the_sample_of_the_vocals_service_and_its_rules():
    data = json.loads((SAMPLE.parent / "sample-vocals-service.json").read_text())
    song = data["handoff"]
    check = lambda **change: validate.schema_problems("handoff", {**song, **change})
    assert validate.schema_problems("vocals-service", data) == check() == []
    without = {**data, "synthesizer": dict(found=False, script="missing", problem=dict(code="missing", message="It was not found."))}
    assert validate.schema_problems("vocals-service", without) == [] and validate.schema_problems("vocals-service", {**data, "contractVersion": "0.9"})
    assert song["scoreSha256"] == validate.sha256(PROJECT / "corrected/score.musicxml")
    assert check(state="failed") and check(problem=dict(code="x", message="y")) and check(revision=0)
    assert not check(state="failed", problem=dict(code="wrong-tracks", message="Tenor is silent."))


def test_the_sample_of_the_songs_in_a_book():
    data = json.loads((SAMPLE.parent / "sample-songs.json").read_text())
    assert validate.schema_problems("songs", data) == []
    assert validate.schema_problems("songs", {**data, "songs": [{"title": "", "first": 0, "last": 1}]})


def test_the_sample_of_the_library():
    data = json.loads((SAMPLE.parent / "sample-library.json").read_text())
    assert validate.schema_problems("library", data) == []
    assert validate.schema_problems("library", {**data, "sets": [{**data["sets"][0], "tracks": []}]}) and validate.schema_problems("library", {**data, "maybe": data["sets"]})


def test_notes_on_one_stem_count_once(folder):
    score = folder / "score.musicxml"
    text = score.read_text()
    note = text[text.index('<note id="n1B"'):]
    note = note[:note.index("</note>") + 7]
    low = note.replace('id="n1B"', 'id="x1B"').replace("<pitch>", "<chord/><pitch>").replace("<octave>2", "<octave>1")
    score.write_text(text.replace(note, note + low))
    sha = hashlib.sha256(score.read_bytes()).hexdigest()
    for name in ("reading", "analysis", "corrections"):
        edit(folder, name, lambda d: d.update(scoreSha256=sha))
    assert not any("fills" in p for p in validate.check(folder))


CASES = json.loads((SAMPLE.parent / "transpose-cases.json").read_text())


def test_the_rules_for_transposing():
    for c in CASES["shifts"]:
        assert list(transpose.shifts({i: [k] for i, k in enumerate(c["keys"])}, c["semitones"]).values()) == c["fifths"], c
    for c in CASES["pitches"]:
        assert transpose.move_pitch(c["pitch"], c["fifths"], c["semitones"]) == c["becomes"], c
        assert validate.semis(c["becomes"]) - validate.semis(c["pitch"]) == c["semitones"], c
    for c in CASES["names"]:
        assert transpose.move_name(c["field"], c["name"], c["fifths"]) == c["becomes"], c


def move_project(project, semitones, keys=0):
    """Does with the corrected files what the app does. `keys` is a mistake in the key signatures."""
    path = project / "corrected/score.musicxml"
    fifths = set(transpose.read_shifts(project / "score.musicxml", semitones).values()).pop()
    tree = validate.etree.parse(str(path))
    for p in tree.iter("pitch"):
        name = p.findtext("step") + {-1: "b", 0: "", 1: "#"}[int(p.findtext("alter") or 0)] + p.findtext("octave")
        new = transpose.move_pitch(name, fifths, semitones)
        for el in list(p): p.remove(el)
        for tag, text in (("step", new[0]), ("alter", str(new.count("#") - new[1:].count("b"))), ("octave", new[-1])):
            validate.etree.SubElement(p, tag).text = text
    for k in tree.iter("fifths"): k.text = str(int(k.text) + fifths + keys)
    tree.write(str(path))
    def move(d):
        d["scoreSha256"] = validate.sha256(path)
        for c in d["chords"]:
            for m in c["members"]: m.update({f: transpose.move_pitch(m[f], fifths, semitones) for f in ("printed", "spelled")})
            for x in (c, c.get("standsFor", {})):
                if x.get("root"): x.update(name=transpose.move_chord(x["name"], fifths), root=transpose.move_chord(x["root"], fifths), fifthsFromC=x["fifthsFromC"] + fifths)
        for k in d["keys"]: k.update(tonic=transpose.move_chord(k["tonic"], fifths), fifthsFromC=k["fifthsFromC"] + fifths)
    edit(project, "corrected/analysis", move)
    edit(project, "corrections", lambda d: d.update(transpose=semitones))


@pytest.mark.parametrize("semitones", [2, -2, 5])
def test_a_transposed_project_passes(project, semitones):
    shutil.rmtree(project / "vocals")
    move_project(project, semitones)
    assert validate.check(project) == []
    edit(project, "corrections", lambda d: d.update(transpose=semitones + 1))
    assert any("does not follow from the corrections" in p for p in validate.check(project))


def test_key_signatures_move_with_the_notes(project):
    move_project(project, 2, keys=1)
    assert any("the key signature in m1 does not follow" in p for p in validate.check(project))


SIGNED = json.loads((SAMPLE.parent / "signature-cases.json").read_text())


@pytest.mark.parametrize("case", SIGNED, ids=[c["says"] for c in SIGNED])
def test_the_rules_for_key_signatures(case):
    part = validate.etree.fromstring(case["score"]).find("part")
    assert signature.correct(part, case["edits"])[1] == case["becomes"]
    assert signature.wanted(part, case["edits"]) == case["signatures"]


def signature_edit(**changes):
    return {**dict(id="e20", op="set", field="key-signature", at=dict(measureId="m1", offset="0"), before="-1", after="0"), **changes}


def test_a_corrected_signature_changes_the_corrected_score(project):
    shutil.rmtree(project / "vocals")
    edit(project, "corrections", lambda d: d["edits"].append(signature_edit()))
    problems = validate.check(project)
    assert any("the key signature in m1 does not follow" in p for p in problems)
    # In measure 2, a natural and then a flat are printed before the lead's B. In measure 3 only the signature makes it a B flat.
    assert [p.split()[2] for p in problems if p.startswith("corrected score: n")] == ["n5L"]
    path = project / "corrected/score.musicxml"
    path.write_text(path.read_text().replace("<fifths>-1</fifths>", "<fifths>0</fifths>"))
    head, tail = path.read_text().split('<note id="n5L">')
    path.write_text(head + '<note id="n5L">' + tail.replace("<alter>-1</alter>", "", 1))
    edit(project, "corrected/analysis", lambda d: d.update(scoreSha256=validate.sha256(path)))
    assert not any(p.startswith("corrected score") for p in validate.check(project))


@pytest.mark.parametrize("edit_, problem", [
    (signature_edit(after="8"), "does not match"),
    (signature_edit(at=dict(measureId="m1", offset="1")), "'0' was expected"),
    (signature_edit(at=dict(measureId="m99", offset="0")), "names a measure the score does not have"),
    (dict(id="e20", op="set", field="title", after="New"), "'before' is a required property"),
    (dict(id="e20", op="confirm", field="arranger", before="A", after="A"), "'set' was expected"),
])
def test_bad_details_are_caught(project, edit_, problem):
    edit(project, "corrections", lambda d: d["edits"].append(edit_))
    assert any(problem in p for p in validate.check(project))


@pytest.mark.parametrize("wrong", [0, 13, 1.5])
def test_only_whole_half_steps_within_an_octave(project, wrong):
    edit(project, "corrections", lambda d: d.update(transpose=wrong))
    assert validate.check(project)


@pytest.mark.parametrize("change, problem", [
    (lambda d: d["melody"].pop(), "leaves out correction e12"),
    (lambda d: d["melody"][2].update(voice="T"), "melody in m4 does not follow"),
    (lambda d: d["melody"][1].update(fromCorrection="e12"), "melody in m3 does not follow"),
    (lambda d: d["melody"].pop(0), "has to begin with the song"),
    (lambda d: d.pop("melody"), "does not say who has the melody"),
])
def test_the_melody_must_follow_from_the_corrections(tmp_path, change, problem):
    shutil.copytree(PROJECT, tmp_path / "project")
    edit(tmp_path / "project/corrected", "analysis", change)
    assert any(problem in p for p in validate.check(tmp_path / "project"))


def test_a_line_for_the_melody_leads_from_note_to_note(folder):
    edit(folder, "reading", lambda d: d["melodyLines"].append({"from": "n1L", "to": "n99B"}))
    assert any("leads to an unknown note" in p for p in validate.check(folder))
