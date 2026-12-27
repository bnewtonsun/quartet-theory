"""Passes what an assistant asks for on to the page that shows the song, and the page's answer back.
The rules are in contract/README.md under "Assistant service". This holds no music logic and reads no songs."""
import collections, importlib.util, json, pathlib, secrets, threading, time, urllib.parse


def _beside(name):
    """Loaded by its path, because other parts of the app have modules with the same names."""
    spec = importlib.util.spec_from_file_location(f"assistant_{name}", pathlib.Path(__file__).with_name(f"{name}.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


claude_app, files = _beside("claude_app"), _beside("files")

TOOLS = pathlib.Path(__file__).resolve().parent.parent / "contract/assistant-tools.json"
MAX_BYTES = 8 * 10**6
NO_PAGE = "Quartet Theory is starting or has no window open. Ask the person to open it, with the song."


class Problem(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code = status, code


class Request:
    def __init__(self, tool, arguments):
        self.id, self.tool, self.arguments = secrets.token_urlsafe(16), tool, arguments
        self.taken, self.answer = False, None


class Assistant:
    """`hold` is how long the page's question for work stays open, `patience` how long a request may take, and `grace` how long
    the page may take to ask again. All in seconds."""

    def __init__(self, hold=25, patience=90, grace=5):
        self.hold, self.patience, self.grace = hold, patience, grace
        self.news = threading.Condition()
        self.requests, self.waiting = {}, collections.deque()
        self.pages, self.page = set(), None  # every page that has asked, and the newest, which is the one that answers
        self.asking, self.seen = 0, float("-inf")  # how many questions of that page are open, and when the last one ended

    def answer(self, method, path, size, stream):
        """(status, JSON or None), and for a file (200, its bytes, its headers)"""
        url = urllib.parse.urlsplit(path)
        name = url.path.removeprefix("/api/assistant").strip("/")
        if method == "GET" and name == "tools": return 200, json.loads(TOOLS.read_text(encoding="utf-8"))
        if method == "GET" and name == "claude": return 200, dict(claude=claude_app.look())
        if method == "POST" and name == "claude":
            self.read(size, stream)
            return self.hand_over()
        if name in ("folder", "file"): return self.music(method, name, {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}, size, stream)
        if method == "GET" and name == "requests": return self.next(urllib.parse.parse_qs(url.query).get("page", [""])[0])
        if method == "POST" and name == "requests":
            body = self.read(size, stream)
            tool, arguments = body.get("tool"), body.get("arguments", {})
            if not isinstance(tool, str) or not isinstance(arguments, dict): raise Problem(422, "not-understood", "A request needs a tool and its arguments.")
            return 200, self.ask(tool, arguments)
        if method == "POST" and name.startswith("requests/"):
            self.finish(name.removeprefix("requests/"), self.read(size, stream))
            return 204, None
        raise Problem(404, "not-found", "There is nothing here.")

    def music(self, method, name, asked, size, stream):
        try:
            if method == "GET" and name == "folder": return 200, files.listing(asked.get("path", ""))
            if method == "GET":
                path, data = files.read(asked.get("path", ""))
                return 200, data, {"X-Folder": str(path.parent), "X-Name": path.name, "X-Sha256": files.sha256(data)}
            if name == "file": return 200, files.write(asked.get("folder", ""), asked.get("name", ""), self.body(size, stream, files.MAX_BYTES), asked.get("replaces", ""))
        except files.Refusal as e: raise Problem(422, "not-possible", str(e)) from None
        raise Problem(404, "not-found", "There is nothing here.")

    def hand_over(self):
        if claude_app.look() != "opens": raise Problem(409, "no-claude", "Windows doesn't open extensions with the Claude app here.")
        try: claude_app.hand_over()
        except OSError as e: raise Problem(500, "not-opened", "The extension could not be opened in the Claude app.") from e
        return 204, None

    @staticmethod
    def body(size, stream, most):
        if size is None or size > most: raise Problem(413, "too-large", "This is too large.")
        data = bytearray()
        while len(data) < size and (piece := stream.read(size - len(data))): data += piece
        if len(data) < size: raise Problem(422, "not-understood", "This did not arrive whole.")
        return bytes(data)

    def read(self, size, stream):
        try: body = json.loads(self.body(size, stream, MAX_BYTES))
        except ValueError: body = None
        if not isinstance(body, dict): raise Problem(422, "not-understood", "This is not a JSON object.")
        return body

    def next(self, page):
        """The next request for this page, or 204 after a while."""
        if not page: raise Problem(422, "not-understood", "The page has to give a name.")
        with self.news:
            if page not in self.pages:
                self.pages.add(page)
                self.page, self.asking = page, 0
                self.news.notify_all()  # an older page stops
            if page == self.page: self.asking += 1
            self.news.notify_all()
            try:
                self.news.wait_for(lambda: self.page != page or self.waiting, self.hold)
                if self.page != page: raise Problem(410, "replaced", "A newer window of the app answers now.")
                if not self.waiting: return 204, None
                request = self.waiting.popleft()
                request.taken = True
                return 200, dict(id=request.id, tool=request.tool, arguments=request.arguments)
            finally:
                if page == self.page: self.asking, self.seen = self.asking - 1, time.monotonic()

    def ask(self, tool, arguments):
        """Waits for the page's answer. A request that nobody took in time is dropped, so that nothing happens unexpectedly later."""
        with self.news:
            busy = any(r.taken for r in self.requests.values())
            if not busy and time.monotonic() - self.seen > self.grace and not self.news.wait_for(lambda: self.asking, self.grace): raise Problem(503, "no-page", NO_PAGE)
            request = Request(tool, arguments)
            self.requests[request.id] = request
            self.waiting.append(request)
            self.news.notify_all()
            try: self.news.wait_for(lambda: request.answer is not None, self.patience)
            finally:
                del self.requests[request.id]
                if not request.taken: self.waiting.remove(request)
            if request.answer is not None: return request.answer
        if request.taken: raise Problem(504, "no-answer", "Quartet Theory took too long. If this was a change, it may still have been made, so read the song again before you repeat it.")
        raise Problem(503, "no-page", NO_PAGE)

    def finish(self, request_id, answer):
        with self.news:
            request = self.requests.get(request_id)
            if not request: raise Problem(404, "not-found", "Nobody waits for this answer any more.")
            request.answer = answer
            self.news.notify_all()
