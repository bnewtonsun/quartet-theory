"""Checks a score and its companion files, or a saved project, against the contract.

Usage: validate.py <folder or project file> [song file made from that project]"""
import hashlib, json, pathlib, sys, tempfile, zipfile
from fractions import Fraction
from itertools import accumulate
import jsonschema
from lxml import etree

from edits import apply_edits, apply_marks, named_places, read_voices, semis
from performance import read_marks
from signature import correct
from song import check_song
from transpose import move_name, move_pitch, read_shifts, signatures

DEGREE = {"1": 0, "2": 2, "3": 4, "4": 5, "5": 7, "6": 9, "7": 11, "9": 14, "11": 17, "13": 21}

def read_score(path):
    """Return {note id: facts} and {measure id: length}, with positions in quarter notes."""
    notes, lengths = {}, {}
    for part in etree.parse(str(path)).getroot().iter("part"):
        div, bar = Fraction(1), Fraction(4)
        for m in part.iter("measure"):
            if m.findtext("attributes/divisions"): div = Fraction(m.findtext("attributes/divisions"))
            if m.find("attributes/time") is not None:
                bar = Fraction(int(m.findtext("attributes/time/beats")) * 4, int(m.findtext("attributes/time/beat-type")))
            t = last = Fraction(0)
            for el in m:
                if el.tag == "backup": t -= Fraction(el.findtext("duration")) / div
                elif el.tag == "forward": t += Fraction(el.findtext("duration")) / div
                elif el.tag == "note" and el.find("grace") is None:
                    d = Fraction(el.findtext("duration")) / div
                    start = last if el.find("chord") is not None else t
                    if el.find("chord") is None: last, t = t, t + d
                    p = el.find("pitch")
                    name = p is not None and p.findtext("step") + {-2: "bb", -1: "b", 0: "", 1: "#", 2: "##"}[int(p.findtext("alter") or 0)] + p.findtext("octave")
                    if el.get("id") in notes or not el.get("id"): raise SystemExit(f"FAIL missing or repeated note id in {m.get('id')}")
                    notes[el.get("id")] = dict(part=part.get("id"), voice=el.findtext("voice"), measure=m.get("id"), start=start, dur=d, pitch=name or None,
                                               tie=el.find("tie[@type='start']") is not None)
            lengths[m.get("id")] = Fraction(0) + bar if m.get("implicit") != "yes" else None
    return notes, lengths

FIFTHS = dict(F=-1, C=0, G=1, D=2, A=3, E=4, B=5)

def fifths_from_c(name):
    """Fifths from C to a spelled root, so Gb (-6) and F# (6) stay distinct but share a place on the circle."""
    return FIFTHS[name[0]] + 7 * (name.count("#") - name[1:].count("b"))

def interval_kind(steps):
    return {0: "same-root", -1: "falling-fifth", 1: "rising-fifth"}.get(steps) or {5: "half-step", 2: "whole-step", 3: "third", 4: "third", 6: "tritone"}[abs(steps)]

def check_harmony(a):
    """Check everything in the analysis that follows from the chord roots by arithmetic. Required from version 0.3."""
    if a["contractVersion"] in ("0.1", "0.2"): return []
    bad, chords = [], a["chords"]
    places = [(f"key {k['tonic']}", k["tonic"], k) for k in a["keys"]] + [(c["id"], c["root"], c) for c in chords]
    places += [(f"{c['id']} standsFor", c["standsFor"]["root"], c["standsFor"]) for c in chords if "standsFor" in c]
    for label, root, item in places:
        want = fifths_from_c(root) if root else None
        if item.get("fifthsFromC") != want: bad.append(f"analysis: {label} should have fifthsFromC {want}")
    for i, c in enumerate(chords):
        if (c["root"] is None) != (c["name"] == "N.C.") or c["root"] is None and c["function"]:
            bad.append(f"analysis: {c['id']} must have no root, the name N.C. and an empty function together")
        if not 0 <= c.get("keyIndex", -1) < len(a["keys"]): bad.append(f"analysis: {c['id']} needs a keyIndex that points at a key")
        if any("nonChordKind" in x and x["degree"] != "non-chord" for x in c["members"]):
            bad.append(f"analysis: {c['id']} gives a nonChordKind to a chord tone")
        levels = [x.get("level") for x in c["members"]]
        if None in levels and (set(levels) != {None} or "balance" in c): bad.append(f"analysis: {c['id']} needs a level for every note, or for none")
        if "balanceFrom" in c and (None in levels or "balance" in c): bad.append(f"analysis: {c['id']} has levels from a person, so it needs all of them and no reason")
        elif levels and None not in levels and "balanceFrom" not in c and max(levels) != 0: bad.append(f"analysis: the loudest note of {c['id']} must have the level 0")
        after = c["root"] and next((n for n in chords[i + 1:] if n["root"] and n["name"] != c["name"]), None)
        want = None
        if after:
            steps = (fifths_from_c(after["root"]) - fifths_from_c(c["root"]) + 5) % 12 - 5
            want = dict(toChordId=after["id"], steps=steps, kind=interval_kind(steps))
        if c.get("motion") != want: bad.append(f"analysis: {c['id']} motion should be {want}")
    order = {c["id"]: i for i, c in enumerate(chords)}
    for p in a.get("progressions", []):
        at = [order.get(i, -1) for i in p["chordIds"]]
        gaps = [(chords[x], n) for x, y in zip(at, at[1:]) for n in chords[x + 1:y]]
        if -1 in at or at != sorted(set(at)) or any(n["root"] and n["name"] != prev["name"] for prev, n in gaps):
            bad.append(f"analysis: {p['id']} must list chords in order and skip only repeats and N.C.")
    return bad

