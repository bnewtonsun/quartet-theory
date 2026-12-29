"""Runs the app on this computer: its pages, the reader and, when they can be loaded, the vocals and
assistant services, all at one address.

Usage: python app/serve.py [--pages app/dist] [--port 8765] [--open | --tied]

GET /api/app says which build this is, and POST /api/app/stop ends it, so that the start script can put a newer build in its place.
It also says whether this is the Store version. Only then POST /api/vocals/open/review opens the Store's window for reviews. The address
is among those that the desktop window lets come in front of it (desktop/src/MainWindow.cs)."""
import os, pathlib, sys, threading, traceback, urllib.parse

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "reader"))
import service as reader  # noqa: E402

BUILD = HERE / "build.txt"  # written by reader/windows/package.py: the day it was packed and a code for what is in it
MISSING = ("The Synthesizer V steps could not start on this computer. Everything else works. Close the app and start it again. "
           "If this stays, copy the text in the app's black window, or in the file desktop-log.txt if it has a window of its own, and send it on.")


def build(): return BUILD.read_text(encoding="utf-8").strip() if BUILD.is_file() else None


def store_family():
    """The name under which the Store knows this app, or None when it did not come from there."""
    if os.name != "nt" or "WindowsApps" not in HERE.parts: return None
    import ctypes
    size = ctypes.c_uint32(256)
    name = ctypes.create_unicode_buffer(size.value)
    return name.value if ctypes.windll.kernel32.GetCurrentPackageFamilyName(ctypes.byref(size), name) == 0 else None


def load(folder, what):
    """The app works the same without its optional parts, so a fault in one only leaves its steps out."""
    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location(f"{folder}_service", HERE.parent / folder / "service.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    except Exception:
        traceback.print_exc()
        print(f"The steps for {what} are not available. Everything else works.", file=sys.stderr)


class Counted:
    """The body of a request, and how much of it has not been read yet."""

    def __init__(self, stream, size): self.stream, self.left = stream, size or 0

    def read(self, size):
        piece = self.stream.read(min(size, self.left))
        self.left -= len(piece)
        return piece


def handler_with(module, vocals, assistant=None):
    """The reader's service with the app's own addresses added. Without `vocals`, the app is told that it could not start.
    `assistant` is the module assistant/service.py."""
    claude = assistant and assistant.Assistant()

    class Handler(reader.Handler):
        def about_app(self, method):
            path = urllib.parse.urlsplit(self.path).path
            if method == "GET" and path == "/api/app":
                self.answer(200, {"build": build(), "singing": vocals is not None, "assistant": claude is not None, "store": store_family() is not None})
            elif method == "POST" and path == "/api/vocals/open/review":
                self.discard_body()
                family = store_family()
                if family:
                    os.startfile(f"ms-windows-store://review/?PFN={family}")
                    self.answer(204)
                else: self.refuse(404, "not-found", "This copy of the app did not come from the Store.")
            elif method == "POST" and path == "/api/app/stop":
                self.discard_body()
                self.answer(204)
                threading.Thread(target=self.server.shutdown).start()
            else: return False
            return True

        def about_vocals(self, method):
            """Whether this request was for the vocals service. It is then answered."""
            if not (urllib.parse.urlsplit(self.path).path + "/").startswith("/api/vocals/"): return False
            if not vocals:
                self.refuse(503, "unavailable", MISSING)
                return True
            size, stream = self.body_size(), Counted(self.rfile, self.body_size())
            try: status, body, kind = vocals.answer(method, self.path, size, stream)
            except module.Problem as e: self.turn_down(stream, e.status, e.code, str(e), **e.more)
            except ConnectionError: self.close_connection = True
            except Exception:
                traceback.print_exc()
                self.turn_down(stream, 500, "internal", "Something went wrong with the Synthesizer V steps. Try again.")
            else: self.answer(status, body, kind or "application/json")
            return True

        def about_assistant(self, method):
            if not claude or not urllib.parse.urlsplit(self.path).path.startswith("/api/assistant/"): return False
            stream = Counted(self.rfile, self.body_size())
            try: status, body, *headers = claude.answer(method, self.path, self.body_size(), stream)
            except assistant.Problem as e: self.turn_down(stream, e.status, e.code, str(e))
            else:
                # Names can have letters that a header can't.
                self.more_headers = {k: urllib.parse.quote(v) for k, v in (headers[0] if headers else {}).items()}
                try: self.answer(status, body, "application/octet-stream" if isinstance(body, bytes) else "application/json")
                finally: self.more_headers = {}
            return True

        more_headers = {}

        def end_headers(self):
            for name, value in self.more_headers.items(): self.send_header(name, value)
            super().end_headers()

        def turn_down(self, stream, status, code, message, **more):
            """Reads what the browser is still sending first, because closing earlier can lose the answer."""
            while stream.left > 0 and stream.read(1 << 20): pass
            self.answer(status, {"problem": {"code": code, "message": message, **more}})

        def do_GET(self): self.about_app("GET") or self.about_assistant("GET") or self.about_vocals("GET") or super().do_GET()
        def do_POST(self): self.about_app("POST") or self.about_assistant("POST") or self.about_vocals("POST") or super().do_POST()

    return Handler


if __name__ == "__main__":
    module = load("vocals", "Synthesizer V")
    vocals = None
    if module:
        try: vocals = module.Vocals()
        except Exception: traceback.print_exc()
    # A page address of its own for every build, because builds up to 2026-12-24 let the browser keep their pages.
    reader.main(handler_with(module, vocals, load("assistant", "the Claude app")), "/?" + urllib.parse.urlencode({"version": build() or "unpacked"}))
    # Python would first wait for a song that is being sung, part by part. The parts end by themselves once this program is gone.
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)
