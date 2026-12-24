"""Turns a made-up song into MusicXML (the answer key) and into PDF pages from two engravers."""
import html, os, pathlib, random, subprocess
from fractions import Fraction as F

from .songs import VOICES

TYPES = {F(4): ("whole", "1"), F(2): ("half", "2"), F(1): ("quarter", "4"), F(1, 2): ("eighth", "8"), F(1, 4): ("16th", "16")}
PARTS = (("P1", "Tenor / Lead", "TL", '<sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change>'),
         ("P2", "Baritone / Bass", "RB", '<sign>F</sign><line>4</line>'))
DIV = 12


def shape(e):
    """(written length without dot, dotted)"""
    d = e.dur * F(3, 2) if e.triplet else e.dur
    return (d, False) if d in TYPES else (d * F(2, 3), True)


def musicxml(song):
    esc = html.escape
    out = ['<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">',
           f'<work><work-title>{esc(song.title)}</work-title></work><identification>'
           f'<creator type="arranger">{esc(song.arranger)}</creator><creator type="lyricist">{esc(song.lyricist)}</creator>'
           f'<rights>{esc(song.copyright)}</rights></identification><part-list>']
    out += [f'<score-part id="{p}"><part-name>{n}</part-name></score-part>' for p, n, _, _ in PARTS]
    out.append("</part-list>")
    for pid, _, voices, clef in PARTS:
        out.append(f'<part id="{pid}">')
        last, tied, count = None, {v: False for v in voices}, {v: 0 for v in voices}
        number = 0 if song.measures[0].pickup else 1
        for m in song.measures:
            out.append(f'<measure number="{number}" id="m{number}"' + (' implicit="yes">' if m.pickup else ">"))
            number += 1
            if (m.fifths, m.time) != last:
                out.append("<attributes>" + (f"<divisions>{DIV}</divisions>" if not last else ""))
                if not last or last[0] != m.fifths: out.append(f"<key><fifths>{m.fifths}</fifths></key>")
                if not last or last[1] != m.time: out.append(f"<time><beats>{m.time[0]}</beats><beat-type>{m.time[1]}</beat-type></time>")
                if not last: out.append(f"<clef>{clef}</clef>")
                out.append("</attributes>")
                last = (m.fifths, m.time)
            for k, v in enumerate(voices):
                if k: out.append(f"<backup><duration>{int(m.length * DIV)}</duration></backup>")
                run = F(0)
                for e in m.voices[v]:
                    base, dot = shape(e)
                    count[v] += 1
                    x = [f'<note id="n{count[v]}{v}">']
                    if e.pitch:
                        s, a, o = e.pitch
                        x.append(f"<pitch><step>{s}</step>" + (f"<alter>{a}</alter>" if a else "") + f"<octave>{o}</octave></pitch>")
                    else: x.append("<rest/>")
                    x.append(f"<duration>{int(e.dur * DIV)}</duration>")
                    if tied[v]: x.append('<tie type="stop"/>')
                    if e.tie: x.append('<tie type="start"/>')
                    x.append(f"<voice>{k + 1}</voice><type>{TYPES[base][0]}</type>" + ("<dot/>" if dot else ""))
                    if e.triplet: x.append("<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>")
                    if e.pitch: x.append(f"<stem>{'down' if k else 'up'}</stem>")
                    note = ""
                    if tied[v]: note += '<tied type="stop"/>'
                    if e.tie: note += '<tied type="start"/>'
                    if e.triplet:
                        if run == 0: note += '<tuplet type="start" bracket="yes"/>'
                        run += e.dur
                        if run in (F(1), F(2)) and run == 3 * e.dur: note += '<tuplet type="stop"/>'; run = F(0)
                    if note: x.append(f"<notations>{note}</notations>")
                    if e.lyric: x.append(f'<lyric number="1"><syllabic>{e.lyric[1]}</syllabic><text>{esc(e.lyric[0])}</text></lyric>')
                    x.append("</note>")
                    out.append("".join(x))
                    tied[v] = e.tie
            out.append("</measure>")
        out.append("</part>")
    out.append("</score-partwise>\n")
    return "".join(out)


