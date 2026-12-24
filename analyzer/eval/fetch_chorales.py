"""Prepares Bach chorales with expert chord analyses as an answer key. The data is downloaded, never committed.

Usage: pip install music21, git clone https://github.com/MarkGotham/When-in-Rome, then
       python fetch_chorales.py <When-in-Rome folder> <output folder>

Writes a MusicXML score in this project's four-voice layout and a list of expert chords for each chorale. The scores
come from music21's own collection, and the analyses (Andrew Jones, Dmitri Tymoczko and others) from When in Rome.
"""
import json, pathlib, sys, warnings
from fractions import Fraction as F
from math import lcm

from music21 import converter, corpus, roman, stream

warnings.filterwarnings("ignore")
VOICES = (("P1", "1", "T"), ("P1", "2", "L"), ("P2", "1", "R"), ("P2", "2", "B"))


def musicxml(score):
    parts = score.parts
    if len(parts) != 4: raise ValueError(f"{len(parts)} parts")
    bars = [list(p.getElementsByClass(stream.Measure)) for p in parts]
    if len({len(b) for b in bars}) != 1: raise ValueError("parts have different numbers of measures")
    div = lcm(*(F(n.quarterLength).limit_denominator(48).denominator for p in parts for n in p.recurse().notesAndRests))
    out = ['<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>TL</part-name></score-part><score-part id="P2"><part-name>RB</part-name></score-part></part-list>']
    for part in ("P1", "P2"):
        out.append(f'<part id="{part}">')
        for i in range(len(bars[0])):
            m = bars[0][i]
            length = m.quarterLength
            out.append(f'<measure number="{m.number}" id="m{i}" implicit="yes"><attributes>' + (f"<divisions>{div}</divisions>" if not i else ""))
            if m.keySignature: out.append(f"<key><fifths>{m.keySignature.sharps}</fifths></key>")
            if m.timeSignature: out.append(f"<time><beats>{m.timeSignature.numerator}</beats><beat-type>{m.timeSignature.denominator}</beat-type></time>")
            out.append("</attributes>")
            for v, (pid, voice, name) in enumerate(VOICES):
                if pid != part: continue
                if voice == "2": out.append(f"<backup><duration>{int(length * div)}</duration></backup>")
                at = 0
                for k, n in enumerate(bars[v][i].recurse().notesAndRests):
                    if n.quarterLength == 0: continue
                    if n.isChord: raise ValueError("a part has a chord")
                    d = int(F(n.quarterLength).limit_denominator(48) * div)
                    at += d
                    body = "<rest/>" if n.isRest else f"<pitch><step>{n.pitch.step}</step><alter>{int(n.pitch.alter)}</alter><octave>{n.pitch.octave}</octave></pitch>"
                    tie = '<tie type="stop"/>' if n.tie and n.tie.type in ("stop", "continue") else ""
                    ferm = "<notations><fermata/></notations>" if any("Fermata" in e.classes for e in n.expressions) else ""
                    out.append(f'<note id="m{i}{name}{k}">{body}<duration>{d}</duration>{tie}<voice>{voice}</voice>{ferm}</note>')
                if at != int(length * div): raise ValueError("a measure does not add up")
            out.append("</measure>")
        out.append("</part>")
    return "".join(out) + "</score-partwise>"


def expert(path):
    a = converter.parse(str(path), format="romantext")
    chords = []
    for r in a.recurse().getElementsByClass(roman.RomanNumeral):
        chords.append(dict(start=float(r.getOffsetInHierarchy(a)), end=float(r.getOffsetInHierarchy(a) + r.quarterLength), figure=r.figure, root=r.root().pitchClass,
                           pcs=sorted({p.pitchClass for p in r.pitches}), tonic=r.key.tonic.pitchClass, minor=r.key.mode == "minor", bass=r.bass().pitchClass))
    return chords


def main(rome, out):
    out.mkdir(parents=True, exist_ok=True)
    kept, skipped = 0, []
    for folder in sorted((rome / "Corpus/Early_Choral/Bach,_Johann_Sebastian/Chorales").iterdir()):
        try:
            source = json.loads((folder / "remote.json").read_text())["remote_score_music21"]
            score = corpus.parse(source)
            chords = expert(folder / "analysis.txt")
            if abs(chords[-1]["end"] - score.quarterLength) > 4: raise ValueError("score and analysis have different lengths")
            (out / f"{folder.name}.musicxml").write_text(musicxml(score))
            (out / f"{folder.name}.json").write_text(json.dumps(chords))
            kept += 1
        except Exception as e:
            skipped.append(f"{folder.name}: {type(e).__name__} {e}"[:120])
    print(f"kept {kept}, skipped {len(skipped)}")
    print("\n".join(skipped[:15]))


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
