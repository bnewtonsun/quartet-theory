"""The service, with a quick stand-in for the reading itself."""
import http.client, json, os, pathlib, socket, subprocess, sys, threading, time

import pytest

HERE = pathlib.Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent / "contract")]

import service
from check_service import check_service

STAND_IN = """
import json, pathlib, shutil, sys, time
_, sample, _, name, source, folder = sys.argv
text = pathlib.Path(source).read_bytes()
if b"crash" in text: sys.exit(3)
if b"locked" in text: print(json.dumps(dict(problem=dict(code="locked", message="This PDF needs a password.")))); sys.exit(1)
print("a stray line from a library")
print(json.dumps(dict(page=1, pageCount=2)), flush=True)
if b"slow" in text: time.sleep(60)
for f in ("score.musicxml", "reading.json"): shutil.copy(pathlib.Path(sample) / f, folder)
"""
BOOK_STAND_IN = """
import json, pathlib, shutil, sys, time
print(json.dumps(dict(pageCount=12, search=dict(step="contents", done=.4, at=1, of=2, scanned=True))), flush=True)
if b"slow" in pathlib.Path(sys.argv[-2]).read_bytes(): time.sleep(60)
shutil.copy(sys.argv[1], pathlib.Path(sys.argv[-1]) / "songs.json")
"""


