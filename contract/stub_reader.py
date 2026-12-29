"""A stand-in reader service that answers every file with the sample score, for building the app before the reader is connected.

Usage: python contract/stub_reader.py [port] [folder of web pages to serve beside it]
"""
import http.server, json, pathlib, secrets, sys, urllib.parse

SAMPLE = pathlib.Path(__file__).parent / "sample"
VERSION, BOOKS, SEARCHING, PAGES = "0.8", "0.25", "0.26", 3
ACCEPTS = {"application/pdf": b"%PDF", "image/png": b"\x89PNG", "image/jpeg": b"\xff\xd8"}
MAX_MEGABYTES, MAX_BOOK_MEGABYTES = 50, 500


SONGS = pathlib.Path(__file__).parent / "sample-songs.json"


class Handler(http.server.SimpleHTTPRequestHandler):
    jobs, books, at = {}, set(), {}

    def answer(self, status, body=None, kind="application/json"):
        data = b"" if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        if data: self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def refuse(self, status, code, message):
        self.close_connection = True  # the request body may be unread
        self.answer(status, {"problem": {"code": code, "message": message}})

    def is_local(self):
        """Other websites must not reach a service on this computer, not even through a borrowed host name."""
        host, origin = self.headers.get("Host", ""), self.headers.get("Origin")
        if urllib.parse.urlsplit(f"//{host}").hostname in ("localhost", "127.0.0.1") and origin in (None, f"http://{host}"): return True
        self.refuse(403, "not-found", "This service only answers the app on the same computer.")
        return False

    def find(self):
        """(job, file name or '') for /api/reader/jobs/<id>[/<file>]"""
        job_id, _, name = self.path.removeprefix("/api/reader/jobs/").partition("/")
        job = self.jobs.get(job_id)
        if not job: self.refuse(404, "not-found", "This reading job does not exist any more.")
        return job, name

    def do_POST(self):
        if not self.is_local(): return
        url = urllib.parse.urlsplit(self.path)
        if url.path != "/api/reader/jobs": return self.refuse(404, "not-found", "There is nothing here.")
        kind, size = self.headers.get("Content-Type", ""), int(self.headers.get("Content-Length", 0))
        if kind not in ACCEPTS: return self.refuse(415, "unsupported-file", "This is not a PDF or a picture of a page.")
        if size > (MAX_BOOK_MEGABYTES if "find=songs" in url.query else MAX_MEGABYTES) * 1e6: return self.refuse(413, "too-large", f"This file is larger than {MAX_MEGABYTES} MB.")
        damaged = not self.rfile.read(size).startswith(ACCEPTS[kind])
        asked = urllib.parse.parse_qs(url.query)
        name = asked.get("fileName", ["score.pdf"])[0]
        job = dict(contractVersion=VERSION, id=secrets.token_urlsafe(16), fileName=name, state="waiting")
        self.jobs[job["id"]] = job
        if asked.get("find") == ["songs"]: self.books.add(job["id"])
        self.answer(202, job)
        if damaged: job.update(state="failed", problem=dict(code="damaged", message="This file is damaged and cannot be opened."))

    def do_GET(self):
        if not self.path.startswith("/api/"): return super().do_GET()
        if not self.is_local(): return
        if self.path == "/api/reader":
            return self.answer(200, dict(contractVersion=BOOKS, reader=dict(name="stand-in", version="0"), accepts=list(ACCEPTS), maxMegabytes=MAX_MEGABYTES, maxBookMegabytes=MAX_BOOK_MEGABYTES))
        job, name = self.find()
        if not job: return
        if not name:
            self.answer(200, job)
            if job["state"] in ("waiting", "reading"):  # one page further each time someone asks
                page = job.get("page", self.at.get(job["id"], 0)) + 1
                if page > PAGES: job.update(state="done"); job.pop("page", None); job.pop("search", None)
                else: job.update(state="reading", page=page, pageCount=PAGES)
                if job["id"] in self.books and page <= PAGES: self.search(job, page)
        elif job["state"] == "done" and name == "songs.json" and job["id"] in self.books: self.answer(200, SONGS.read_bytes())
        elif job["state"] == "done" and job["id"] not in self.books and name in ("score.musicxml", "reading.json"):
            self.answer(200, (SAMPLE / name).read_bytes(), "application/json" if name.endswith("json") else "application/vnd.recordare.musicxml+xml")
        else: self.refuse(404, "not-found", "This file is not ready.")

    def search(self, job, page):
        """What a job for a songbook says instead of a page."""
        job.update(contractVersion=SEARCHING, pageCount=12, search=(dict(step="music", done=.1, at=4, of=12), dict(step="contents", done=.4, at=2, of=2, scanned=True),
                                                                    dict(step="match", done=.7, at=1, of=3, scanned=True, songs=3))[page - 1])
        self.at[job["id"]] = job.pop("page")

    def do_DELETE(self):
        if not self.is_local(): return
        job, _ = self.find()
        if job: del self.jobs[job["id"]]; self.answer(204)


def serve(port=8765, pages="."):
    return http.server.ThreadingHTTPServer(("127.0.0.1", port), lambda *a: Handler(*a, directory=pages))


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"Stand-in reader on http://localhost:{port}")
    serve(port, sys.argv[2] if len(sys.argv) > 2 else ".").serve_forever()
