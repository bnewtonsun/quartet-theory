"""Builds the sample score with its companion files, and a sample saved project, used to test the contract.

The music is a six-chord tag written for this test, so it carries no third-party copyright.
"""
import hashlib, json, math, pathlib, wave

OUT = pathlib.Path(__file__).parent / "sample"
PROJECT = pathlib.Path(__file__).parent / "sample-project"
SONG = pathlib.Path(__file__).parent / "sample-song.json"
VERSION = "0.8"
NOTES = "0.27"
PLAN = "0.28"
DETAILS = "0.35"  # corrections that also hold the title, the arranger or a key signature
BALANCE = "0.34"  # a song in which a person balanced a chord by hand
LOUD = "0.37"  # a song file that says how loud each singer is on average
HAND = dict(T=-2, L=0, R=-2, B=-1)  # what the person chose for the third chord
MELODY, LINES = "0.29", "0.30"  # the versions of the files that say who has the melody, and where the lines for it are on the page
# name, start (measure, beat offset in quarters), length in quarters, lyric, {voice: printed pitch}
CHORDS = [
    ("F",   1, 0, 2, "Ring",  dict(T="C4", L="A3",  R="F3",  B="F2")),
    ("D7",  1, 2, 2, "that",  dict(T="C4", L="A3",  R="F#3", B="D3")),
    ("G7",  2, 0, 2, "chord", dict(T="D4", L="B3",  R="F3",  B="G2")),
    ("C7",  2, 2, 2, "once",  dict(T="E4", L="Bb3", R="G3",  B="C3")),
    ("Gb7", 3, 0, 4, "more",  dict(T="E4", L="Bb3", R="Db3", B="Gb2")),
    ("F",   4, 0, 4, "now",   dict(T="F4", L="A3",  R="C3",  B="F2")),
]
FINE = '<direction placement="above"><direction-type><words>Fine</words></direction-type><offset>4</offset><sound fine="yes"/></direction>'
RIT = '<direction placement="above"><direction-type><words>rit.</words></direction-type></direction>'
VOICES = dict(T=("Tenor", "P1", "1", "up"), L=("Lead", "P1", "2", "down"),
              R=("Baritone", "P2", "1", "up"), B=("Bass", "P2", "2", "down"))
# root, quality, function, {voice: (degree, spelling inside the chord)}, confidence, explanation
THEORY = [
    ("F", "major", "I", dict(T=("5", "C4"), L=("3", "A3"), R=("1", "F3"), B=("1", "F2")), .99, "The home chord of F major."),
    ("D", "dominant-seventh", "V7/ii", dict(T=("b7", "C4"), L=("5", "A3"), R=("3", "F#3"), B=("1", "D3")), .98, "A barbershop seventh on D that pulls toward G."),
    ("G", "dominant-seventh", "V7/V", dict(T=("5", "D4"), L=("3", "B3"), R=("b7", "F3"), B=("1", "G2")), .98, "A barbershop seventh on G that pulls toward C."),
    ("C", "dominant-seventh", "V7", dict(T=("3", "E4"), L=("b7", "Bb3"), R=("5", "G3"), B=("1", "C3")), .99, "The dominant seventh of F major."),
    ("Gb", "dominant-seventh", "subV7", dict(T=("b7", "Fb4"), L=("3", "Bb3"), R=("5", "Db3"), B=("1", "Gb2")), .80, "Gb7 stands in for C7 and slides down a half step to F. The tenor's printed E acts as Fb."),
    ("F", "major", "I", dict(T=("1", "F4"), L=("3", "A3"), R=("5", "C3"), B=("1", "F2")), .99, "The home chord of F major."),
]