def schema_problems(name, data):
    schema = json.loads((pathlib.Path(__file__).parent / f"schemas/{name}.schema.json").read_text(encoding="utf-8"))
    return [f"{name}: {e.json_path} {e.message}" for e in jsonschema.Draft202012Validator(schema).iter_errors(data)]

def sha256(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def load(folder, names):
    """Return (problems, {name: data}) for the JSON files that describe score.musicxml in this folder."""
    sha, bad, docs = sha256(folder / "score.musicxml"), [], {}
    for n in names:
        docs[n] = json.loads((folder / f"{n}.json").read_text(encoding="utf-8"))
        bad += schema_problems(n, docs[n])
        if docs[n].get("scoreSha256") != sha: bad.append(f"{n}: describes a different score")
    return bad, docs

def check_reading(r, notes, lengths):
    bad = []
    if set(r["notes"]) != {k for k, v in notes.items() if v["pitch"]}: bad.append("reading: notes do not match the score")
    if any(line[end] not in r["notes"] for line in r.get("melodyLines", []) for end in ("from", "to")): bad.append("reading: a line for the melody leads to an unknown note")
    for m, length in lengths.items():
        for key, vid in read_voices(notes, r).items():
            # Where a part divides, the notes of one stem count once.
            total = sum(dur for _, dur, _ in {(n["start"], n["dur"], None if n["pitch"] else k) for k, n in notes.items() if n["measure"] == m and (n["part"], n["voice"]) == key})
            flagged = any(i["kind"] in ("measure-length", "missing-voice") and i.get("measureId") == m for i in r["issues"])
            if length and total != length and not flagged: bad.append(f"score: {vid} fills {total} of {length} beats in {m} and no issue says so")
    return bad

def check_chords(a, notes):
    bad = []
    for c in a["chords"]:
        t = Fraction(c["offset"])
        sounding = {k for k, n in notes.items() if n["pitch"] and n["measure"] == c["measureId"] and n["start"] <= t < n["start"] + n["dur"]}
        if {x["noteId"] for x in c["members"]} != sounding: bad.append(f"analysis: {c['id']} does not list exactly the notes that sound")
        for x in c["members"]:
            n = notes.get(x["noteId"])
            if not n: continue
            if n["pitch"] != x["printed"]: bad.append(f"analysis: {c['id']} misquotes {x['noteId']}")
            if semis(x["spelled"]) != semis(x["printed"]): bad.append(f"analysis: {c['id']} respells {x['noteId']} to a different sound")
            if c["root"] and x["degree"] != "non-chord":
                num = x["degree"].lstrip("b#"); want = DEGREE[num] + x["degree"].count("#") - x["degree"].count("b")
                if (semis(x["printed"]) - semis(c["root"], False) - want) % 12: bad.append(f"analysis: {x['noteId']} is not the {x['degree']} of {c['root']}")
    return bad + check_harmony(a)

def measure_sizes(notes, lengths):
    """How long each measure really lasts, in quarter notes."""
    return {m: max((n["start"] + n["dur"] for n in notes.values() if n["measure"] == m), default=length or Fraction(0)) for m, length in lengths.items()}

def measure_starts(notes, lengths):
    """Where each measure begins, in quarter notes from the start of the piece."""
    sizes = measure_sizes(notes, lengths)
    return dict(zip(sizes, accumulate(sizes.values(), initial=Fraction(0))))

def check_names(a, held, starts):
    """The analysis must use every chord name and key that a correction fixed, and say so."""
    bad, place = [], lambda x: starts[x["measureId"]] + Fraction(x["offset"])
    for c in a["chords"]:
        fixed = [e for field, start, stop, e in held if field == "chord-name" and start <= place(c) < stop]
        if fixed and (c["name"], c.get("fromCorrection")) != (fixed[-1]["after"], fixed[-1]["id"]):
            bad.append(f"analysis: {c['id']} should be {fixed[-1]['after']}, from correction {fixed[-1]['id']}")
        if not fixed and "fromCorrection" in c: bad.append(f"analysis: {c['id']} claims a correction that does not exist")
    for start, e in {start: e for field, start, _, e in held if field == "key"}.items():
        k = max((k for k in a["keys"] if place(k) <= start), key=place, default=None)
        if not k or (f"{k['tonic']} {k['mode']}", k.get("fromCorrection")) != (e["after"], e["id"]): bad.append(f"analysis: the key should be {e['after']}, from correction {e['id']}")
    return bad + check_melody(a, held, starts)

def check_melody(a, held, starts):
    """Who has the melody: turns in order from the start of the song, with what a person decided."""
    turns, said = a.get("melody"), [h[1:] for h in held if h[0] == "melody"]
    if not turns: return ["analysis: does not say who has the melody, but a correction does"] * bool(said)
    if any(t["measureId"] not in starts for t in turns): return ["analysis: the melody names a measure the score does not have"]
    at = [starts[t["measureId"]] + Fraction(t["offset"]) for t in turns]
    bad = ["analysis: the melody has to begin with the song and go on in order"] * (at[0] != 0 or at != sorted(set(at)))
    for turn, start in zip(turns, at):
        own = next((e for a0, a1, e in said[::-1] if a0 <= start < a1), None)  # where two decisions overlap, the later one holds
        if (own and own["id"]) != turn.get("fromCorrection") or own and own["after"] != turn["voice"]:
            bad.append(f"analysis: the melody in {turn['measureId']} does not follow from the corrections")
    hidden = lambda i, a0, a1: any(b0 < a1 and a0 < b1 for b0, b1, _ in said[i + 1:])
    return bad + [f"analysis: the melody leaves out correction {e['id']}" for i, (a0, a1, e) in enumerate(said)
                  if not hidden(i, a0, a1) and e["id"] not in [t.get("fromCorrection") for t in turns]]

def sung(notes, *more):
    return {k: tuple(n[f] for f in ("measure", "singer", "start", "dur", "pitch", *more)) for k, n in notes.items() if n["pitch"]}

OLD_MARKS = ("0.1", "0.2", "0.3", "0.4", "0.5", "0.6", "0.7", "0.8", "0.10")  # no correction could change a sign or a mark yet

def check_marks(wanted, found):
    """The signs for the order of singing and the printed marks of the corrected score must follow from the corrections."""
    plain = lambda marks: sorted((at, text) for at, _, text in marks)
    bad = [f"corrected score: the signs in {m} should be {' '.join(s) or 'none'}" for m, s in wanted[0].items() if s != found[0].get(m)]
    return bad + [f"corrected score: the marks in {m} do not follow from the corrections" for m, w in wanted[1].items() if plain(w) != plain(found[1].get(m, []))]

def check_signatures(original, corrected, moved, edits):
    """Each key signature follows from the corrections, and in a transposed song it moves as far as the notes under it."""
    parts = lambda path: list(etree.parse(str(path)).getroot().iter("part"))
    wanted = [{m: [said[m]] for m in said} if (said := correct(p, edits)[0]) else signatures(p) for p in parts(original)]
    return [f"corrected score: the key signature in {m} does not follow from the corrections" for old, new in zip(wanted, map(signatures, parts(corrected)))
            for m, held in old.items() if m in moved and new.get(m) != [k + moved[m] for k in held]]

def check_tracks(folder):
    """The exported voices, with the song file they were sung from. That one may be older than the score."""
    missing = [n for n in ("tracks.json", "song.json") if not (folder / n).exists()]
    if missing: return [f"tracks: vocals/tracks/{n} is missing" for n in missing]
    tracks, song = (json.loads((folder / n).read_text(encoding="utf-8")) for n in ("tracks.json", "song.json"))
    bad = schema_problems("tracks", tracks) + schema_problems("song", song)
    if bad: return bad
    if tracks["songSha256"] != sha256(folder / "song.json"): bad.append("tracks: were not sung from this song file")
    singers = {p["voice"] for p in song["parts"]}
    bad += [f"tracks: the song file has no singer {v}" for v in tracks["parts"] if v not in singers]
    return bad + [f"tracks: {p['file']} is missing" for p in tracks["parts"].values() if not (folder / p["file"]).exists()]

def check_notes(path, singers):
    """What people wrote for the singers. Only the form counts, since a measure may be gone after a rewriting."""
    if not path.exists(): return []
    data = json.loads(path.read_text(encoding="utf-8"))
    bad = schema_problems("notes", data)
    if bad: return bad
    ids = [n["id"] for n in data["notes"]]
    bad = ["notes: two notes have the same id"] * (len(set(ids)) < len(ids))
    return bad + [f"notes: {n['id']} is for an unknown singer {n['voice']}" for n in data["notes"] if n["voice"] not in singers]

def check_balance(path, singers, analysis):
    """The chords that a person balanced by hand. The analysis has to follow them. A chord may be gone after a correction."""
    if not path.exists(): return []
    data = json.loads(path.read_text(encoding="utf-8"))
    bad = schema_problems("balance", data)
    if bad: return bad
    places = [(c["measureId"], c["offset"]) for c in data["chords"]]
    bad = ["balance: two entries are for the same chord"] * (len(set(places)) < len(places))
    wanted = {(c["measureId"], c["offset"]): c["levels"] for c in data["chords"]}
    for c in analysis["chords"]:
        hand = wanted.get((c["measureId"], c["offset"]))
        if hand and (c.get("balanceFrom") != "chord" or any(m["level"] != hand.get(m["voice"], m["level"]) for m in c["members"])):
            bad.append(f"balance: the analysis of {c['id']} does not follow what a person set")
    return bad + [f"balance: {c['measureId']} has an unknown singer {v}" for c in data["chords"] for v in c["levels"] if v not in singers]

def check_plan(path):
    """The song map. Measures may be gone after a rewriting, so only what the file says about itself counts."""
    if not path.exists(): return []
    data = json.loads(path.read_text(encoding="utf-8"))
    bad = schema_problems("plan", data)
    if bad: return bad
    length = sum(m["length"] for m in data["measures"])
    starts, ids = [s["at"] for s in data["sections"]], [n["id"] for n in data["notes"]]
    bad = ["plan: two notes have the same id"] * (len(set(ids)) < len(ids))
    bad += ["plan: the first section does not begin with the song"] * (starts[0] != 0)
    bad += ["plan: the sections are not in order"] * (starts != sorted(set(starts)))
    bad += ["plan: the line does not fit the length of the song"] * (len(data["line"]) != int(length * 4 + 0.5) + 1)
    places = [*starts, *(n["at"] for n in data["notes"]), *data["hooks"], data.get("peak", 0)]
    return bad + ["plan: a place is after the end of the song"] * (max(places) > length)

def check_vocals(folder, song, notes, lengths):
    """The vocal settings of a project and, when there is one, the song file made from it."""
    path, settings = folder / "vocals/settings.json", None
    if path.exists():
        settings = json.loads(path.read_text(encoding="utf-8"))
        bad = schema_problems("vocal-settings", settings)
        if bad: return bad
        named = settings.get("order", []) + [t["at"]["measureId"] for t in settings.get("tempo", [])]
        bad = [f"vocal-settings: the score has no measure {m}" for m in named if m not in lengths]
        if bad: return bad
    bad = check_tracks(folder / "vocals/tracks") if (folder / "vocals/tracks").exists() else []
    if bad or not song: return bad
    song = json.loads(pathlib.Path(song).read_text(encoding="utf-8"))
    sources = dict(scoreSha256="corrected/score.musicxml", analysisSha256="corrected/analysis.json", settingsSha256="vocals/settings.json")
    old = [f"song: was not made from this {name}" for key, name in sources.items()
           if (key in song or name == "vocals/settings.json" and settings) and song.get(key) != (sha256(folder / name) if (folder / name).exists() else None)]
    return schema_problems("song", song) or old or check_song(song, settings, notes, measure_sizes(notes, lengths))

def check_project(folder, song=None):
    """A saved project: the untouched originals, and the corrected score with its analysis, which must follow from them."""
    fixed = folder / "corrected"
    missing = [n for n in ("score.musicxml", "corrections.json", "corrected/score.musicxml", "corrected/analysis.json") if not (folder / n).exists()]
    if missing: return [f"project: {n} is missing" for n in missing]
    bad, docs = load(folder, ["corrections"] + ["reading"] * (folder / "reading.json").exists())
    more, corrected = load(fixed, ["analysis"])
    if bad or more: return bad + [f"corrected {p}" for p in more]
    notes, lengths = read_score(folder / "score.musicxml")
    voices = read_voices(notes, docs.get("reading"))
    if "reading" in docs: bad += check_reading(docs["reading"], notes, lengths)
    edits = docs["corrections"]["edits"]
    fixes = [correct(p, edits) for p in etree.parse(str(folder / "score.musicxml")).getroot().iter("part")]
    for _, pitches in fixes:
        for k, pitch in pitches.items(): notes[k]["pitch"] = pitch
    bad += [f"corrections: {e['id']} names a measure the score does not have" for e in edits if e.get("field") == "key-signature" and e["at"]["measureId"] not in lengths]
    problems, wanted = apply_edits(edits, notes, lengths, voices)
    have, _ = read_score(fixed / "score.musicxml")
    semitones = docs["corrections"].get("transpose", 0)
    moved = read_shifts(folder / "score.musicxml", semitones, fixes[0][0])
    for n in wanted.values():
        if n["pitch"] and n["measure"] in moved: n["pitch"] = move_pitch(n["pitch"], moved[n["measure"]], semitones)
    if semitones or any(said for said, _ in fixes): bad += check_signatures(folder / "score.musicxml", fixed / "score.musicxml", moved, edits)
    ties = () if docs["corrections"]["contractVersion"] in ("0.1", "0.2", "0.3", "0.4") else ("tie",)
    singing = apply_edits([], have, lengths, voices)[1]
    wanted, found = sung(wanted, *ties), sung(singing, *ties)
    bad += [f"corrected score: {k} does not follow from the corrections" for k in sorted(wanted.keys() | found.keys()) if wanted.get(k) != found.get(k)]
    if docs["corrections"]["contractVersion"] not in OLD_MARKS:
        said, *marked = apply_marks(docs["corrections"]["edits"], *read_marks(folder / "score.musicxml"))
        bad += said + check_marks(marked, read_marks(fixed / "score.musicxml"))
    starts = measure_starts(have, lengths)
    more, held = named_places(docs["corrections"]["edits"], starts)
    held = [(field, start, stop, {**e, "after": move_name(field, e["after"], moved[e["at"]["measureId"]])}) for field, start, stop, e in held]
    return (bad + problems + more + check_chords(corrected["analysis"], have) + check_names(corrected["analysis"], held, starts)
            + check_vocals(folder, song, singing, lengths) + check_notes(folder / "viewer/notes.json", set(voices.values()))
            + check_balance(folder / "viewer/balance.json", set(voices.values()), corrected["analysis"]) + check_plan(folder / "viewer/plan.json"))

def check(path, song=None):
    path = pathlib.Path(path)
    if path.is_file():
        with tempfile.TemporaryDirectory() as tmp:
            zipfile.ZipFile(path).extractall(tmp)
            return check_project(pathlib.Path(tmp), song)
    if (path / "corrected").exists(): return check_project(path, song)
    if song: return ["song: needs a saved project to be checked against"]
    notes, lengths = read_score(path / "score.musicxml")
    bad, docs = load(path, ("reading", "analysis", "corrections"))
    if bad: return bad
    edits = docs["corrections"]["edits"]
    return (check_reading(docs["reading"], notes, lengths) + check_chords(docs["analysis"], notes)
            + apply_edits(edits, notes, lengths, read_voices(notes, docs["reading"]))[0] + apply_marks(edits, *read_marks(path / "score.musicxml"))[0] + named_places(edits, measure_starts(notes, lengths))[0])

if __name__ == "__main__":
    problems = check(*sys.argv[1:])
    print("\n".join("FAIL " + p for p in problems) or "OK: the files follow the contract")
    sys.exit(bool(problems))