def lily_pitch(p, up):
    s, a, o = p
    o += up
    return s.lower() + {0: "", 1: "is", -1: "es", 2: "isis", -2: "eses"}[a] + ("'" * (o - 3) if o >= 3 else "," * (3 - o))


KEYS = {-7: "ces", -6: "ges", -5: "des", -4: "aes", -3: "ees", -2: "bes", -1: "f", 0: "c", 1: "g", 2: "d", 3: "a", 4: "e", 5: "b", 6: "fis", 7: "cis"}


def lily(song, style):
    def voice(v):
        out, last = [], None
        for m in song.measures:
            if not last or last[0] != m.fifths: out.append(f"\\key {KEYS[m.fifths]} \\major")
            if not last or last[1] != m.time: out.append(f"\\time {m.time[0]}/{m.time[1]}")
            last = (m.fifths, m.time)
            if m.pickup: out.append(f"\\partial {TYPES[m.length][1]}")
            run = F(0)
            for e in m.voices[v]:
                base, dot = shape(e)
                if e.triplet and run == 0: out.append("\\tuplet 3/2 {")
                out.append((lily_pitch(e.pitch, 0) if e.pitch else "r") + TYPES[base][1] + ("." if dot else "") + ("~" if e.tie else ""))
                if e.triplet:
                    run += e.dur
                    if run == 3 * e.dur: out.append("}"); run = F(0)
            out.append("|\n")
        return " ".join(out)
    words = []
    tied = False
    for m in song.measures:
        for e in m.voices["L"]:
            if e.pitch and not tied:
                words.append(f'"{e.lyric[0]}"' + (" --" if e.lyric[1] in ("begin", "middle") else "") if e.lyric else '""')
            tied = bool(e.pitch) and e.tie
    merge = "\\consists \"Merge_rests_engraver\"" if style["merge_rests"] else ""
    q = lambda s: s.replace('"', "'")
    return f'''\\version "2.24.0"
#(set-global-staff-size {style["size"]})
\\paper {{ #(set-paper-size "{style["paper"]}") }}
\\header {{ title = "{q(song.title)}" arranger = "{q(song.arranger)}" poet = "{q(song.lyricist)}" copyright = "{q(song.copyright)}" tagline = ##f }}
\\score {{ \\new ChoirStaff <<
 \\new Staff \\with {{ {merge} }} << \\clef "treble_8"
  \\new Voice = "T" {{ \\voiceOne \\tempo "{song.tempo}" {voice("T")} \\bar "|." }}
  \\new Voice = "L" {{ \\voiceTwo {voice("L")} }} >>
 \\new Lyrics \\lyricsto "L" {{ {" ".join(words)} }}
 \\new Staff \\with {{ {merge} }} << \\clef bass
  \\new Voice = "R" {{ \\voiceOne {voice("R")} }}
  \\new Voice = "B" {{ \\voiceTwo {voice("B")} }} >>
>> \\layout {{ }} }}
'''


def engrave(song, engraver, folder, seed=0):
    """Write truth.musicxml and page.pdf into `folder`."""
    folder = pathlib.Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "truth.musicxml").write_text(musicxml(song))
    rng = random.Random(seed)
    if engraver == "lilypond":
        style = dict(size=rng.choice([16, 18, 20]), paper=rng.choice(["letter", "a4"]), merge_rests=rng.random() < .5)
        (folder / "page.ly").write_text(lily(song, style))
        cmd = ["lilypond", "-s", "-o", "page", "page.ly"]
    else:
        cmd = ["musescore3", "-o", "page.pdf", "truth.musicxml"]
    r = subprocess.run(cmd, cwd=folder, capture_output=True, text=True, env={**os.environ, "QT_QPA_PLATFORM": "offscreen"})
    if not (folder / "page.pdf").exists():
        raise RuntimeError(f"{engraver} failed: {r.stderr[-800:]}")
