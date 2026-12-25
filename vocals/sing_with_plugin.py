"""Lets the Synthesizer V plugin sing a project, one track after the other: the app's way without the program's window.

Each track is sung in a process of its own (`sing_with_plugin.py <job.json>`), since a plugin that hangs or stops takes its
process with it. `sing_all` starts them, watches them, and ends them with the app.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
STALLED = 120  # seconds without any news from the plugin before it is ended
PATIENCE = 600  # seconds that one track may take
TAIL = 2  # seconds of sound after the last note


class Failed(Exception):
    """Why the plugin did not sing, as a sentence for the person."""


def find_plugin():
    """The instrument of Synthesizer V Studio 2, or None. One of its plugins works only inside a recording program, and version 1 has some too."""
    if os.environ.get("SINGING_PLUGIN"): return Path(os.environ["SINGING_PLUGIN"])
    if os.name != "nt": return None
    roots = [Path(os.environ[v]) / more for v, more in (("CommonProgramW6432", "VST3"), ("CommonProgramFiles", "VST3"), ("LOCALAPPDATA", "Programs/Common/VST3")) if os.environ.get(v)]
    found = [p for root in roots if root.is_dir() for p in sorted(root.rglob("*.vst3")) if re.search(r"synthesizer v studio 2(?!\d)", p.stem, re.I)
             and not re.search(r"\bara\b", p.stem, re.I) and not any(up.suffix.lower() == ".vst3" for up in p.parents)]
    return found[0] if found else None


def ready():
    """Whether this copy of the app can use the plugin on this computer."""
    from plugin_host import LIBRARY
    return Path(os.environ.get("SINGING_HOST") or HERE / "host" / LIBRARY).is_file() and find_plugin() is not None


# ---- In the process of one track

def outline(project):
    """What has to be the same in the project that the plugin took over."""
    groups = {g["uuid"]: g for g in project["library"]}
    return [(t["mainRef"]["database"]["name"], [sorted((n["onset"], n["duration"], n["pitch"], n["lyrics"]) for n in groups.get(r["groupID"], {}).get("notes", [])) for r in t["groups"]]) for t in project["tracks"]]


def clock(project):
    marks = [(m["position"], m["bpm"]) for m in project["time"]["tempo"]]
    return lambda at: sum((min(at, after) - mark) / 705600000 * 60 / bpm for (mark, bpm), after in zip(marks, [m for m, _ in marks[1:]] + [at]) if mark < at)


def sing(job, tell):
    import numpy as np
    from plugin_host import RATE, Plugin
    tell("opening the plugin")
    project = json.loads(Path(job["project"]).read_text(encoding="utf-8"))
    seconds, notes = clock(project), [n for g in project["library"] for n in g["notes"]]
    spans = [(seconds(n["onset"]), seconds(n["onset"] + n["duration"])) for n in notes]
    length = max(b for _, b in spans) + TAIL
    plugin = Plugin(job["plugin"])
    plugin.run(1)
    tell("giving the song to the plugin")
    plugin.put(project, lambda taken: outline(taken) == outline(project))

    long = [(a, b, n["lyrics"]) for (a, b), n in zip(spans, notes) if b - a > .15]

    def heard(sound):
        """The voice is worked out piece by piece, so a silent note may still come."""
        mono = np.abs(sound).max(axis=0)
        return [bool(mono[int((a + .3 * (b - a)) * RATE):int((a + .7 * (b - a)) * RATE) + 1].max(initial=0) > 1e-3) for a, b, _ in long]
    # How far the part is, for a bar that fills once: mostly the share of the notes that are there. Nobody knows how many passes it takes.
    passes, share = 0, .05

    def going(done): tell(f"singing, {share + .1 * (1 - share) * done:.0%}")

    def after(sound, there, change):
        nonlocal passes, share
        passes += 1
        share = max(share + .1 * (1 - share), .1 + .7 * sum(there) / max(len(there), 1))
        print(f"pass {passes}: {sum(there)} of {len(there)} notes, change {'-' if change is None else f'{change:.3f}'}, peak {np.abs(sound).max():.3f}", flush=True)
    sound, there = plugin.sing(project, length, heard, job.get("patience", PATIENCE), going, after, **({"unchanged": job["unchanged"]} if "unchanged" in job else {}))
    if silent := [x for x, ok in zip(long, there) if not ok]:
        places = ", ".join(f"{a // 60:.0f}:{a % 60:02.0f}" + ("" if word in "+-" else f" ({word})") for a, _, word in silent[:5])
        print(f"DOUBT {len(silent)} of {len(long)} notes could not be heard, at {places}{' and later' if len(silent) > 5 else ''}. Listen there, or sing the song again.", flush=True)
    mono = np.clip(np.round(sound.mean(axis=0) * 8388607), -8388608, 8388607).astype("<i4")
    draft = Path(job["sound"]).with_suffix(".part")
    with wave.open(str(draft), "wb") as f:
        f.setparams((1, 3, RATE, 0, "NONE", ""))
        f.writeframes(np.frombuffer(mono.tobytes(), np.uint8).reshape(-1, 4)[:, :3].tobytes())
    os.replace(draft, job["sound"])


def main():
    job = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    last = [0.0, ""]

    def tell(what):
        if what.split(",")[0] == last[1].split(",")[0] and time.monotonic() - last[0] < .5: return
        last[:] = [time.monotonic(), what]
        print(what, flush=True)
    code = 0
    try: sing(job, tell)
    except Exception as why:
        traceback.print_exc()
        print(f"FAILED {type(why).__name__}: {why}", flush=True)
        code = 1
    sys.stdout.flush()
    os._exit(code)  # a plugin can hang while it closes, and everything is saved by now


# ---- In the app

def end_with_the_app(worker):
    """Windows ends the worker when this program ends, however that happens."""
    import ctypes
    from ctypes import wintypes

    class Limits(ctypes.Structure):  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        _fields_ = [("times", ctypes.c_int64 * 2), ("flags", wintypes.DWORD), ("sizes", ctypes.c_size_t * 2), ("count", wintypes.DWORD),
                    ("affinity", ctypes.c_size_t), ("classes", wintypes.DWORD * 2), ("io", ctypes.c_uint64 * 6), ("memory", ctypes.c_size_t * 4)]
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = wintypes.HANDLE
    kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    job, limits = kernel.CreateJobObjectW(None, None), Limits(flags=0x2000)  # end all when the last handle to the job closes
    if not (job and kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)) and kernel.AssignProcessToJobObject(job, int(worker._handle))):
        raise ctypes.WinError(ctypes.get_last_error())
    return lambda: kernel.CloseHandle(job)


def sing_track(job, folder, stopped, tell):
    (folder / "job.json").write_text(json.dumps(job), encoding="utf-8")
    said = folder / "said.txt"
    quiet = dict(creationflags=subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name == "nt" else {}
    with open(said, "wb") as out:
        worker = subprocess.Popen([sys.executable, str(HERE / "sing_with_plugin.py"), str(folder / "job.json")], cwd=folder, stdin=subprocess.DEVNULL, stdout=out, stderr=out, env={**os.environ, "PYTHONUTF8": "1"}, **quiet)
    finish = lambda: None
    try:
        if os.name == "nt": finish = end_with_the_app(worker)
        size, news = 0, time.monotonic()
        while worker.poll() is None:
            if stopped(): raise Failed("You stopped it.")
            if said.stat().st_size != size:
                size, news = said.stat().st_size, time.monotonic()
                tell(said.read_text(encoding="utf-8", errors="replace"))
            if time.monotonic() - news > job.get("stalled", STALLED): raise Failed("The Synthesizer V plugin stopped answering, so the app ended it.")
            time.sleep(.2)
    finally:
        if worker.poll() is None:
            worker.kill()
            try: worker.wait(10)
            except subprocess.TimeoutExpired: pass
        finish()
    text = said.read_text(encoding="utf-8", errors="replace")
    if worker.returncode or not Path(job["sound"]).exists():
        print(text[-3000:], file=sys.stderr)
        why = re.findall(r"^FAILED \w+: (.+)$", text, re.M)
        raise Failed(f"The Synthesizer V plugin could not sing this: {why[-1]}." if why else "The Synthesizer V plugin closed by itself.")
    print("\n".join(re.findall(r"^pass .+$", text, re.M)[-8:]), file=sys.stderr)  # for the log
    return re.findall(r"^DOUBT (.+)$", text, re.M)


def sing_all(project, prefix, work, stopped=lambda: False, tell=lambda name, done, share: None, **more):
    """Sings every track of a project from write_project.py. Returns the WAV files, {track name: file}, and remarks about
    doubtful places. `tell` hears how far each track is, from 0 to 100. Raises Failed."""
    plugin, out, remarks = find_plugin(), {}, []
    if not plugin: raise Failed("The plugin of Synthesizer V Studio 2 was not found on this computer.")
    for i, track in enumerate(project["tracks"]):
        name, folder = track["name"], Path(work) / f"track-{i}"
        folder.mkdir(parents=True)
        wanted = {r["groupID"] for r in track["groups"]}
        library = [g for g in project["library"] if g["uuid"] in wanted]
        if not any(g["notes"] for g in library): raise Failed(f"{name} has no notes.")
        (folder / "project.json").write_text(json.dumps({**project, "tracks": [track], "library": library}), encoding="utf-8")
        out[name] = Path(work) / f"{prefix}_{name}.wav"
        tell(name, i, 0)

        def news(text):
            if shares := re.findall(r"^singing, (\d+)%$", text, re.M): tell(name, i, int(shares[-1]))
        try: remarks += [f"{name}: {x}" for x in sing_track(dict(plugin=str(plugin), project=str(folder / "project.json"), sound=str(out[name]), **more), folder, stopped, news)]
        finally: shutil.rmtree(folder, ignore_errors=True)
    return out, remarks


if __name__ == "__main__": main()