# Steps around the circle to the next chord, and what that movement is.
MOTION = [(3, "third"), (-1, "falling-fifth"), (-1, "falling-fifth"), (6, "tritone"), (5, "half-step"), None]
# Made-up levels that show the form of the data. The real rules belong to the analyzer.
LEVELS = {"1": 0, "5": -1, "b7": -3, "3": -4}
# Cents from the piano's pitch to a pure interval above the root.
# Just tuning for each chord: a third is 14 cents below the piano, a flat seventh 31, and a fifth 2 above. The melody lowers only its thirds.
# The tenor's repeated C would fall by 33 cents, so both notes give way until it is 20. The baritone's F is the key note, so it falls by no more than 14.
CENTS = dict(T=(-4, -24, 2, -14, -31, 0), L=(-14, 0, -14, 0, -14, -14), R=(0, -10, -14, 2, 2, 2), B=(0,) * 6)
# The sounds of each word in Synthesizer V's spelling, and how many seconds before the end the ones after the vowel start.
SOUNDS = {"Ring": ("r ih ng", .18), "that": ("dh ae t", .14), "chord": ("k ao r d", .2, .12), "once": ("w ah n s", .26, .18),
          "more": ("m ao r", .18), "now": ("n aa uh", .21)}
LEAD_IN = .06  # seconds for the first consonant, so that the vowel lands on the beat
TEMPO = [("m1", 80), ("m4", 72)]
FIFTHS = dict(F=-1, C=0, G=1, D=2, Gb=-6)

def pitch_xml(p):
    alter = {"#": 1, "b": -1}.get(p[1:-1], 0)
    return f"<pitch><step>{p[0]}</step>{f'<alter>{alter}</alter>' if alter else ''}<octave>{p[-1]}</octave></pitch>", alter

def note_id(i, v): return f"n{i + 1}{v}"

def score(missed=None, added=None, tied=(), second=None, last=""):
    """The tag. `missed` leaves out one note, as a reader might. `added` puts it back under a new id. `tied` joins two notes.
    `second` gives notes a syllable of a second verse. `last` goes into the last measure of the upper staff."""
    parts = []
    for part, name, clef in (("P1", "Tenor / Lead", "<sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change>"),
                             ("P2", "Baritone / Bass", "<sign>F</sign><line>4</line>")):
        body = ""
        for m in range(1, 5):
            body += f'<measure number="{m}" id="m{m}">'
            if m == 1:
                body += f"<attributes><divisions>1</divisions><key><fifths>-1</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef>{clef}</clef></attributes>"
            if m == 4 and part == "P1": body += last
            for k, (v, (_, p, voice, stem)) in enumerate((x for x in VOICES.items() if x[1][1] == part)):
                if k: body += "<backup><duration>4</duration></backup>"
                for i, (_, cm, _, dur, lyric, notes) in enumerate(CHORDS):
                    if cm != m: continue
                    nid = note_id(i, v)
                    if nid == missed and not added: body += f"<forward><duration>{dur}</duration></forward>"; continue
                    if nid == missed: nid = added
                    px, alter = pitch_xml(notes[v])
                    acc = {1: "<accidental>sharp</accidental>", -1: "<accidental>flat</accidental>"}.get(alter, "") if notes[v][0] != "B" else ""
                    if notes[v] == "B3": acc = "<accidental>natural</accidental>"
                    tie = f'<tie type="{("start", "stop")[tied.index(nid)]}"/>' if nid in tied else ""
                    typ = {2: "half", 4: "whole"}[dur]
                    ly = f'<lyric number="1"><syllabic>single</syllabic><text>{lyric}</text></lyric>' if v == "L" else ""
                    if nid in (second or {}): ly += f'<lyric number="2"><syllabic>single</syllabic><text>{second[nid]}</text></lyric>'
                    body += f'<note id="{nid}">{px}<duration>{dur}</duration>{tie}<voice>{voice}</voice><type>{typ}</type>{acc}<stem>{stem}</stem>{tie.replace("tie ", "tied ").join(("<notations>", "</notations>")) if tie else ""}{ly}</note>'
            body += "</measure>"
        parts.append((part, name, body))
    plist = "".join(f'<score-part id="{p}"><part-name>{n}</part-name></score-part>' for p, n, _ in parts)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>Contract Test Tag</work-title></work>'
            '<identification><creator type="arranger">Sample data</creator><rights>Free to use</rights></identification>'
            f'<part-list>{plist}</part-list>' + "".join(f'<part id="{p}">{b}</part>' for p, _, b in parts) + "</score-partwise>\n")

