"""Lets the Synthesizer V plugin sing a project: the app's way without the program's window.

Each track is sung in a process of its own (`sing_with_plugin.py <job.json>`), since a plugin that hangs or stops takes its
process with it. `sing_all` starts them, watches them, and ends them with the app.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
STALLED = 120  # seconds without any news from the plugin before it is ended
PATIENCE = 600  # seconds that the plugin may work on one track before it is recorded
MEMORY, LONG, SPARE = .8, .006, .8  # gigabytes: for each plugin, more for each second of the song (1.3 were measured with 82 seconds, 1.9 with 189), and what stays free for the rest of the computer
TAIL = 2  # seconds of sound after the last note


class Failed(Exception):
    """Why the plugin did not sing, as a sentence for the person."""


def find_plugin():
    """The instrument of Synthesizer V Studio 2, or None. One of its plugins works only inside a recording program, and version 1 has some too."""
    if os.environ.get("SINGING_PLUGIN"): return Path(os.environ["SINGING_PLUGIN"])
    if os.name == "nt": roots = [Path(os.environ[v]) / more for v, more in (("CommonProgramW6432", "VST3"), ("CommonProgramFiles", "VST3"), ("LOCALAPPDATA", "Programs/Common/VST3")) if os.environ.get(v)]
    elif sys.platform == "darwin": roots = [Path("/Library/Audio/Plug-Ins/VST3"), Path.home() / "Library/Audio/Plug-Ins/VST3"]
    else: return None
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


def song_length(project):
    """Seconds until the last note ends."""
    seconds = clock(project)
    return max((seconds(n["onset"] + n["duration"]) for g in project["library"] for n in g["notes"]), default=0)


def sing(job, tell):
    import numpy as np
    from plugin_host import RATE, Plugin, keep_awake
    keep_awake()
    opened = time.monotonic()
    tell("opening the plugin")
    project = json.loads(Path(job["project"]).read_text(encoding="utf-8"))
    seconds, notes = clock(project), [n for g in project["library"] for n in g["notes"]]
    spans = [(seconds(n["onset"]), seconds(n["onset"] + n["duration"])) for n in notes]
    length = max(b for _, b in spans) + TAIL
    plugin = Plugin(job["plugin"])
    plugin.run(1)
    tell("giving the song to the plugin")
    plugin.put(project, lambda taken: outline(taken) == outline(project))

    order = sorted(range(len(notes)), key=lambda i: spans[i])
    spans, notes = [spans[i] for i in order], [notes[i] for i in order]
    passes, began, loads = 0, time.monotonic(), []

    def work():
        """How busy the plugin was since the last line, for the log, in processor cores."""
        text = " ".join(f"{sum(loads[i:i + 4]) / len(loads[i:i + 4]):.1f}" for i in range(0, len(loads), 4))
        loads.clear()
        return f", load every 2 s before it: {text}" if text else ""
    print(f"pass 0: the plugin had the song after {began - opened:.0f} s", flush=True)

    def going(done): tell("the plugin is preparing the voice" if done is None else f"singing, {done:.0%} of this pass")  # so that the app knows that the plugin is still working

    def after(sound, there, late):
        nonlocal passes
        passes += 1
        busy = work()
        print(f"pass {passes} after {time.monotonic() - began:.0f} s: {sum(there)} of {len(there)} notes, peak {np.abs(sound).max():.3f}, began {1000 * late[0]:.0f} ms late by {late[1]} places{busy}", flush=True)
    sound, there = plugin.sing(project, length, [(a, b, n["pitch"]) for (a, b), n in zip(spans, notes)], PATIENCE, going, after, watch=loads.append)
    if silent := [(round(a, 1), n["scriptData"]["barbershopId"], n["lyrics"]) for (a, _), n, ok in zip(spans, notes, there) if not ok]: print("MISSING " + json.dumps(silent), flush=True)
    print(f"pass taken. All of it took {time.monotonic() - opened:.0f} s", flush=True)
    mono = np.clip(np.round(sound.mean(axis=0) * 8388607), -8388608, 8388607).astype("<i4")
    draft = Path(job["sound"]).with_suffix(".part")
    with wave.open(str(draft), "wb") as f:
        f.setparams((1, 3, RATE, 0, "NONE", ""))
        f.writeframes(np.frombuffer(mono.tobytes(), np.uint8).reshape(-1, 4)[:, :3].tobytes())
    os.replace(draft, job["sound"])


def end_with_the_parent():
    """Outside Windows, nothing ends this process when the app is gone, so it looks for itself. The system gives it another parent then."""
    parent = os.getppid()

    def look():
        while os.getppid() == parent: time.sleep(1)
        os._exit(1)
    threading.Thread(target=look, daemon=True).start()


def main():
    if os.name != "nt":
        end_with_the_parent()
        os.nice(5)  # keeps the rest of the computer responsive, as the lower priority does on Windows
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
    # Everything is saved by now, and a plugin can hang while it closes. On Windows, a plain exit still lets it clean up, and 7 seconds passed before the next part began.
    if os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.TerminateProcess(ctypes.c_void_p(-1), code)
    os._exit(code)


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


def sing_track(name, job, folder, stopped):
    (folder / "job.json").write_text(json.dumps(job), encoding="utf-8")
    said = folder / "said.txt"
    quiet = dict(creationflags=subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name == "nt" else {}
    with open(said, "wb") as out:
        worker = subprocess.Popen([sys.executable, str(HERE / "sing_with_plugin.py"), str(folder / "job.json")], cwd=folder, stdin=subprocess.DEVNULL, stdout=out, stderr=out, env={**os.environ, "PYTHONUTF8": "1"}, **quiet)
    finish, told = lambda: None, 0

    def log():  # each pass as soon as it is done, so that the log also helps when a part never ends
        nonlocal told
        passes = re.findall(r"^pass .+(?=\n)", said.read_text(encoding="utf-8", errors="replace"), re.M)
        for line in passes[told:]: print(f"{time.strftime('%H:%M:%S')} {name}: {line}", file=sys.stderr, flush=True)
        told = len(passes)
    print(f"{time.strftime('%H:%M:%S')} {name}: starting", file=sys.stderr, flush=True)
    try:
        if os.name == "nt": finish = end_with_the_app(worker)
        size, news = 0, time.monotonic()
        while worker.poll() is None:
            if stopped(): raise Failed("You stopped it.")
            if said.stat().st_size != size:
                size, news = said.stat().st_size, time.monotonic()
                log()
            if time.monotonic() - news > job.get("stalled", STALLED): raise Failed("The Synthesizer V plugin stopped answering, so the app ended it.")
            time.sleep(.2)
    finally:
        if worker.poll() is None:
            worker.kill()
            try: worker.wait(10)
            except subprocess.TimeoutExpired: pass
        finish()
        log()
    text = said.read_text(encoding="utf-8", errors="replace")
    if worker.returncode or not Path(job["sound"]).exists():
        print(text[-3000:], file=sys.stderr)
        why = re.findall(r"^FAILED \w+: (.+)$", text, re.M)
        raise Failed(f"The Synthesizer V plugin could not sing this: {why[-1]}." if why else "The Synthesizer V plugin closed by itself.")
    return [note for line in re.findall(r"^MISSING (.+)$", text, re.M) for note in json.loads(line)]


def mac_memory(said):
    """The free gigabytes in the answer of vm_stat."""
    size = re.search(r"page size of (\d+) bytes", said)
    pages = {name: int(n) for name, n in re.findall(r"^Pages ([\w -]+):\s+(\d+)\.", said, re.M)}
    return int(size[1]) * sum(pages.get(name, 0) for name in ("free", "inactive", "speculative", "purgeable")) / 2 ** 30 if size else 0


def free_memory():
    """In gigabytes."""
    if sys.platform == "darwin":
        # What macOS can hand out at once. Files that it keeps in memory for later count, because it drops them when needed.
        try: said = subprocess.run(["/usr/bin/vm_stat"], capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.SubprocessError): return 0
        return mac_memory(said)
    if os.name != "nt": return os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") / 2 ** 30
    import ctypes

    class Status(ctypes.Structure):  # MEMORYSTATUSEX
        _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [(n, ctypes.c_uint64) for n in ("total", "free", "total_page", "free_page", "total_virtual", "free_virtual", "extended")]
    now = Status()
    now.length = ctypes.sizeof(now)
    return now.free / 2 ** 30 if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(now)) else 0


def side_by_side(tracks, seconds):
    """How many plugins this computer can run at the same time for a song of this length. Each uses several processor cores."""
    return max(1, min(tracks, (os.cpu_count() or 1) // 2, int((free_memory() - SPARE) / (MEMORY + LONG * seconds))))


def sing_all(project, prefix, work, stopped=lambda: False, tell=lambda name, done: None, at_once=None, **more):
    """Sings every track of a project from write_project.py, several at the same time when the computer has room. Returns the WAV files, {track name: file},
    and the notes that could not be heard, {track name: [(seconds, id, word)]}. `tell` hears when a track starts and when it is done. Raises Failed."""
    plugin, tracks = find_plugin(), project["tracks"]
    if not plugin: raise Failed("The plugin of Synthesizer V Studio 2 was not found on this computer.")
    out, missing, failed, at_once = {}, {}, {}, at_once or side_by_side(len(tracks), song_length(project))
    print(f"{time.strftime('%H:%M:%S')} {at_once} at a time, {free_memory():.1f} GB free, {os.cpu_count()} cores", file=sys.stderr, flush=True)

    def one(i):
        track = tracks[i]
        name, folder = track["name"], Path(work) / f"track-{i}"
        if stopped(): raise Failed("You stopped it.")
        wanted = {r["groupID"] for r in track["groups"]}
        library = [g for g in project["library"] if g["uuid"] in wanted]
        if not any(g["notes"] for g in library): raise Failed(f"{name} has no notes.")
        folder.mkdir(parents=True)
        sound = Path(work) / f"{prefix}_{name}.wav"
        tell(name, False)
        try:
            (folder / "project.json").write_text(json.dumps({**project, "tracks": [track], "library": library}), encoding="utf-8")
            missing[name] = sing_track(name, dict(plugin=str(plugin), project=str(folder / "project.json"), sound=str(sound), **more), folder, stopped)
        finally: shutil.rmtree(folder, ignore_errors=True)
        out[name] = sound
        tell(name, True)

    def attempt(i):
        try: one(i)
        except Failed as why: failed[i] = why
    with ThreadPoolExecutor(at_once) as pool: list(pool.map(attempt, range(len(tracks))))
    again, failed = sorted(failed.items()), {}
    for i, why in again:  # perhaps there was no room for all of them after all
        if at_once == 1 or stopped(): raise why
        one(i)
    return out, {name: notes for name, notes in missing.items() if notes}


if __name__ == "__main__": main()
