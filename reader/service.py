"""The reader as a service on this computer, for the app. The rules are in contract/README.md under "Reader service".

Usage: python reader/service.py [--pages <folder of web pages>] [--port 8765] [--open]
It also serves the app's web pages, so that the app and the reader share one address.
"""
import argparse, http.client, http.server, json, os, pathlib, queue, secrets, shutil, subprocess, sys, threading, time, urllib.parse, webbrowser

HERE = pathlib.Path(__file__).resolve().parent
BOOKS, SEARCHING = "0.25", "0.26"  # the versions of the contract that added songbooks, and what a job says while it looks through one
CONTRACT, NAME, VERSION = "0.4", "barbershop reader (homr 1.0.0)", "0.10"  # the same as in score.py and read.py, which take long to load
ACCEPTS = {"application/pdf": (".pdf", b"%PDF"), "image/png": (".png", b"\x89PNG"), "image/jpeg": (".jpg", b"\xff\xd8")}
MAX_MEGABYTES = 50
MAX_BOOK_MEGABYTES = 500  # a book is only looked through, and the app cuts out the pages of one song
MAX_WAITING = 5
KEEP_SECONDS = 24 * 3600  # after the last time anyone asked about a job
RESULTS = {"score.musicxml": "application/vnd.recordare.musicxml+xml", "reading.json": "application/json"}
SONGS = {"songs.json": "application/json"}
PROBLEMS = {
    "damaged": "This file is damaged and cannot be opened.",
    "internal": "The reader stopped unexpectedly while reading this file. Try it once more.",
}


class Job:
    def __init__(self, folder, file_name, book=False):
        self.id = secrets.token_urlsafe(16)
        self.folder = folder / self.id
        self.info = dict(contractVersion=CONTRACT, id=self.id, fileName=file_name, state="waiting")
        self.book, self.results = book, SONGS if book else RESULTS
        self.asked = time.monotonic()
        self.process = None
        self.removed = False

    def fail(self, code, message=None):
        self.info = {**{k: self.info[k] for k in ("contractVersion", "id", "fileName")}, "state": "failed",
                     "problem": dict(code=code, message=message or PROBLEMS[code])}