def write(folder, xml, **files):
    """Write a score and the JSON files that describe it."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "score.musicxml").write_text(xml)
    sha = hashlib.sha256(xml.encode()).hexdigest()
    details = any(e.get("field") in ("title", "arranger", "key-signature") for e in files.get("corrections", {}).get("edits", []))
    for name, data in files.items():
        (folder / f"{name}.json").write_text(json.dumps({**dict(contractVersion=LINES if name == "reading" else DETAILS if name == "corrections" and details else MELODY, scoreSha256=sha), **data}, indent=2) + "\n")

def reading():
    notes = {}
    for i, c in enumerate(CHORDS):
        for v in VOICES:
            box = [round(.10 + .13 * i, 3), {"T": .20, "L": .23, "R": .30, "B": .33}[v], .012, .008]
            notes[note_id(i, v)] = dict(page=1, box=box, confidence=dict(pitch=.98, rhythm=.99, voice=.99))
    # One deliberately doubtful note, as a smudged scan would produce.
    notes["n3R"].update(confidence=dict(pitch=.55, rhythm=.97, voice=.99), alternatives=[dict(pitch="E3", confidence=.38)])
    return dict(reader=dict(name="hand-made sample", version="0"),
        source=dict(fileName="contract-test-tag.pdf", kind="scanned-pdf", pageCount=1),
        voices=[dict(id=v, name=n, part=p, voice=vo) for v, (n, p, vo, _) in VOICES.items()],
        text=[dict(role="title", text="Contract Test Tag", page=1, box=[.3, .05, .4, .03], confidence=.99),
              dict(role="arranger", text="Sample data", page=1, box=[.7, .09, .2, .02], confidence=.97),
              dict(role="copyright", text="Free to use", page=1, box=[.3, .95, .4, .02], confidence=.96)],
        melodyLines=[{"from": "n4L", "to": "n5B", "printed": [{"page": 1, "from": [.88, .28], "to": [.93, .33]}, {"page": 1, "from": [.08, .57], "to": [.12, .62]}]}], notes=notes, issues=[dict(kind="low-confidence", noteIds=["n3R"], message="The baritone note could be F or E.")])

def analysis():
    chords = []
    for i, ((name, m, off, dur, _, printed), (root, q, fn, mem, conf, why)) in enumerate(zip(CHORDS, THEORY)):
        chords.append(dict(id=f"c{i+1}", measureId=f"m{m}", offset=str(off), duration=str(dur), name=name, root=root, quality=q, bass=mem["B"][1][:-1],
            function=fn, confidence=conf, members=[dict(noteId=note_id(i, v), voice=v, degree=d, printed=printed[v], spelled=s, level=LEVELS[d]) for v, (d, s) in mem.items()],
            missing=[], alternatives=[dict(name="C7b5(b9), no root", confidence=.15, reason="Same sound heard as an altered C7.")] if name == "Gb7" else [], explanation=why,
            balance="The root and the fifth carry the chord. The third" + (" and the seventh stay" if "7" in name else " stays") + " under them.",
            keyIndex=0, fifthsFromC=FIFTHS[root]))
        if MOTION[i]: chords[-1]["motion"] = dict(toChordId=f"c{i+2}", steps=MOTION[i][0], kind=MOTION[i][1])
        if name == "Gb7": chords[-1]["standsFor"] = dict(name="C7", root="C", fifthsFromC=0, relation="tritone-substitute")
    progressions = [dict(id="p1", kind="circle-of-fifths", name="Barbershop sevenths back to F", chordIds=["c2", "c3", "c4", "c5", "c6"], confidence=.9,
        explanation="D7, G7 and C7 each fall a fifth. Gb7 then stands in for C7 and slides down to F.")]
    return dict(analyzer=dict(name="hand-made sample", version="0"),
        keys=[dict(measureId="m1", offset="0", tonic="F", mode="major", confidence=.97, matchesPrinted=True, fifthsFromC=-1)], chords=chords, progressions=progressions, suspectNotes=[],
        melody=[dict(measureId="m1", offset="0", voice="L", source="usual"), dict(measureId="m3", offset="0", voice="B", source="printed")])

def project():
    """The reader missed the baritone in measure 3 and a tie in the tenor. A person added the note, named that chord and
    settled the key, and balanced a chord by hand. An AI then proposed the tie, which the person accepted, and a new rhythm, which the person rejected.
    The person also added a word for a second verse, a "Fine" and, through Claude, a "rit." in the last measure, and gave
    the melody back to the lead there, and corrected the title, which the scores keep as it was read."""
    person, ai = dict(by=dict(kind="person")), dict(by=dict(kind="ai", name="sample-model"), status="proposed")
    edits = [
        dict(id="e1", op="insert", noteId="x1", at=dict(measureId="m3", offset="0"), duration="4", voice="R", after="Db3", **person),
        dict(id="e2", op="set", field="chord-name", at=dict(measureId="m3", offset="0"), duration="4", before="C7b5(b9), no root", after="Gb7", **person),
        dict(id="e3", op="confirm", field="key", at=dict(measureId="m1", offset="0"), before="F major", after="F major", **person),
        dict(id="e4", op="set", noteId="n4T", field="tie", before="", after="start", confidence=.7, reason="A faint curve joins the two notes.", **ai),
        dict(id="e5", group="g1", op="set", noteId="n6L", field="duration", before="4", after="2", confidence=.4, reason="The notehead looks like a half note.", **ai),
        dict(id="e6", group="g1", op="insert", noteId="x2", at=dict(measureId="m4", offset="2"), duration="2", voice="L", after="A3", confidence=.4,
             reason="A second notehead may follow it.", **ai),
        dict(id="e7", op="set", noteId="n4T", field="tie", before="", after="start", answers="e4", **person),
        dict(id="e8", op="reject", answers="g1", **person),
        dict(id="e9", op="set", noteId="n6L", field="lyric", verse=2, before="", after="then", **person),
        dict(id="e10", op="set", field="signs", at=dict(measureId="m4", offset="0"), before="", after="fine", **person),
        dict(id="e11", op="set", field="mark", at=dict(measureId="m4", offset="0"), before="", after="rit.",
             group="g2", reason="Slow down at the end.", by=dict(kind="person", through="Claude")),
        dict(id="e12", op="set", field="melody", at=dict(measureId="m4", offset="0"), duration="4", before="B", after="L", **person),
        dict(id="e13", op="set", field="title", before="Contract Test Tag", after="Contract Sample Tag", **person)]
    read = reading()
    del read["notes"]["n5R"]
    read["issues"].append(dict(kind="missing-voice", noteIds=[], measureId="m3", message="No baritone note or rest was found in this measure."))
    result = analysis()
    result["chords"][4].update(fromCorrection="e2", confidence=1)
    next(m for m in result["chords"][4]["members"] if m["voice"] == "R")["noteId"] = "x1"
    result["chords"][2]["balanceFrom"] = "chord"
    del result["chords"][2]["balance"]
    for m in result["chords"][2]["members"]: m["level"] = HAND[m["voice"]]
    result["contractVersion"] = BALANCE
    result["keys"][0].update(fromCorrection="e3", confidence=1)
    result["melody"].append(dict(measureId="m4", offset="0", voice="L", source="person", fromCorrection="e12"))
    write(PROJECT, score(missed="n5R"), reading=read, corrections=dict(edits=edits))
    write(PROJECT / "corrected", score(missed="n5R", added="x1", tied=("n4T", "n5T"), second={"n6L": "then"}, last=FINE + RIT), analysis=result)

def vocal_settings():
    """One rule for each word, which all four singers share, and one change that a person made to a single note."""
    rules = [dict(where=dict(word=w), phonemes=[dict(symbol=x, **([dict(beforeBeat=LEAD_IN), dict(beforeBeat=0)] + [dict(beforeEnd=e) for e in ends])[i])
                                                for i, x in enumerate(sounds.split())]) for w, (sounds, *ends) in SOUNDS.items()]
    return dict(contractVersion=VERSION, singers=dict(T="Kevin 2", L="Kevin 2", R="Liam", B="Liam"),
        tempo=[dict(at=dict(measureId=m, offset="0"), bpm=bpm) for m, bpm in TEMPO], fermata=2, breath=.3, followLevels=1,
        adjustments=rules + [dict(where=dict(noteId="n2R", **{"pass": 1}), cents=-10)],
        mix=dict(parts=dict(T=dict(db=0, pan=-1), L=dict(db=0, pan=0), R=dict(db=0, pan=.333), B=dict(db=1, pan=1)), predominantCut=-6,
                 compressor=dict(threshold=-20, ratio=3, attack=10, release=200), peak=-1))

def song():
    """The corrected tag as it is sung. The tenor's tied note holds "once" while the others sing "more"."""
    parts = []
    for v in VOICES:
        notes, total = [], 0
        for i, ((_, m, off, dur, word, printed), (*_, members, _, _)) in enumerate(zip(CHORDS, THEORY)):
            degree, beat = members[v][0], 4 * (m - 1) + off
            level = HAND[v] if i == 2 else LEVELS[degree]
            total += level * dur
            if (i, v) == (4, "T"):  # tied to the note before, so it only makes that one longer
                notes[-1].update(noteIds=["n4T", "n5T"], beats=6, bends=[dict(at=str(beat), cents=CENTS[v][i])], sum=notes[-1]["sum"] + LEVELS[degree] * dur)
                continue
            nid = "x1" if (i, v) == (4, "R") else note_id(i, v)
            notes.append(dict(id=f"{nid}.1", noteIds=[nid], at=str(beat), beats=dur, pitch=printed[v], cents=CENTS[v][i],
                              word=word, syllable=1, **({} if v == "L" else dict(wordFrom="L")), sum=level * dur, **(dict(balance=level) if i == 2 else {})))
        for n in notes:
            sounds, *ends = SOUNDS[n["word"]]
            length = n["beats"] * 60 / (72 if n is notes[-1] else 80)
            starts = [-LEAD_IN, 0] + [round(length - e, 4) for e in ends]
            n.update(phonemes=[dict(symbol=x, start=t) for x, t in zip(sounds.split(), starts)],
                     loudness=round(n.pop("sum") / n["beats"] - total / 16, 1), duration=str(n.pop("beats")))
        notes[-1]["phraseEnd"] = "end"
        parts.append(dict(voice=v, level=total / 16, notes=notes))
    loudest = max(p["level"] for p in parts)
    for p in parts: p["level"] = round(p["level"] - loudest, 1)
    return dict(order=[dict(measureId=f"m{m}", at=str(4 * m - 4)) for m in range(1, 5)], tempo=[dict(at=str(4 * int(m[1]) - 4), bpm=bpm) for m, bpm in TEMPO], parts=parts)

