"""Adds the four exported voices to a saved project, so that the app can play them.

Usage: python add_tracks.py song.barbershop FOLDER [output file] [--song song.json]
FOLDER holds one audio file for each singer, with Tenor, Lead, Baritone or Bass in its name, as Synthesizer V exports them.
The song file is Barbershop/song.json in your user folder, unless --song names another. The result is a new project next to
the old one, called "song - sung.barbershop"."""
import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "contract"))
import validate  # noqa: E402
from song import clock  # noqa: E402

import align  # noqa: E402
from learning_tracks import COMPRESSOR, FULL_MIX, NO_SINGER, RATE, ffmpeg, has_voice, load_stem, spread  # noqa: E402

NAMES = {"T": "Tenor", "L": "Lead", "R": "Baritone", "B": "Bass"}
COUNT_IN = 4  # quarter notes that the script leaves empty before the song
SOUNDS = (".wav", ".flac", ".mp3")
FOLDER = "vocals/tracks/"


class Refused(Exception):
    """The files can't be used, for a reason that a person can act on."""


def find_files(folder, voices):
    """The one audio file of each singer, by the name in it. A singer may be missing."""
    files, found = [f for f in sorted(Path(folder).iterdir()) if f.suffix.lower() in SOUNDS], {}
    for voice in voices:
        name = NAMES.get(voice, voice)
        mine = [f for f in files if re.search(rf"(?<![a-z]){re.escape(name)}(?![a-z])", f.stem, re.I)]
        if len(mine) > 1: raise Refused(f"More than one file is for {name}: {', '.join(f.name for f in mine)}. Keep only the one to use.")
        if mine: found[voice] = mine[0]
    if not found: raise Refused(f"No audio file in {folder} has the name of a singer, such as {NAMES.get(voices[0], voices[0])}.")
    return found


def prepare(files, song, settings, folder, shared):
    """Check each recording, write it as an MP3 in `folder`, and return what tracks.json says about it. `shared` names the singers whose voice sings another part too."""
    seconds, mix = clock(song["tempo"]), settings.get("mix", {})
    c = mix.get("compressor")
    compressor = f"acompressor=threshold={c['threshold']}dB:ratio={c['ratio']}:attack={c['attack']}:release={c['release']}" if c else COMPRESSOR
    notes, stems, parts, wrong = {p["voice"]: p["notes"] for p in song["parts"]}, {}, {}, []
    for voice, path in files.items():
        name = NAMES.get(voice, voice)
        raw = ffmpeg("-i", path, "-ac", 1, "-ar", align.RATE, "-f", "f32le", "-")
        try: stems[voice] = load_stem(path, compressor)
        except ValueError:
            wrong.append(f"{name} is silent.")
            continue
        if not has_voice(stems[voice]):
            wrong.append(f"{name} {NO_SINGER}")
            continue
        start, problem = align.find_start(np.frombuffer(raw, np.float32), notes[voice], seconds, COUNT_IN * 60 / song["tempo"][0]["bpm"])
        if problem: wrong.append(f"{name} {problem}.")
        place = mix.get("parts", {}).get(voice) or FULL_MIX.get(name, {"db": 0, "pan": 0})
        parts[voice] = dict(file=f"{voice}.mp3", songStart=round(start, 3), db=place["db"], pan=round(place["pan"], 3))
    if wrong: raise Refused("\n".join(wrong))
    stems = {voice: spread(sound, NAMES.get(voice, voice), None if voice in shared else 0) for voice, sound in stems.items()}
    quieter = min(1, .9 / max(float(np.abs(s).max()) for s in stems.values()))  # the same for all, so they stay equally loud
    for voice, sound in stems.items():
        ffmpeg("-f", "f32le", "-ar", RATE, "-ac", 1, "-i", "-", "-b:a", "128k", folder / f"{voice}.mp3", data=(sound * quieter).astype("<f4").tobytes())
    return parts


def add(project, recordings, song_file, out, shared=tuple(NAMES)):
    """Write a copy of the project with the sung tracks in it. The voices of the `shared` singers are kept from adding up to one stiff sound.

    Raises Refused and writes nothing when something doesn't fit."""
    if Path(out).resolve() == Path(project).resolve(): raise Refused("The result needs another name than the project it is made from.")
    if not Path(song_file).exists(): raise Refused(f"There is no song file at {song_file}.")
    sung = Path(song_file).read_bytes()
    song, remarks = json.loads(sung), []
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(project) as old:
        folder, new = Path(tmp) / "project", Path(tmp) / "new"
        old.extractall(folder)
        new.mkdir()
        score = (folder / "corrected/score.musicxml").read_bytes()
        if hashlib.sha256(score).hexdigest() != song["scoreSha256"]:
            known = set(validate.read_score(folder / "corrected/score.musicxml")[0])
            named = {k for p in song["parts"] for n in p["notes"] for k in n["noteIds"]}
            if len(named & known) < .8 * len(named): raise Refused("The song file belongs to another song than this project.")
            remarks.append("The score was corrected after these tracks were made, so some notes may differ.")
        path = folder / "vocals/settings.json"
        files = find_files(recordings, [p["voice"] for p in song["parts"]])
        parts = prepare(files, song, json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}, new, shared)
        (new / "song.json").write_bytes(sung)
        tracks = dict(contractVersion="0.8", songSha256=hashlib.sha256(sung).hexdigest(), parts=parts)
        (new / "tracks.json").write_text(json.dumps(tracks, indent=1) + "\n", encoding="utf-8")
        out = Path(out)
        draft = out.with_name(out.name + ".part")
        try:
            with zipfile.ZipFile(draft, "w", zipfile.ZIP_DEFLATED) as made:
                for entry in old.infolist():
                    if not entry.filename.startswith(FOLDER): made.writestr(entry, old.read(entry))
                for f in sorted(new.iterdir()): made.write(f, FOLDER + f.name, zipfile.ZIP_STORED if f.suffix == ".mp3" else None)
            problems = validate.check(draft)
            if problems: raise Refused("\n".join(["The new project does not follow the contract:"] + problems))
            os.replace(draft, out)
        finally: draft.unlink(missing_ok=True)
    missing = [NAMES.get(p["voice"], p["voice"]) for p in song["parts"] if p["voice"] not in files]
    if missing: remarks.append(f"No file was found for {', '.join(missing)}, so the app leaves that part silent.")
    return remarks


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("project", type=Path)
    parser.add_argument("recordings", type=Path)
    parser.add_argument("out", type=Path, nargs="?")
    parser.add_argument("--song", type=Path, default=Path.home() / "Barbershop/song.json")
    args = parser.parse_args()
    target = args.out or args.project.with_name(f"{args.project.stem} - sung.barbershop")
    try: remarks = add(args.project, args.recordings, args.song, target)
    except Refused as why: sys.exit(f"Nothing was written.\n{why}")
    print("\n".join(remarks + [f"Wrote {target}. Open this file in the app. The one you had open does not have the tracks."]))
