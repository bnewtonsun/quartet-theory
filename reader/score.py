"""The music as the reader holds it, and the two files it is delivered in (contract version 0.4)."""
import hashlib, html, json, pathlib, re
from dataclasses import dataclass, field
from fractions import Fraction as F

VOICES = dict(T=("Tenor", "P1", "1"), L=("Lead", "P1", "2"), R=("Baritone", "P2", "1"), B=("Bass", "P2", "2"))
SEMITONE = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
TYPES = {F(8): "breve", F(4): "whole", F(2): "half", F(1): "quarter", F(1, 2): "eighth", F(1, 4): "16th", F(1, 8): "32nd"}
CONTRACT = "0.4"
DOUBT = .85  # below this, a note is listed as doubtful


@dataclass
class Note:
    voice: str
    start: F
    dur: F
    pitch: tuple | None  # (step, alter, sounding octave), or None for a rest
    tie: bool = False
    lyrics: list = field(default_factory=list)  # [(text, syllabic)], one per verse
    page: int = 1
    box: tuple | None = None  # x, y, width, height as fractions of the page
    pitch_conf: float = .99
    rhythm_conf: float = .99
    voice_conf: float = .99
    lyric_conf: float | None = None
    id: str = ""
    x: float | None = None  # notehead center in pixels
    y: float | None = None
    located: bool = False  # the exact notehead was found
    other_pitches: list = field(default_factory=list)  # [(pitch, confidence)]
    other_durations: list = field(default_factory=list)  # [(length, confidence)]
    fermata: bool = False
    breath: str | None = None  # breath-mark or caesura, printed after the note
    signs: set = field(default_factory=set)  # accent, strong-accent, tenuto, staccato, staccatissimo
    grace: list = field(default_factory=list)  # pitches of the small notes before it
    slide: bool = False  # a line leads to the singer's next note
    slurs: list = field(default_factory=list, repr=False)  # ("start" or "stop", the note at the other end, whether it bends up)

    @property
    def end(self): return self.start + self.dur

    @property
    def midi(self): return 12 * (self.pitch[2] + 1) + SEMITONE[self.pitch[0]] + self.pitch[1]



def together(a, b):
    """Whether two notes of one singer are struck together, as where a part divides."""
    return bool(a.pitch and b.pitch) and (a.voice, a.start, a.dur) == (b.voice, b.start, b.dur)


def name(pitch): return pitch[0] + {-2: "bb", -1: "b", 0: "", 1: "#", 2: "##"}[pitch[1]] + str(pitch[2])


@dataclass
class Bar:
    fifths: int
    time: tuple
    notes: list
    page: int = 1
    implicit: bool = False
    id: str = ""
    left: list = field(default_factory=list)  # signs at each barline: ("style", s), ("ending", type, numbers), ("repeat", direction[, times])
    right: list = field(default_factory=list)
    marks: list = field(default_factory=list)  # (place, "P1" or "P2", text): printed words such as "rit.", and loudness signs such as "mf"
    seen: list = field(default_factory=list)  # signs for the order of singing, as signs.py finds them on the page
    order: dict = field(default_factory=dict)  # what they mean: {"segno", "coda", "to-coda", "fine", "da-capo" or "dal-segno": the printed words}

    @property
    def length(self): return F(self.time[0] * 4, self.time[1])

    def line(self, voice):
        """One singer's notes and rests in order. Where the part divides, notes stand together, the highest first."""
        return sorted((n for n in self.notes if n.voice == voice), key=lambda n: (n.start, -n.midi if n.pitch else 0))

    def filled(self, voice):
        """How much of the bar one singer's notes and rests cover, or None if they overlap. Notes struck together count once."""
        t, sung, before = F(0), F(0), None
        for n in self.line(voice):
            if before and together(before, n): continue
            if n.start < t: return None
            t, before = n.end, n
            sung += n.dur
        return sung


@dataclass
class Text:
    role: str
    text: str
    confidence: float = .95
    page: int = 1
    box: tuple | None = None


@dataclass
class Score:
    bars: list
    texts: list = field(default_factory=list)
    issues: list = field(default_factory=list)  # (kind, [Note], message, Bar or None)
    melody: list = field(default_factory=list)  # (Note, Note, [(page, x0, y0, x1, y1)]): a dashed line shows that the melody goes from the one to the other


