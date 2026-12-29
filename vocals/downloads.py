"""Notices the sound files that come into the Downloads folder after a person asked for it, so that a track from any website can go
to the open song. It looks only then, names only new sound files, and copies them. The rules are in contract/README.md."""
import ctypes
import os
import threading
from pathlib import Path

from library import SOUNDS, Refusal, code

NOT_ALLOWED = "The app can't look into your Downloads folder. Use “Add tracks” and choose the files there."


class Guid(ctypes.Structure): _fields_ = [("a", ctypes.c_uint32), ("b", ctypes.c_uint16), ("c", ctypes.c_uint16), ("d", ctypes.c_ubyte * 8)]


def downloads_folder():
    """People can move this folder on Windows, for example to another drive."""
    if os.name == "nt":
        wanted, found = Guid(0x374DE290, 0x123F, 0x4565, (ctypes.c_ubyte * 8)(0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B)), ctypes.c_void_p()
        try:
            failed = ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(wanted), 0, None, ctypes.byref(found))
            path = None if failed else ctypes.wstring_at(found.value)
            ctypes.windll.ole32.CoTaskMemFree(found)
            if path: return Path(path)
        except OSError: pass
    return Path.home() / "Downloads"


class Downloads:
    def __init__(self, find=downloads_folder): self.find, self.lock, self.before = find, threading.Lock(), None

    def sounds(self):
        """{file: its size and time} for the finished sound files. A browser that is still writing leaves an empty file, or one with a second name beside it."""
        folder, out = self.find(), {}
        try: entries = list(os.scandir(folder))
        except OSError: raise Refusal(NOT_ALLOWED)
        names = {e.name for e in entries}
        for e in entries:
            if Path(e.name).suffix.lower() not in SOUNDS or e.name[0] == "." or any(e.name + more in names for more in (".part", ".crdownload", ".download")): continue
            try: facts = e.stat()
            except OSError: continue
            if e.is_file() and facts.st_size: out[Path(e.path)] = facts.st_size, facts.st_mtime_ns
        return out

    def watch(self):
        """From now on, what comes in is new."""
        with self.lock: self.before = self.sounds()
        return self.new()

    def new(self):
        with self.lock:
            found = [] if self.before is None else [p for p, facts in self.sounds().items() if self.before.get(p) != facts]
            return dict(watching=self.before is not None, files=[dict(id=code(str(p)), name=p.name) for p in sorted(found, key=lambda p: p.name.casefold())])

    def path(self, given):
        with self.lock: found = [p for p, facts in self.sounds().items() if self.before is not None and self.before.get(p) != facts and code(str(p)) == given]
        if not found: raise FileNotFoundError(given)
        return found[0]

    def taken(self, path):
        """This one is no longer new."""
        with self.lock:
            now = self.sounds()
            if path in now: self.before[path] = now[path]