RATE = 4000  # samples a second, which is enough for these plain tones and keeps the files small

def tone(notes, song_start):
    """A plain tone for each note, as long as the note sounds, instead of a singer. Bytes, one for each sample."""
    seconds = lambda beat: song_start + min(beat, 12) * 60 / 80 + max(beat - 12, 0) * 60 / 72
    begins = [seconds(int(n["at"])) + n["phonemes"][0]["start"] for n in notes]
    ends = begins[1:] + [seconds(16)]
    out = bytearray(b"\x80" * int((seconds(16) + .3) * RATE))
    for n, begin, end in zip(notes, begins, ends):
        steps = dict(C=-9, D=-7, E=-5, F=-4, G=-2, A=0, B=2)[n["pitch"][0]] + n["pitch"].count("#") - n["pitch"][1:].count("b") + 12 * (int(n["pitch"][-1]) - 4)
        turn = 2 * math.pi * 440 * 2 ** (steps / 12 + n["cents"] / 1200)
        for i in range(math.ceil(begin * RATE), int(end * RATE)):
            t = i / RATE
            shape = min(1, (t - begin) / .02, (end - t) / .02) * 10 ** (n["loudness"] / 20)
            out[i] = 128 + round(40 * shape * sum(math.sin(turn * k * t) / k for k in (1, 2, 3)))
    return bytes(out)