def finish(score):
    """Number everything, then report what does not add up. Nothing is padded or corrected here."""
    count = dict.fromkeys(VOICES, 0)
    first = score.bars[0] if score.bars else None
    number = 1
    for bar in score.bars:
        ends = {max((n.end for n in bar.line(v)), default=F(0)) for v in VOICES}
        if bar is first and len(ends) == 1 and F(0) < min(ends) < bar.length and all(bar.filled(v) for v in VOICES):
            bar.implicit = True  # a pickup
        if bar.implicit and bar is first: bar.id = "m0"
        else:
            bar.id = f"m{number}"
            number += 1
        for v in VOICES:
            for n in bar.line(v):
                count[v] += 1
                n.id = f"n{count[v]}{v}"
        if bar.implicit: continue
        for v, (name, _, _) in VOICES.items():
            got = bar.filled(v)
            line = bar.line(v)
            if got == bar.length: continue
            sung = [n for n in line if n.pitch]
            for n in line: n.rhythm_conf = min(n.rhythm_conf, .5)
            if not line: score.issues.append(("missing-voice", [], f"No {name.lower()} note or rest was found in this measure.", bar))
            else:
                what = "overlapping notes" if got is None else f"{got} beats instead of {bar.length}"
                score.issues.append(("measure-length", sung, f"The {name.lower()} line has {what}, counted in quarter notes.", bar))
    score.issues = [(k, ns, say() if callable(say) else say, bar) for k, ns, say, bar in score.issues]  # some name measures, which had no numbers yet
    for bar in score.bars:
        told = {id(n) for _, ns, _, _ in score.issues for n in ns}
        for n in bar.notes:
            low = [what for what, c in (("pitch", n.pitch_conf), ("length", n.rhythm_conf), ("singer", n.voice_conf)) if c < DOUBT]
            if n.pitch and low and id(n) not in told:
                score.issues.append(("low-confidence", [n], f"The reader is unsure of the {' and '.join(low)} of this {VOICES[n.voice][0].lower()} note.", bar))
    return score


def written(d):
    """(note type, dots, triplet) for a length, or None if it is not a single written note."""
    for trip in (False, True):
        x = d * F(3, 2) if trip else d
        for base, name in TYPES.items():
            for dots, mult in ((0, F(1)), (1, F(3, 2)), (2, F(7, 4))):
                if x == base * mult: return name, dots, trip


def signs_needed(bar, voices, tied):
    """{id(note): alter} for the notes on one staff that need a printed accidental by the usual rules.

    A sign holds to the end of the measure for its line or space, for both singers. A note tied over from the measure
    before needs none. These come from the pitches, not the page, so courtesy accidentals are not among them."""
    sharp, count = bar.fifths > 0, abs(bar.fifths)
    key = dict.fromkeys(("FCGDAEB" if sharp else "BEADGCF")[:count], 1 if sharp else -1)
    active, need, held = {}, {}, {v: set(tied[v]) for v in voices}
    for n in sorted((n for v in voices for n in bar.line(v)), key=lambda n: n.start):
        over = n.pitch in held[n.voice]
        if not n.tie: held[n.voice].discard(n.pitch)
        if not n.pitch or over: continue
        step, alter, octave = n.pitch
        if alter != active.get((step, octave), key.get(step, 0)): need[id(n)] = alter
        active[step, octave] = alter
    return need


def barline(side, signs):
    """One MusicXML barline, or nothing."""
    parts = {s[0]: s[1:] for s in signs}
    if not parts: return ""
    style = parts.get("style") or (("heavy-light",) if side == "left" else ("light-heavy",) if "repeat" in parts else None)
    return (f'<barline location="{side}">' + (f"<bar-style>{style[0]}</bar-style>" if style and "repeat" in parts or "style" in parts else "")
            + ('<ending number="{1}" type="{0}"/>'.format(*parts["ending"]) if "ending" in parts else "")
            + ('<repeat direction="{}"{}/>'.format(parts["repeat"][0], f' times="{parts["repeat"][1]}"' if parts["repeat"][1:] else "") if "repeat" in parts else "") + "</barline>")


LOUDNESS = re.compile(r"p{1,3}|f{1,3}|mp|mf|fp|sfz?|sffz|fz|rfz?|sfp")
SOUND = {"segno": 'segno="segno"', "coda": 'coda="coda"', "to-coda": 'tocoda="coda"', "fine": 'fine="yes"', "da-capo": 'dacapo="yes"', "dal-segno": 'dalsegno="segno"'}


WEDGES = {"crescendo": "crescendo hairpin", "diminuendo": "diminuendo hairpin", "stop": "hairpin ends"}  # as in contract/performance.py


def mark(place, text, div):
    """Printed words above the staff, a loudness sign, or one end of a hairpin."""
    wedge = next((k for k, t in WEDGES.items() if t == text), None)
    kind = f'<wedge type="{wedge}"/>' if wedge else f"<dynamics><{text}/></dynamics>" if LOUDNESS.fullmatch(text) else f"<words>{html.escape(text)}</words>"
    return f'<direction placement="above"><direction-type>{kind}</direction-type>' + (f"<offset>{int(place * div)}</offset>" if place else "") + "</direction>"


