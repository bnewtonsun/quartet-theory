"""Does what a person does in Synthesizer V, for tests on a computer without it: runs the installed script and exports the tracks.

Usage: python pretend_studio.py <user folder> [run|export|render] [singer ids]
"render" exports the project that the app wrote last, with the folder and the name that are set in it.
The voices are buzzing tones that follow the notes in the project, not the song file, so a fault in the script is heard."""
import json
import os
import sys
import wave
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from lupa import lua54

HERE = Path(__file__).resolve().parent
RATE, QUARTER = 44100, 705600000
IDS = {"T": "Tenor", "L": "Lead", "R": "Baritone", "B": "Bass"}


def run(home):
    """Run the script as Synthesizer V has it. Returns the stand-in program with its tracks."""
    os.environ.pop("USERPROFILE", None)
    os.environ["HOME"] = str(home)
    script = next((Path(home) / "Library/Application Support/Dreamtonics/Synthesizer V Studio 2/scripts").rglob("barbershop-sing.lua"))
    lua = lua54.LuaRuntime()
    lua.execute((HERE / "synthv/fake_host.lua").read_text())
    lua.execute(script.read_text(encoding="utf-8"))
    lua.execute("main()")
    return lua.globals().host


def render(home, voices):
    project = json.loads(max((Path(home) / "Barbershop/Songs").glob("*.svp"), key=os.path.getmtime).read_text(encoding="utf-8"))
    groups, setting = {g["uuid"]: g for g in project["library"]}, project["renderConfig"]
    assert not setting["exportMixDown"] and all(t["mainRef"]["database"]["name"] for t in project["tracks"])
    tracks = {t["name"]: [SimpleNamespace(on=n["onset"], dur=n["duration"], pitch=n["pitch"]) for r in t["groups"] for n in groups[r["groupID"]]["notes"]] for t in project["tracks"]}
    sing([(m["position"], m["bpm"]) for m in project["time"]["tempo"]], tracks, setting["destination"], voices, setting["filename"] + "_")


def export(host, folder, voices, prefix="Untitled_"):
    sing(sorted(dict(host.marks).items()), {t.s.name: [n.s for ref in list(t.s.refs.values())[1:] for n in ref.getTarget(ref).s.notes.values()] for t in host.tracks.values()}, folder, voices, prefix)


def sing(marks, tracks, folder, voices, prefix):

    def seconds(at):
        total = 0
        for (k, bpm), after in zip(marks, [k for k, _ in marks[1:]] + [at]):
            if k < at: total += (min(after, at) - k) / QUARTER * 60 / bpm
        return total

    for name, notes in tracks.items():
        if name not in [IDS[v] for v in voices]: continue
        pitch = np.zeros(int((seconds(max(n.on + n.dur for n in notes)) + 1) * RATE))
        for n in notes: pitch[int(seconds(n.on) * RATE):int(seconds(n.on + n.dur) * RATE) - 1500] = 440 * 2 ** ((n.pitch - 69) / 12)
        turn = 2 * np.pi * np.cumsum(pitch) / RATE
        sound = (pitch > 0) * sum(np.sin(k * turn) / k for k in range(1, 25)) * .2
        with wave.open(str(Path(folder) / f"{prefix}{name}.wav"), "wb") as f:
            f.setparams((1, 2, RATE, 0, "NONE", ""))
            f.writeframes((sound * 20000).astype("<i2").tobytes())


if __name__ == "__main__":
    user, what, singers = Path(sys.argv[1]), *(sys.argv[2:] + ["export", "TLRB"][len(sys.argv) - 2:])
    if what == "render": sys.exit(render(user, singers))
    studio = run(user)
    print(studio.message)
    if what == "export": export(studio, user / "Barbershop/Exports", singers)
