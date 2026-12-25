"""The audio host as Python sees it. The library is built from host/. Use it from one thread only."""
import ctypes as c
import hashlib
import os
import time
from pathlib import Path

import numpy as np

import plugin_state

RATE, BLOCK, QUARTER = 44100, 2048, 705600000  # the host waits a moment after each block, so short ones make a pass slow
LIBRARY = "singing_host.dll" if os.name == "nt" else "libsinging_host.so"
SETTLED = .02  # of the loudest moment. Two passes of the real plugin differ by 0 to .01, and by .04 when one starts 12 ms later
START = 150  # milliseconds that the song stands still after the first 32 samples. The plugin begins to sing when it is ready, however far
# the song is by then, and stays that late. Without this wait, the parts of a whole song came 20 to 70 ms late, each by another amount
UNCHANGED = 45  # seconds without a new note, after which more passes are pointless
ENOUGH = .8  # of the notes, that are heard before that counts. With fewer, all of the patience is used
GOING = c.CFUNCTYPE(c.c_int, c.c_int64)


def open_library(file):
    """In the Store version Windows lets this program read the app's folder, but not run a library from it. Then a copy in the app's data folder is used.
    Anywhere else a refusal stands: it can come from a virus scanner, and a copy would go around it."""
    try: return c.CDLL(str(file))
    except PermissionError:
        if "WindowsApps" not in file.parts or not (data := os.environ.get("BARBERSHOP_DATA")): raise
        content = file.read_bytes()
        copy = Path(data) / "host" / f"{hashlib.sha256(content).hexdigest()[:16]}-{file.name}"
        if not copy.exists() or copy.read_bytes() != content:
            copy.parent.mkdir(parents=True, exist_ok=True)
            part = copy.with_suffix(f".{os.getpid()}")
            part.write_bytes(content)
            part.replace(copy)
        return c.CDLL(str(copy))


def load(path=None):
    lib = open_library(Path(path or os.environ.get("SINGING_HOST") or Path(__file__).with_name("host") / LIBRARY))
    pointer = c.c_void_p
    for name, back, takes in (("open", pointer, [c.c_char_p, c.c_double, c.c_int, c.c_char_p, c.c_int]), ("close", None, [pointer]), ("run", None, [c.c_int]), ("channels", c.c_int, [pointer]),
                              ("save", c.c_int, [pointer, c.POINTER(pointer)]), ("load", None, [pointer, c.c_char_p, c.c_int]), ("make_window", c.c_int, [pointer]),
                              ("sing", c.c_int64, [pointer, c.POINTER(c.c_double), c.POINTER(c.c_double), c.c_int, c.c_int64, c.POINTER(c.c_float), c.c_int, GOING])):
        function = getattr(lib, f"host_{name}")
        function.restype, function.argtypes = back, takes
    return lib