def jump(sign, text):
    """One sign for the order of singing."""
    kind = f"<{sign}/>" if sign in ("segno", "coda") and not text else f"<words>{html.escape(text or sign.replace('-', ' '))}</words>" if sign != "to-coda" or text else "<coda/>"
    return f'<direction placement="above"><direction-type>{kind}</direction-type><sound {SOUND[sign]}/></direction>'


def slur_ends(score, voices):
    """{id of a note: [(start or stop, number, placement)]}. Slurs that are open at the same time get different numbers."""
    order = {id(n): k for k, n in enumerate(n for bar in score.bars for v in voices for n in bar.line(v))}
    ends, taken = {}, {}
    for bar in score.bars:
        for v in voices:
            for n in bar.line(v):
                for kind, other, up in n.slurs:
                    if kind != "start" or order.get(id(other), -1) <= order[id(n)]: continue
                    number = next(k for k in range(1, 99) if taken.get(k, -1) < order[id(n)])
                    if number > 6: continue  # MusicXML has no more
                    taken[number] = order[id(other)]
                    ends.setdefault(id(n), []).append(("start", number, "above" if up else "below"))
                    ends.setdefault(id(other), []).insert(0, ("stop", number, None))
    return ends


def musicxml(score):
    esc = html.escape
    div = 24
    head = {t.role: t.text for t in reversed(score.texts)}
    out = ['<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">']
    if "title" in head: out.append(f"<work><work-title>{esc(head['title'])}</work-title></work>")
    out.append("<identification>" + "".join(f'<creator type="{r}">{esc(head[r])}</creator>' for r in ("composer", "lyricist", "arranger") if r in head)
               + (f"<rights>{esc(head['copyright'])}</rights>" if "copyright" in head else "") + "</identification>")
    parts = (("P1", "Tenor / Lead", "TL", "<sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change>"),
             ("P2", "Baritone / Bass", "RB", "<sign>F</sign><line>4</line>"))
    out.append("<part-list>" + "".join(f'<score-part id="{p}"><part-name>{n}</part-name></score-part>' for p, n, _, _ in parts) + "</part-list>")
    for pid, _, voices, clef in parts:
        out.append(f'<part id="{pid}">')
        slurs = slur_ends(score, voices)
        last, tied, sliding = None, {v: set() for v in voices}, dict.fromkeys(voices, False)  # tied: the pitches that go on
        for bar in score.bars:
            out.append(f'<measure number="{bar.id[1:]}" id="{bar.id}"' + (' implicit="yes">' if bar.implicit else ">"))
            if last != (bar.fifths, bar.time):
                out.append("<attributes>" + (f"<divisions>{div}</divisions>" if last is None else ""))
                if last is None or last[0] != bar.fifths: out.append(f"<key><fifths>{bar.fifths}</fifths></key>")
                if last is None or last[1] != bar.time: out.append(f"<time><beats>{bar.time[0]}</beats><beat-type>{bar.time[1]}</beat-type></time>")
                if last is None: out.append(f"<clef>{clef}</clef>")
                out.append("</attributes>")
                last = (bar.fifths, bar.time)
            out.append(barline("left", bar.left))
            if pid == "P1": out += [jump(s, bar.order[s]) for s in ("segno", "coda") if s in bar.order]
            out += [mark(place, text, div) for place, part, text in sorted(bar.marks, key=lambda m: m[0]) if part == pid]
            signs = signs_needed(bar, voices, tied)
            t = F(0)
            for k, v in enumerate(voices):
                if t: out.append(f"<backup><duration>{int(t * div)}</duration></backup>")
                t, before = F(0), None
                for n in bar.line(v):
                    joined, before = before is not None and together(before, n), n
                    if joined: pass
                    elif n.start > t: out.append(f"<forward><duration>{int((n.start - t) * div)}</duration></forward>")
                    elif n.start < t: out.append(f"<backup><duration>{int((t - n.start) * div)}</duration></backup>")
                    for s, a, o in n.grace:
                        out.append(f'<note><grace slash="yes"/><pitch><step>{s}</step>' + (f"<alter>{a}</alter>" if a else "") + f"<octave>{o}</octave></pitch><voice>{k + 1}</voice><type>eighth</type></note>")
                    x = [f'<note id="{n.id}">' + "<chord/>" * joined]
                    if n.pitch:
                        s, a, o = n.pitch
                        x.append(f"<pitch><step>{s}</step>" + (f"<alter>{a}</alter>" if a else "") + f"<octave>{o}</octave></pitch>")
                    else: x.append("<rest/>")
                    x.append(f"<duration>{int(n.dur * div)}</duration>")
                    stop = n.pitch is not None and n.pitch in tied[v]
                    if stop: x.append('<tie type="stop"/>')
                    if n.tie: x.append('<tie type="start"/>')
                    x.append(f"<voice>{k + 1}</voice>")
                    w = written(n.dur)
                    if w: x.append(f"<type>{w[0]}</type>" + "<dot/>" * w[1])
                    if id(n) in signs:
                        x.append("<accidental>" + {-2: "flat-flat", -1: "flat", 0: "natural", 1: "sharp", 2: "double-sharp"}[signs[id(n)]] + "</accidental>")
                    if w and w[2]: x.append("<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>")
                    if n.pitch: x.append(f"<stem>{'down' if k else 'up'}</stem>")
                    slid, sliding[v] = sliding[v], n.slide
                    played = "".join(f"<{s}/>" for s in sorted(n.signs)) + (f"<{n.breath}/>" if n.breath else "")
                    if stop or n.tie or n.fermata or played or slid or n.slide or id(n) in slurs:
                        x.append("<notations>" + ('<tied type="stop"/>' if stop else "") + ('<tied type="start"/>' if n.tie else "")
                                 + "".join(f'<slur type="{kind}" number="{number}"' + (f' placement="{side}"/>' if side else "/>") for kind, number, side in slurs.get(id(n), []))
                                 + (f"<articulations>{played}</articulations>" if played else "")
                                 + ('<slide type="stop" line-type="solid"/>' if slid else "") + ('<slide type="start" line-type="solid"/>' if n.slide else "") + ("<fermata/>" if n.fermata else "") + "</notations>")
                    for i, (text, syl) in enumerate(n.lyrics, 1):
                        if text: x.append(f'<lyric number="{i}"><syllabic>{syl}</syllabic><text>{esc(text)}</text></lyric>')
                    x.append("</note>")
                    out.append("".join(x))
                    tied[v].discard(n.pitch)
                    if n.tie: tied[v].add(n.pitch)
                    t = n.end
            if pid == "P1": out += [jump(s, bar.order[s]) for s in ("to-coda", "fine", "da-capo", "dal-segno") if s in bar.order]
            out.append(barline("right", bar.right))
            out.append("</measure>")
        out.append("</part>")
    out.append("</score-partwise>\n")
    return "".join(out)