class Reader:
    """Reads one file at a time, each in a process of its own, so a job can be stopped and its memory is given back."""

    def __init__(self, folder, command=(sys.executable, str(HERE / "read.py")), book_command=(sys.executable, str(HERE / "songbook.py"))):
        self.folder, self.command, self.book_command = pathlib.Path(folder), command, book_command
        self.jobs, self.waiting, self.lock, self.pace = {}, queue.Queue(), threading.Lock(), None
        shutil.rmtree(self.folder, ignore_errors=True)  # left behind if the window was closed
        self.folder.mkdir(parents=True, mode=0o700)
        threading.Thread(target=self.work, daemon=True).start()
        threading.Thread(target=self.tidy, daemon=True).start()

    def is_busy(self):
        with self.lock: return sum(j.info["state"] in ("waiting", "reading") for j in self.jobs.values()) >= MAX_WAITING

    def add(self, job):
        with self.lock: self.jobs[job.id] = job
        if job.info["state"] == "waiting": self.waiting.put(job)

    def find(self, job_id):
        with self.lock:
            job = self.jobs.get(job_id)
            if job: job.asked = time.monotonic()
            return job

    def remove(self, job):
        with self.lock:
            self.jobs.pop(job.id, None)
            job.removed = True
            if job.process: job.process.kill()  # work() deletes the files once the process has let go of them
            else: shutil.rmtree(job.folder, ignore_errors=True)

    def stop(self):
        """Ends the file that is being read, which would otherwise go on without the app."""
        with self.lock: jobs = list(self.jobs.values())
        for job in jobs: self.remove(job)

    def tidy(self):
        while True:
            time.sleep(600)
            with self.lock: old = [j for j in self.jobs.values() if time.monotonic() - j.asked > KEEP_SECONDS]
            for job in old: self.remove(job)

    def work(self):
        while True:
            job = self.waiting.get()
            try: self.read(job)
            except Exception as e:
                print(f"{job.info['fileName']}: {e!r}", file=sys.stderr)
                with self.lock: job.fail("internal")

    def read(self, job):
        source = next(job.folder.glob("upload.*"), None)
        with self.lock:
            if job.removed: return
            # A lower priority keeps the rest of the computer responsive.
            quiet = dict(creationflags=subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name == "nt" else {}
            polite = ["/usr/bin/nice", "-n", "5"] if sys.platform == "darwin" else []
            job.process = subprocess.Popen(
                [*polite, *(self.book_command if job.book else self.command), "--json", f"--name={job.info['fileName']}", str(source), str(job.folder)], stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUTF8": "1"}, **quiet)
        problem, began = None, time.monotonic()
        for line in job.process.stdout:
            try: said = json.loads(line)
            except ValueError: continue  # something a library printed
            if not isinstance(said, dict): continue
            problem = said.get("problem", problem)
            if "search" in said:
                with self.lock: job.info = {**job.info, "contractVersion": SEARCHING, "state": "reading", "pageCount": said["pageCount"], "search": said["search"]}
            if "page" in said:
                page, count = said["page"], said["pageCount"]
                if page > 1: self.pace = (time.monotonic() - began) / (page - 1)
                left = {"secondsLeft": round(self.pace * (count - page + 1))} if self.pace else {}
                with self.lock: job.info = {**job.info, "state": "reading", "page": page, "pageCount": count, **left}
        code = job.process.wait()
        with self.lock:
            job.process = None
            if job.removed: shutil.rmtree(job.folder, ignore_errors=True)
            elif problem: job.fail(**problem)
            elif code or not all((job.folder / name).exists() for name in job.results): job.fail("internal")
            else:
                if not job.book: self.pace = (time.monotonic() - began) / job.info.get("pageCount", 1)
                job.info = {k: job.info[k] for k in ("contractVersion", "id", "fileName", "pageCount") if k in job.info} | {"state": "done"}


class Body:
    """What a browser sends, and how much of the current request's body has not been read yet. Without that count, what is left over
    would be taken for the next request on the same connection."""

    def __init__(self, stream): self.stream, self.left = stream, 0

    def read(self, size):
        piece = self.stream.read(min(size, self.left))
        self.left = self.left - len(piece) if piece else 0
        return piece

    def readline(self, *size): return self.stream.readline(*size)

    def close(self): self.stream.close()

    closed = property(lambda self: self.stream.closed)


class Handler(http.server.SimpleHTTPRequestHandler):
    # A connection stays open for the next request. When each one was closed right after its answer, programs that ran inside the Claude
    # app on a Windows PC, as our plugin does, lost the end of many answers from about 170 KB on (December 2026). The reason is not known.
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True  # or the end of an answer waits until the browser has confirmed its start
    timeout = 60
    IDLE = 600  # seconds until the next request. Browsers give up sooner, so that none sends a request just as this side closes
    # Windows can have other types on record for these, and a browser then refuses to run the app.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
                      ".html": "text/html", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json", ".mp3": "audio/mpeg"}

    def __init__(self, *args, reader, pages, **kwargs):
        self.reader, self.pages = reader, pages
        super().__init__(*args, directory=str(pages or HERE), **kwargs)

    def log_message(self, *args): pass

    def setup(self):
        super().setup()
        self.rfile = Body(self.rfile)

    def handle_one_request(self):
        self.connection.settimeout(self.IDLE)
        super().handle_one_request()
        if self.rfile.left and not self.close_connection: self.discard_body()
        if self.rfile.left: self.close_connection = True

    def end_headers(self):
        if self.close_connection: self.send_header("Connection", "close")
        self.send_header("X-Content-Type-Options", "nosniff")
        if not self.path.startswith("/api/"): self.send_header("Cache-Control", "no-cache")  # or a browser shows an older version's pages
        self.send_header("Content-Security-Policy", "frame-ancestors 'self'; connect-src 'self' data: blob: https://api.anthropic.com")
        super().end_headers()

    def answer(self, status, body=None, kind="application/json"):
        data = b"" if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        if data: self.send_header("Content-Type", kind)
        if status != 204: self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD": self.wfile.write(data)

    def refuse(self, status, code, message):
        self.discard_body()
        self.answer(status, {"problem": {"code": code, "message": message}})

    def body_size(self):
        size = self.headers.get("Content-Length", "")
        return int(size) if size.isascii() and size.isdigit() else None

    def discard_body(self):
        """Read what the browser is still sending. Closing earlier can lose the answer."""
        left = 2 * MAX_BOOK_MEGABYTES * 10**6
        try:
            while left > 0 and (piece := self.rfile.read(min(left, 1 << 20))): left -= len(piece)
        except OSError: self.close_connection = True

    def parse_request(self):
        """Other websites must not reach this service, not even through a host name they point at this computer."""
        self.connection.settimeout(self.timeout)
        if not super().parse_request(): return False
        self.rfile.left = self.body_size() or 0
        if self.headers.get("Transfer-Encoding"): self.close_connection = True  # a body of unknown length. No part of the app sends one
        port = self.server.server_port
        own = [f"{name}:{port}" for name in ("localhost", "127.0.0.1")]
        host, origin = self.headers.get("Host"), self.headers.get("Origin")
        if host in own and origin in (None, f"http://{host}"): return True
        self.close_connection = True
        self.refuse(403, "not-found", "This service only answers the app on the same computer.")
        self.wfile.flush()
        return False

    def find(self):
        """(job, file name or '') for /api/reader/jobs/<id>[/<file>]"""
        prefix, path = "/api/reader/jobs/", urllib.parse.urlsplit(self.path).path
        job_id, _, name = path.removeprefix(prefix).partition("/")
        job = self.reader.find(job_id) if path.startswith(prefix) else None
        if not job: self.refuse(404, "not-found", "This reading job does not exist any more.")
        return job, name

    def do_POST(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path != "/api/reader/jobs": return self.refuse(404, "not-found", "There is nothing here.")
        kind, size = self.headers.get("Content-Type", "").split(";")[0].strip().lower(), self.body_size()
        if kind not in ACCEPTS or size is None: return self.refuse(415, "unsupported-file", "This is not a PDF or a PNG or JPEG picture of a page.")
        asked = urllib.parse.parse_qs(url.query)
        book = asked.get("find") == ["songs"]
        if book and kind != "application/pdf": return self.refuse(415, "unsupported-file", "Only a PDF can be a songbook.")
        most = MAX_BOOK_MEGABYTES if book else MAX_MEGABYTES
        if size > most * 10**6: return self.refuse(413, "too-large", f"This file is larger than {most} MB.")
        if self.reader.is_busy(): return self.refuse(503, "busy", "The reader already has several files waiting. Try again when one is finished.")
        ending, start = ACCEPTS[kind]
        job = Job(self.reader.folder, asked.get("fileName", ["score" + ending])[0], book)
        job.folder.mkdir(mode=0o700)
        left, head = size, b""
        try:
            with open(job.folder / ("upload" + ending), "wb") as f:
                while left > 0 and (piece := self.rfile.read(min(left, 1 << 20))):
                    if len(head) < 1024: head += piece[:1024]
                    f.write(piece)
                    left -= len(piece)
        except OSError: left = 1
        if left > 0:  # the browser went away
            shutil.rmtree(job.folder, ignore_errors=True)
            self.close_connection = True
            return
        if start not in head[:1024]: job.fail("damaged")  # a PDF may have a few bytes before its mark
        self.reader.add(job)
        self.answer(202, job.info)

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/reader":
            pace = {"secondsPerPage": round(self.reader.pace, 1)} if self.reader.pace else {}
            return self.answer(200, dict(contractVersion=BOOKS, reader=dict(name=NAME, version=VERSION), accepts=list(ACCEPTS),
                                         maxMegabytes=MAX_MEGABYTES, maxBookMegabytes=MAX_BOOK_MEGABYTES, **pace))
        if path.startswith("/api/"):
            job, name = self.find()
            if not job: return
            if not name: return self.answer(200, job.info)
            if job.info["state"] != "done" or name not in job.results: return self.refuse(404, "not-found", "This file is not ready.")
            try: data = (job.folder / name).read_bytes()
            except OSError: return self.refuse(404, "not-found", "This reading job does not exist any more.")
            return self.answer(200, data, job.results[name])
        self.page(super().do_GET)

    def do_HEAD(self): self.page(super().do_HEAD)

    def page(self, serve):
        if self.pages: return serve()
        if self.path == "/": return self.answer(200, "The reader is running, but the app's own pages are not here.".encode(), "text/plain; charset=utf-8")
        self.refuse(404, "not-found", "There is nothing here.")

    def list_directory(self, path): self.refuse(404, "not-found", "There is nothing here.")

    def do_DELETE(self):
        job, _ = self.find()
        if job:
            self.reader.remove(job)
            self.answer(204)


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64  # connections that wait to be taken. With Python's usual 5, Windows refuses some when many come at once
    allow_reuse_address = os.name != "nt"  # on Windows this would let two programs share the port

    def handle_error(self, request, address):
        if not isinstance(sys.exception(), OSError): super().handle_error(request, address)  # a browser tab that closed is no error


def serve(folder, pages=None, port=8765, handler=Handler, **options):
    """A server for this computer only. `folder` is emptied: it holds the uploads and results. `handler` can answer more than the reader does."""
    server = Server(("127.0.0.1", port), None)
    try: server.reader = Reader(folder, **options)
    except BaseException: server.server_close(); raise
    server.RequestHandlerClass = lambda *a: handler(*a, reader=server.reader, pages=pages)
    return server


def is_running(port):
    """Whether a reader service already answers there."""
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        connection.request("GET", "/api/reader")
        return json.loads(connection.getresponse().read())["reader"]["name"] == NAME
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException): return False
    finally: connection.close()


def main(handler=Handler, start="/"):
    """`start` is the page to open first."""
    ask = argparse.ArgumentParser(description="Runs the reader for the app, on this computer only.")
    ask.add_argument("--pages", type=pathlib.Path, help="folder with the app's web pages")
    ask.add_argument("--port", type=int, default=8765)
    ask.add_argument("--open", action="store_true", help="open the app in the browser")
    ask.add_argument("--tied", action="store_true", help="end when standard input closes, which happens when the program that started this one ends")
    a = ask.parse_args()
    if a.pages and not (a.pages / "index.html").is_file(): sys.exit(f"There is no index.html in {a.pages}")
    address = f"http://localhost:{a.port}"
    data = os.environ.get("BARBERSHOP_DATA") or pathlib.Path(os.environ.get("LOCALAPPDATA") or pathlib.Path.home() / ".cache") / "BarbershopReader"
    home = pathlib.Path(data) / str(a.port)
    try: server = serve(home, a.pages and a.pages.resolve(), a.port, handler)
    except OSError as e:
        if not is_running(a.port): sys.exit(f"Port {a.port} is taken by another program, or cannot be used: {e}")
        print(f"The app is already running at {address}")
        if a.open: webbrowser.open(address + start)
        return
    print(f"The app is running at {address}\nKeep this window open while you use it. Close it to stop.", flush=True)
    if a.open: webbrowser.open(address + start)
    if a.tied: threading.Thread(target=lambda: (sys.stdin.buffer.read(), server.shutdown()), daemon=True).start()
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.reader.stop()


if __name__ == "__main__": main()
