"""The audio host as Python sees it. The library is built from host/. Use it from one thread only."""
import ctypes as c
import hashlib
import os
import sys
import time
from pathlib import Path

import numpy as np

import plugin_state

RATE, BLOCK, QUARTER = 44100, 2048, 705600000  # the host waits a moment after each block, so short ones make a pass slow
LIBRARY = "singing_host.dll" if os.name == "nt" else "libsinging_host.dylib" if sys.platform == "darwin" else "libsinging_host.so"
START = 150  # milliseconds that the song stands still after the first 32 samples. The plugin begins to sing when it is ready, a few blocks later (0.05 to 0.4 s
# on one computer), and stays that late to the end. `delay` measures it. The wait keeps it small
LONGER = 2  # seconds that are recorded after the end, so that late singing is not cut off
AGAIN = 3  # times that a stretch with a missing note is played again, at most
EARLY = .1  # of the notes. When more are missing, and more than five, the plugin only paused in its work (seen when several ran at once), so that playing doesn't count, up to AGAIN times
REST = .06  # seconds without a note, where a stretch can begin or end
BUSY = .2  # of one processor core. Above it, the plugin is still working out the voice
CALM = 3  # seconds below that, before the plugin counts as finished
BEGIN = 6  # seconds that the plugin may take to begin with the work. It began at once in all six trials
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


def heard(sound, spans):
    """Whether there is any sound in the middle of each note. Notes too short to tell count as heard."""
    loud = np.abs(sound).max(axis=0)
    return [b - a <= .15 or bool(loud[int((a + .3 * (b - a)) * RATE):int((a + .7 * (b - a)) * RATE) + 1].max(initial=0) > 1e-3) for a, b in spans]


def around(spans, there, seconds):
    """The stretches with a missing note, [(start, end)] in seconds. They reach to the next rests, so that no note is cut."""
    rests = [0.0] + [(b + start) / 2 for (_, b), (start, _) in zip(spans, spans[1:]) if start - b > REST] + [seconds]
    return [(a, b) for a, b in zip(rests, rests[1:]) if any(not ok and x >= a and y <= b for (x, y), ok in zip(spans, there))]