def tracks(sung):
    """The four voices of the sample song. The bass file starts a little earlier than the others, so a player has to use `songStart`."""
    folder, parts = PROJECT / "vocals/tracks", {}
    folder.mkdir(exist_ok=True)
    (folder / "song.json").write_text(json.dumps(sung, indent=2) + "\n")
    mix = vocal_settings()["mix"]["parts"]
    for part in sung["parts"]:
        v, start = part["voice"], .75 if part["voice"] == "B" else .5
        with wave.open(str(folder / f"{v}.wav"), "wb") as f:
            f.setparams((1, 1, RATE, 0, "NONE", ""))
            f.writeframes(tone(part["notes"], start))
        parts[v] = dict(file=f"{v}.wav", songStart=start, **{**mix[v], "db": round(mix[v]["db"] + part["level"], 1)})
    data = dict(contractVersion=VERSION, songSha256=hashlib.sha256((folder / "song.json").read_bytes()).hexdigest(), parts=parts)
    (folder / "tracks.json").write_text(json.dumps(data, indent=2) + "\n")

def notes():
    """What the singers wrote for themselves: one about a measure, one about the whole song."""
    return dict(contractVersion=NOTES, notes=[
        dict(id="n1", voice="R", measureId="m2", text="Listen for the bass here."),
        dict(id="n2", voice="L", text="Tell the story, and let the others follow.")])