def largest_change(a, b):
    """(how much, where it starts in seconds, the loudness there in a and in b). How much the loudness of two passes differs in the second where it differs most, as a share of the loudest moment. Comparing the waves
    themselves does not work, since breath and the exact phase are never the same twice."""
    size, second = RATE // 20, 20
    a, b = (np.sqrt((x[:, :x.shape[1] // size * size].reshape(len(x), -1, size) ** 2).mean(axis=(0, 2))) for x in (a, b))
    top = max(a.max(initial=0), b.max(initial=0))
    if top <= 1e-4: return 0.0, 0.0, 0.0, 0.0
    apart = np.abs(a - b) / top
    at = max(range(0, max(len(apart) - second // 2, 1), second // 2), key=lambda i: apart[i:i + second].mean())
    return tuple(float(x) for x in (apart[at:at + second].mean(), at / second, a[at:at + second].mean() / top, b[at:at + second].mean() / top))


def lateness(sound, notes):
    """(how many seconds the singing is behind the notes, from how many places). It looks at joined notes of different pitch,
    for the moment when the second becomes the stronger one. `notes` are (start, end, pitch), in order."""
    mono, size = sound.mean(axis=0), RATE // 25
    window, t, found = np.hanning(size), np.arange(size) / RATE, []
    waves = lambda pitch: np.exp(-2j * np.pi * 440 * 2 ** ((pitch - 69) / 12) * np.arange(1, 7)[:, None] * t) * window
    for (a, b, low, *_), (start, end, high, *_) in zip(notes, notes[1:]):
        if abs(b - start) > .005 or not 2 <= abs(high - low) <= 7 or min(b - a, end - start) < .2: continue
        before, now = waves(low), waves(high)
        for step in range(-24, 25):
            i = int((start + step * .005) * RATE) - size // 2
            piece = mono[max(i, 0):i + size]
            if len(piece) < size: break
            if (np.abs(now @ piece) ** 2).sum() > (np.abs(before @ piece) ** 2).sum():
                if abs(step) < 24: found.append(step * .005)
                break
    return (float(np.median(found)), len(found)) if found else (0.0, 0)


def keep_awake():
    """Ask Windows not to slow this process down because it has no window in front. Its short waits took up to 16 ms instead of 1."""
    if os.name != "nt": return
    from ctypes import wintypes

    class Throttling(c.Structure):  # PROCESS_POWER_THROTTLING_STATE
        _fields_ = [("version", wintypes.ULONG), ("control", wintypes.ULONG), ("state", wintypes.ULONG)]
    kernel, wish = c.WinDLL("kernel32"), Throttling(1, 1 | 4, 0)  # neither a lower speed nor coarser timers
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.SetProcessInformation.argtypes = [wintypes.HANDLE, c.c_int, c.c_void_p, wintypes.DWORD]
    kernel.SetProcessInformation(kernel.GetCurrentProcess(), 4, c.byref(wish), c.sizeof(wish))  # older versions of Windows refuse, which does no harm


class Plugin:
    def __init__(self, file, library=None):
        self.lib, problem = load(library), c.create_string_buffer(1000)
        self.own = self.lib.host_open(str(file).encode(), RATE, BLOCK, problem, len(problem))
        if not self.own: raise RuntimeError(f"the plugin could not be opened: {problem.value.decode('utf-8', 'replace')}")

    def run(self, seconds):
        """Let the plugin work for a while."""
        stop = time.monotonic() + seconds
        while time.monotonic() < stop: self.lib.host_run(20)

    def save(self):
        data = c.c_void_p()
        return c.string_at(data, size) if (size := self.lib.host_save(self.own, c.byref(data))) else b""

    def load(self, state): self.lib.host_load(self.own, state, len(state))

    def make_window(self): return bool(self.lib.host_make_window(self.own))

    def put(self, project, same, patience=60):
        """Give the plugin a project and wait until it has it. `same(project)` tells whether what it saves is that song."""
        self.load(plugin_state.replace(self.save(), project))
        self.make_window()
        stop = time.monotonic() + patience
        while True:
            self.run(.3)
            if same(plugin_state.read(self.save())): return
            if time.monotonic() > stop: raise RuntimeError("the plugin did not take over the song")

    def once(self, project, seconds, channels=2, going=None):
        """One pass over the song, as it sounds right now: channels x samples."""
        marks = project["time"]["tempo"]
        at, bpm = (np.array(x, dtype=np.float64) for x in ([m["position"] / QUARTER for m in marks], [m["bpm"] for m in marks]))
        frames = int(seconds * RATE)
        sound = np.zeros((channels, frames), dtype=np.float32)
        p = lambda a, kind: a.ctypes.data_as(c.POINTER(kind))

        def after_block(done):
            if done <= 32: self.lib.host_run(START)
            return 1 if going and going(done) else 0
        self.lib.host_sing(self.own, p(at, c.c_double), p(bpm, c.c_double), len(marks), frames, p(sound, c.c_float), channels, GOING(after_block))
        return sound

    def sing(self, project, seconds, heard, patience=300, tell=None, after=lambda sound, heard, change: None, unchanged=UNCHANGED):
        """The finished singing, and which notes are in it. The voice is worked out in the background, so passes over the song are
        repeated until `heard(sound)`, a list with a yes or no for each note, is all yes and the loudness no longer changes.
        In case the plugin never repeats itself, singing is also taken when nothing was added for `unchanged` seconds, and only silence is a failure. `after` hears about each pass."""
        before, notes, stop, news = None, None, time.monotonic() + patience, 0
        while True:
            sound = self.once(project, seconds, going=lambda done: tell(done / RATE / seconds) if tell else None)
            last, notes, now = notes, heard(sound), time.monotonic()
            change = None if before is None else largest_change(before, sound)
            if last is None or sum(notes) != sum(last): news = now
            after(sound, notes, change)
            if all(notes) and change is not None and change[0] < SETTLED: return sound, notes
            if sum(notes) >= ENOUGH * len(notes) and now - news >= unchanged and change is not None: return sound, notes
            if now > stop:
                if any(notes): return sound, notes
                raise RuntimeError("the plugin stayed silent")
            before = sound
            self.run(1)

    def close(self):
        if self.own: self.lib.host_close(self.own)
        self.own = None