def put_in(sound, new, a, b, fade=RATE // 200):
    """Replace a stretch of the recording, with a short fade at both ends."""
    i, j = int(a * RATE), min(int(b * RATE), sound.shape[1])
    part = np.ones(j - i, dtype=np.float32)
    ramp = np.linspace(0, 1, fade, dtype=np.float32)
    if i: part[:fade] = ramp
    if j < sound.shape[1]: part[-fade:] = ramp[::-1]
    sound[:, i:j] = sound[:, i:j] * (1 - part) + new[:, i:j] * part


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


def delay(sound, notes, longest=2.0):
    """(how many seconds the whole recording is late, from how many places). The plugin begins to sing when it is ready, which can be many
    blocks after the song started, and keeps that distance to the end. First comes the shift where the pitches fit the notes best, then the exact moment.
    `notes` are (start, end, pitch), in order."""
    mono, size, hop = sound.mean(axis=0), 4096, RATE // 100
    if len(mono) < size: return 0.0, 0
    pitches = sorted({n[2] for n in notes})
    if len(pitches) < 2: return 0.0, 0
    t = np.arange(size) / RATE
    waves = np.array([np.exp(-2j * np.pi * k * 440 * 2 ** ((p - 69) / 12) * t) * np.hanning(size) for p in pitches for k in range(1, 7)])
    starts = np.arange(0, len(mono) - size, hop)
    fit = np.zeros((len(pitches), len(starts)), dtype=np.float32)
    for i in range(0, len(starts), 256):
        frames = mono[starts[i:i + 256, None] + np.arange(size)]
        fit[:, i:i + 256] = np.sqrt((np.abs(waves @ frames.T) ** 2).reshape(len(pitches), 6, -1).sum(axis=1))
    fit -= fit.mean(axis=0)  # which pitch it is, and not how loud
    spans = [(pitches.index(n[2]), int((n[0] * RATE - size / 2) / hop), int((n[1] * RATE - size / 2) / hop)) for n in notes if n[1] - n[0] > .1]
    total = np.concatenate([np.zeros((len(pitches), 1), dtype=np.float64), np.cumsum(fit, axis=1, dtype=np.float64)], axis=1)
    place = lambda x: min(max(x, 0), len(starts))
    scores = [sum(total[p, place(b + s)] - total[p, place(a + s)] for p, a, b in spans) for s in range(-10, int(longest * 100))]
    about = (int(np.argmax(scores)) - 10) * hop / RATE
    more, places = lateness(sound, [(a + about, b + about, p) for a, b, p in notes])
    return (about + more, places) if places >= 5 else (about, 0)


def keep_awake():
    """Ask Windows not to slow this process down because it has no window in front. Its short waits took up to 16 ms instead of 1.
    macOS does the same to programs without a window ("App Nap"), and takes the wish to stay awake as an activity."""
    if sys.platform == "darwin": return keep_a_mac_awake()
    if os.name != "nt": return
    from ctypes import wintypes

    class Throttling(c.Structure):  # PROCESS_POWER_THROTTLING_STATE
        _fields_ = [("version", wintypes.ULONG), ("control", wintypes.ULONG), ("state", wintypes.ULONG)]
    kernel, wish = c.WinDLL("kernel32"), Throttling(1, 1 | 4, 0)  # neither a lower speed nor coarser timers
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.SetProcessInformation.argtypes = [wintypes.HANDLE, c.c_int, c.c_void_p, wintypes.DWORD]
    kernel.SetProcessInformation(kernel.GetCurrentProcess(), 4, c.byref(wish), c.sizeof(wish))  # older versions of Windows refuse, which does no harm


def keep_a_mac_awake():
    objc, _ = c.CDLL("/usr/lib/libobjc.A.dylib"), c.CDLL("/System/Library/Frameworks/Foundation.framework/Foundation")
    objc.objc_getClass.restype = objc.sel_registerName.restype = c.c_void_p
    objc.objc_getClass.argtypes = objc.sel_registerName.argtypes = [c.c_char_p]

    def ask(who, what, *more, takes=()):
        return c.CFUNCTYPE(c.c_void_p, c.c_void_p, c.c_void_p, *takes)(("objc_msgSend", objc))(who, objc.sel_registerName(what), *more)
    why = ask(objc.objc_getClass(b"NSString"), b"stringWithUTF8String:", b"Singing a song", takes=[c.c_char_p])
    options = 0x00FFFFFF | 0xFF00000000  # NSActivityUserInitiated and NSActivityLatencyCritical: no nap, no idle sleep, exact timers
    activity = ask(ask(objc.objc_getClass(b"NSProcessInfo"), b"processInfo"), b"beginActivityWithOptions:reason:", options, why, takes=[c.c_uint64, c.c_void_p])
    ask(activity, b"retain")  # it ends with the process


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

    def settle(self, longest, calm=CALM, begin=BEGIN, tell=None, watch=None):
        """Let the plugin work with the song stopped, until it has nothing left to do. It works out all segments of the song by itself then,
        so the recording needs no repeats. The sign is how much processor time this process uses. Gives back (whether it was busy at all, whether it became calm).
        `watch` hears the load of each half second, in processor cores."""
        began, quiet, worked = time.monotonic(), 0.0, False
        while (now := time.monotonic()) - began < longest:
            used = time.process_time()
            self.run(.5)
            took = time.monotonic() - now
            load = (time.process_time() - used) / took
            if watch: watch(load)
            if tell: tell()
            if load > BUSY: worked, quiet = True, 0.0
            else: quiet += took
            if quiet >= (calm if worked else max(calm, begin)): return worked, True
        return worked, False

    def once(self, project, seconds, channels=2, going=None):
        """Plays the song from the start and records it: channels x samples. Nothing is worked out anew for it. It ends early when `going(samples done)` is true."""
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

    def play(self, project, seconds, notes, going=None):
        """One recording with the singing in its place, and how late it was, as `delay` tells it."""
        sound = self.once(project, seconds + LONGER, going=going)
        late, places = delay(sound, notes, LONGER)
        if not places: late = round(late * RATE / BLOCK) * BLOCK / RATE  # too few places to be exact, but it is always a number of blocks
        by, out = round(late * RATE), np.zeros((len(sound), int(seconds * RATE)), dtype=np.float32)
        part = sound[:, max(by, 0):][:, :out.shape[1] - max(-by, 0)]
        out[:, max(-by, 0):][:, :part.shape[1]] = part
        return out, (late, places)

    def sing(self, project, seconds, notes, patience=600, tell=None, after=lambda sound, there, late: None, watch=None):
        """The singing, and whether each note is in it. The plugin first works out the voice while the song stands still, then the song is played once.
        For a missing note, the plugin gets more time, and the stretch around the note is played again and put into the recording.
        Recordings are never compared with each other: the plugin sings differently every time. `notes` are (start, end, pitch) in seconds, in order. `after` hears about each playing."""
        spans = [n[:2] for n in notes]
        going = lambda done: tell(done / RATE / seconds) if tell else None
        wait = lambda **more: self.settle(patience, tell=(lambda: tell(None)) if tell else None, watch=watch, **more)
        wait()
        sound, late = self.play(project, seconds, notes, going)
        there = heard(sound, spans)
        after(sound, there, late)
        again = early = 0
        while not all(there) and again < AGAIN:
            if early < AGAIN and there.count(False) > max(5, EARLY * len(there)):
                early += 1
                wait(calm=2 * CALM)
            else:
                again += 1
                wait(begin=CALM)
            stretches = around(spans, there, seconds)
            end = int((stretches[-1][1] + LONGER) * RATE)

            def until(done):
                going(done)
                return done >= end
            new, late = self.play(project, seconds, notes, until)
            now = heard(new, spans)
            for a, b in stretches:
                inside = [i for i, (x, y) in enumerate(spans) if x >= a and y <= b]
                if sum(now[i] for i in inside) > sum(there[i] for i in inside): put_in(sound, new, a, b)
            there = heard(sound, spans)
            after(sound, there, late)
        if not any(there): raise RuntimeError("the plugin stayed silent")
        return sound, there

    def close(self):
        if self.own: self.lib.host_close(self.own)
        self.own = None