def balance():
    """A chord that a person balanced by hand."""
    return dict(contractVersion=BALANCE, chords=[dict(measureId="m2", offset="0", levels=HAND)])

def plan(measures):
    """What the singers planned together: a rising line, one section, one note about the story and one about the singing."""
    length = sum(m["length"] for m in measures)
    points = round(length * 4) + 1
    return dict(contractVersion=PLAN, measures=measures, leads="story", story="Two friends meet again.", sections=[dict(at=0, letter="A", name="Tag", happens="They see each other.")],
        line=[round(0.2 + 0.6 * i / (points - 1), 3) for i in range(points)], peak=length - 1, hooks=[0], notes=[
            dict(id="n1", at=0, kind="story", text="A long street, early in the morning."), dict(id="n2", at=length - 1, kind="singing", text="Slow down")])

def main():
    write(OUT, score(), reading=reading(), analysis=analysis(), corrections=dict(edits=[
        dict(id="e1", op="confirm", noteId="n3R", field="pitch", before="F3", after="F3", by=dict(kind="ai", name="sample-model"),
             status="applied", confidence=.93, reason="The notehead sits on the fourth line of the bass staff."),
        dict(id="e2", op="confirm", noteId="n5T", field="pitch", before="E4", after="E4", by=dict(kind="person"))]))
    project()
    settings = PROJECT / "vocals/settings.json"
    settings.parent.mkdir(exist_ok=True)
    settings.write_text(json.dumps(vocal_settings(), indent=2) + "\n")
    own = PROJECT / "viewer/notes.json"
    own.parent.mkdir(exist_ok=True)
    own.write_text(json.dumps(notes(), indent=2) + "\n")
    (PROJECT / "viewer/balance.json").write_text(json.dumps(balance(), indent=2) + "\n")
    (PROJECT / "viewer/plan.json").write_text(json.dumps(plan([dict(id="m1", length=4), dict(id="m2", length=4)]), indent=1) + "\n")
    made_from = dict(scoreSha256="corrected/score.musicxml", analysisSha256="corrected/analysis.json", settingsSha256="vocals/settings.json")
    hashes = {key: hashlib.sha256((PROJECT / name).read_bytes()).hexdigest() for key, name in made_from.items()}
    sung = dict(contractVersion=LOUD, **hashes, **song())
    SONG.write_text(json.dumps(sung, indent=2) + "\n")
    tracks(sung)

if __name__ == "__main__": main()