@pytest.fixture
def running(tmp_path):
    (tmp_path / "read.py").write_text(STAND_IN)
    (tmp_path / "songbook.py").write_text(BOOK_STAND_IN)
    pages = tmp_path / "pages"
    (pages / "assets").mkdir(parents=True)
    (pages / "index.html").write_text("<p>the app")
    (pages / "app.js").write_text("1")
    (tmp_path / "secret.txt").write_text("secret")
    server = service.serve(tmp_path / "jobs", pages, 0, command=(sys.executable, str(tmp_path / "read.py"), str(HERE.parent / "contract/sample")),
                           book_command=(sys.executable, str(tmp_path / "songbook.py"), str(HERE.parent / "contract/sample-songs.json")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()
    server.server_close()


def ask(server, method, path, body=None, **headers):
    c = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=20)
    try:
        c.request(method, path, body, headers)
        r = c.getresponse()
        return r.status, r.read(), r.headers
    finally: c.close()


def post(server, body): return json.loads(ask(server, "POST", "/api/reader/jobs?fileName=a.pdf", b"%PDF-1.4 " + body, **{"Content-Type": "application/pdf"})[1])


def until(server, job, *states):
    for _ in range(200):
        now = json.loads(ask(server, "GET", f"/api/reader/jobs/{job['id']}")[1])
        if now["state"] in states: return now
        time.sleep(.05)
    raise AssertionError(now)


def test_the_service_follows_the_contract(running, tmp_path):
    (tmp_path / "tag.pdf").write_bytes(b"%PDF-1.4")
    assert check_service(f"http://127.0.0.1:{running.server_port}", tmp_path / "tag.pdf", pause=.05) == []


def test_it_names_the_same_version_as_the_files():
    import read, score
    assert (service.CONTRACT, service.NAME, service.VERSION) == (score.CONTRACT, read.NAME, read.VERSION)


@pytest.mark.parametrize("path", ["/", "/app.js", "/api/reader"])
@pytest.mark.parametrize("headers", [{"Host": "example.com"}, {"Host": "localhost:1"}, {"Origin": "null"}, {"Origin": "http://localhost:1"}])
def test_other_websites_are_refused_everywhere(running, path, headers):
    assert ask(running, "GET", path, **headers)[0] == 403


def test_the_app_itself_is_served_and_nothing_beside_it(running):
    port = running.server_port
    assert ask(running, "GET", "/", Host=f"localhost:{port}", Origin=f"http://localhost:{port}")[:2] == (200, b"<p>the app")
    assert ask(running, "GET", "/app.js")[2]["Content-Type"] == "text/javascript"
    assert [ask(running, "GET", p)[0] for p in ("/../secret.txt", "/%2e%2e/secret.txt", "/assets/")] == [404] * 3


def test_a_file_that_is_too_large_is_refused_with_a_reason(running):
    status, body, _ = ask(running, "POST", "/api/reader/jobs", b"%PDF" + bytes(51 * 10**6), **{"Content-Type": "application/pdf"})
    assert (status, json.loads(body)["problem"]["code"]) == (413, "too-large")


def test_a_book_may_be_larger_and_has_to_be_a_pdf(running):
    job = json.loads(ask(running, "POST", "/api/reader/jobs?find=songs", b"%PDF" + bytes(51 * 10**6), **{"Content-Type": "application/pdf"})[1])
    assert until(running, job, "done") and running.reader.pace is None  # looking for songs says nothing about how long a page takes to read
    assert ask(running, "GET", f"/api/reader/jobs/{job['id']}/reading.json")[0] == 404
    assert ask(running, "POST", "/api/reader/jobs?find=songs", b"\x89PNG", **{"Content-Type": "image/png"})[0] == 415


def test_a_search_says_what_it_is_doing_until_it_ends(running):
    find = lambda body: json.loads(ask(running, "POST", "/api/reader/jobs?find=songs", b"%PDF " + body, **{"Content-Type": "application/pdf"})[1])
    job = find(b"slow")
    now = until(running, job, "reading")
    assert now["search"] == dict(step="contents", done=.4, at=1, of=2, scanned=True) and "page" not in now and now["contractVersion"] == "0.26"
    ask(running, "DELETE", f"/api/reader/jobs/{job['id']}")
    assert "search" not in until(running, find(b"quick"), "done")


@pytest.mark.parametrize("body, code", [(b"crash", "internal"), (b"locked", "locked")])
def test_a_failed_reading_says_why(running, body, code):
    assert until(running, post(running, body), "failed")["problem"]["code"] == code


def test_deleting_a_job_stops_it_and_removes_the_file(running, tmp_path):
    job = until(running, post(running, b"slow"), "reading")
    assert (job["page"], job["pageCount"]) == (1, 2)
    assert ask(running, "DELETE", f"/api/reader/jobs/{job['id']}")[0] == 204
    assert until(running, post(running, b"next"), "done")
    assert not (tmp_path / "jobs" / job["id"]).exists()


def test_a_long_queue_is_refused(running):
    for _ in range(service.MAX_WAITING): post(running, b"slow")
    assert post(running, b"one more")["problem"]["code"] == "busy"


def test_a_job_nobody_asks_about_is_removed(running, monkeypatch):
    job = until(running, post(running, b"x"), "done")
    monkeypatch.setattr(service, "KEEP_SECONDS", -1)
    sleeps = iter([None])
    monkeypatch.setattr(service.time, "sleep", lambda s: next(sleeps))
    with pytest.raises(StopIteration): running.reader.tidy()
    assert ask(running, "GET", f"/api/reader/jobs/{job['id']}")[0] == 404


def test_an_upload_that_breaks_off_leaves_nothing(running, tmp_path):
    with socket.create_connection(("127.0.0.1", running.server_port)) as s:
        s.sendall(f"POST /api/reader/jobs HTTP/1.1\r\nHost: localhost:{running.server_port}\r\nContent-Type: application/pdf\r\nContent-Length: 999\r\n\r\n%PDF".encode())
    time.sleep(.3)
    assert list((tmp_path / "jobs").iterdir()) == []


def test_starting_twice_finds_the_first_one(running):
    assert service.is_running(running.server_port)
    with pytest.raises(OSError): service.serve(HERE / "never-made", port=running.server_port)
    assert not (HERE / "never-made").exists()


def test_the_windows_list_has_the_versions_the_reader_asks_for():
    asked = [l.replace("[cpu]", "") for l in (HERE / "requirements.txt").read_text().split("# tests")[0].split() if "==" in l]
    lock = (HERE / "windows/requirements.lock").read_text()
    assert asked and [a for a in asked if a + " " not in lock] == []


def test_it_ends_with_the_program_that_started_it(tmp_path):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "BARBERSHOP_DATA": str(tmp_path)}
    process = subprocess.Popen([sys.executable, str(HERE / "service.py"), "--port", str(port), "--tied"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)
    assert b"running" in process.stdout.readline()
    assert process.poll() is None
    process.stdin.close()
    assert process.wait(10) == 0


def test_large_files_and_many_requests_share_one_connection(running, tmp_path):
    """Programs inside the Claude app lost the end of large answers when each connection was closed right after its answer."""
    big = bytes(range(256)) * 12000  # 3 MB, like a page's program or a sung track
    (tmp_path / "pages/assets/big.js").write_bytes(big)
    c = http.client.HTTPConnection("127.0.0.1", running.server_port, timeout=20)
    try:
        c.connect()
        line = c.sock
        for path in ["/assets/big.js", "/api/reader", "/nothing-here.js", "/assets/big.js"] * 3:
            c.request("GET", path)
            r = c.getresponse()
            data = r.read()
            assert r.version == 11 and (path != "/assets/big.js" or data == big)
            if path == "/nothing-here.js": c.connect(); line = c.sock  # an error page of Python's own closes the connection, and says so
            assert c.sock is line
    finally: c.close()


def test_what_a_refused_request_left_unread_is_not_the_next_request(running):
    trick = b"GET /secret HTTP/1.1\r\nHost: evil.example\r\n\r\n" * 50000
    c = http.client.HTTPConnection("127.0.0.1", running.server_port, timeout=20)
    try:
        for path, method in (("/nowhere", "POST"), ("/api/reader/jobs/none", "DELETE"), ("/api/reader", "GET"), ("/api/reader/jobs", "POST")):
            c.request(method, path, trick)
            c.getresponse().read()
            c.request("GET", "/api/reader")
            assert json.loads(c.getresponse().read())["reader"]["name"] == service.NAME
    finally: c.close()


def test_small_answers_do_not_wait_for_each_other(running):
    c = http.client.HTTPConnection("127.0.0.1", running.server_port, timeout=20)
    try:
        began = time.monotonic()
        for _ in range(50):
            c.request("GET", "/api/reader")
            c.getresponse().read()
        assert time.monotonic() - began < 1.5  # 40 ms and more each when the second part of an answer waits
    finally: c.close()


def test_many_connections_at_once(running):
    answers = []
    def one(): answers.append(ask(running, "GET", "/api/reader")[0])
    threads = [threading.Thread(target=one) for _ in range(60)]
    for t in threads: t.start()
    for t in threads: t.join()
    assert answers == [200] * 60