def write(score, folder, file_name, kind, pages, reader, version):
    """Write score.musicxml and reading.json."""
    folder = pathlib.Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    xml = musicxml(score)
    (folder / "score.musicxml").write_text(xml, encoding="utf-8", newline="\n")  # Windows would change the line ends, and with them the hash below
    box = lambda b: [round(min(1, max(0, v)), 5) for v in b]
    notes = {}
    for bar in score.bars:
        for n in bar.notes:
            if not n.pitch: continue
            conf = dict(pitch=round(n.pitch_conf, 3), rhythm=round(n.rhythm_conf, 3), voice=round(n.voice_conf, 3))
            if n.lyric_conf is not None: conf["lyric"] = round(n.lyric_conf, 3)
            other = [dict(pitch=name(p), confidence=round(c, 3)) for p, c in n.other_pitches if 0 <= p[2] <= 9]
            other += [dict(duration=str(d), confidence=round(c, 3)) for d, c in n.other_durations]
            notes[n.id] = dict(confidence=conf, page=n.page, **({"box": box(n.box)} if n.box else {}), **({"alternatives": other} if other else {}))
    report = dict(
        contractVersion=CONTRACT, scoreSha256=hashlib.sha256(xml.encode()).hexdigest(), reader=dict(name=reader, version=version),
        source=dict(fileName=file_name, kind=kind, pageCount=pages),
        voices=[dict(id=v, name=n, part=p, voice=vo) for v, (n, p, vo) in VOICES.items()],
        text=[dict(role=t.role, text=t.text, confidence=round(t.confidence, 3), page=t.page, **({"box": box(t.box)} if t.box else {})) for t in score.texts],
        notes=notes,
        issues=[dict(kind=k, noteIds=[n.id for n in ns if n.pitch], message=msg, **({"measureId": bar.id} if bar else {})) for k, ns, msg, bar in score.issues])
    here = {id(n) for bar in score.bars for n in bar.notes}
    piece = lambda page, *ends: {"page": page, "from": box(ends[:2]), "to": box(ends[2:])}
    lines = [{"from": a.id, "to": b.id, "printed": [piece(*p) for p in pieces]} for a, b, pieces in score.melody if id(a) in here and id(b) in here]
    if lines: report |= dict(contractVersion="0.30", melodyLines=lines)
    (folder / "reading.json").write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
