"""Checks finished analyses against the contract, and against the music21 library as a second analyzer.

Usage: pip install music21 -r contract/requirements.txt, then
       python analyzer/eval/cross_check.py <folder of .musicxml scores with ids>

music21 names a chord from its notes alone, so only moments where every note belongs to the chord and the root is sung
are compared. Chords whose notes allow several roots are counted apart, because there the two use different rules.
"""
import collections, json, pathlib, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

from music21 import chord, pitch

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "contract"))
import validate

VOICES = [dict(id=i, name=n, part=p, voice=v) for i, n, p, v in (("T", "Tenor", "P1", "1"), ("L", "Lead", "P1", "2"), ("R", "Baritone", "P2", "1"), ("B", "Bass", "P2", "2"))]
SEVERAL_ROOTS = {"diminished-seventh", "augmented", "major-sixth", "minor-seventh", "minor-sixth", "half-diminished-seventh", "seventh-flat-five", "suspended-fourth", "seventh-suspended-fourth"}


def analyze(path, out):
    folder = out / path.stem
    folder.mkdir()
    (folder / "score.musicxml").write_bytes(path.read_bytes())
    subprocess.run(["node", str(HERE.parent / "src/cli.ts"), str(folder)], check=True)
    a = json.loads((folder / "analysis.json").read_text())
    notes, _ = validate.read_score(folder / "score.musicxml")
    head = dict(contractVersion="0.3", scoreSha256=a["scoreSha256"])
    sure = dict(confidence=dict(pitch=1, rhythm=1, voice=1))
    issues = [dict(kind="measure-length", measureId=m, noteIds=[], message="Not checked here.") for m in {n["measure"] for n in notes.values()}]
    (folder / "reading.json").write_text(json.dumps(dict(head, reader=dict(name="none", version="0"), source=dict(fileName=path.name, kind="musicxml", pageCount=0),
                                                         voices=VOICES, text=[], notes={k: sure for k, n in notes.items() if n["pitch"]}, issues=issues)))
    (folder / "corrections.json").write_text(json.dumps(dict(head, edits=[])))
    return path.stem, a, validate.check(folder)


def main(scores):
    same, total, other = collections.Counter(), collections.Counter(), collections.Counter()
    failures = 0
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(4) as pool:
        for name, a, problems in pool.map(lambda p: analyze(p, pathlib.Path(tmp)), scores):
            if problems: failures += 1; print(name, problems[:3])
            for c in a["chords"]:
                degrees = [m["degree"] for m in c["members"]]
                if not c["root"] or "non-chord" in degrees or "1" not in degrees or len({m["printed"][:-1] for m in c["members"]}) < 3: continue
                kind = "several possible roots" if c["quality"] in SEVERAL_ROOTS else "one clear root"
                root = chord.Chord([m["spelled"].replace("b", "-") for m in c["members"]]).root().pitchClass
                total[kind] += 1
                if root == pitch.Pitch(c["root"].replace("b", "-")).pitchClass: same[kind] += 1
                else: other[c["quality"]] += 1
    print(f"{len(scores)} scores, {failures} break the contract")
    for kind in total: print(f"same root as music21, {kind}: {same[kind]} of {total[kind]}")
    print("differences by type:", dict(other.most_common()))


if __name__ == "__main__":
    main(sorted(pathlib.Path(sys.argv[1]).glob("*.musicxml")))
