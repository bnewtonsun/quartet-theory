"""Checks a running reader service against the contract. Usage: check_service.py <address> <PDF to read> [minutes to wait]"""
import http.client, json, pathlib, sys, tempfile, time, urllib.parse

from validate import check_reading, load, read_score, schema_problems

PDF = {"Content-Type": "application/pdf"}


def check_service(address, pdf, minutes=30, pause=1.0):
    where, bad = urllib.parse.urlsplit(address), []

    def ask(method, path, body=None, headers=None):
        connection = http.client.HTTPConnection(where.hostname, where.port or 80, timeout=60)
        try:
            connection.request(method, path, body, headers or {})
            answer = connection.getresponse()
            return answer.status, answer.read()
        finally: connection.close()

    def expect(what, answer, status, schema=None):
        """Report a wrong status or a malformed body, and return the body."""
        if answer[0] != status: bad.append(f"{what}: answered {answer[0]}, not {status}"); return {}
        try: data = json.loads(answer[1])
        except ValueError: bad.append(f"{what}: did not answer with JSON"); return {}
        # A refusal holds only the problem, so it is checked as the end of a failed job.
        whole = data if schema else {**data, "contractVersion": "0.8", "id": "x" * 22, "fileName": "", "state": "failed"}
        bad.extend(f"{what}: {p}" for p in schema_problems(schema or "job", whole))
        return data

    about = expect("description", ask("GET", "/api/reader"), 200, "reader-service")
    expect("a text file", ask("POST", "/api/reader/jobs?fileName=notes.txt", b"hello", {"Content-Type": "text/plain"}), 415)
    expect("another website", ask("POST", "/api/reader/jobs?fileName=a.pdf", b"%PDF-", {**PDF, "Origin": "https://example.com"}), 403)
    expect("a borrowed host name", ask("GET", "/api/reader", headers={"Host": "example.com"}), 403)
    expect("an unknown job", ask("GET", "/api/reader/jobs/" + "x" * 22), 404)

    def run(what, body, name, **more):
        job = expect(what, ask("POST", "/api/reader/jobs?" + urllib.parse.urlencode({"fileName": name, **more}), body, PDF), 202, "job")
        if "id" not in job: return "", job
        path, deadline = f"/api/reader/jobs/{job['id']}", time.monotonic() + minutes * 60
        while job.get("state") in ("waiting", "reading") and time.monotonic() < deadline:
            time.sleep(pause)
            job = expect(what, ask("GET", path), 200, "job")
        return path, job

    path, job = run("a damaged file", b"not a PDF", "damaged.pdf")
    if job.get("state") != "failed": bad.append(f"a damaged file: ended as {job.get('state')}, not failed")
    if "maxBookMegabytes" in about:
        path, job = run("a songbook", pathlib.Path(pdf).read_bytes(), "book.pdf", find="songs")
        if job.get("state") != "done": bad.append(f"a songbook: ended as {job.get('state')}")
        else:
            found = expect("the songs", ask("GET", f"{path}/songs.json"), 200, "songs")
            bad += [f"the songs: {s['title']} ends before it starts, or after the book" for s in found.get("songs", []) if not s["first"] <= s["last"] <= found["pageCount"]]
            expect("the notes of a songbook", ask("GET", f"{path}/score.musicxml"), 404)
            ask("DELETE", path)
    path, job = run("the PDF", pathlib.Path(pdf).read_bytes(), "Tëst & tag.pdf")
    if job.get("fileName") != "Tëst & tag.pdf": bad.append("the PDF: its name was changed")
    if job.get("state") != "done": return bad + [f"the PDF: ended as {job.get('state')}: {job.get('problem', {}).get('message', 'it took too long')}"]
    with tempfile.TemporaryDirectory() as tmp:
        folder = pathlib.Path(tmp)
        for name in ("score.musicxml", "reading.json"):
            status, data = ask("GET", f"{path}/{name}")
            if status != 200: return bad + [f"{name}: answered {status}, not 200"]
            (folder / name).write_bytes(data)
        problems, docs = load(folder, ["reading"])
        bad += problems or check_reading(docs["reading"], *read_score(folder / "score.musicxml"))
    if ask("DELETE", path)[0] != 204: bad.append("delete: did not answer 204")
    expect("a deleted job", ask("GET", path), 404)
    return bad


if __name__ == "__main__":
    problems = check_service(sys.argv[1], sys.argv[2], *(float(m) for m in sys.argv[3:4]))
    print("\n".join("FAIL " + p for p in problems) or "OK: the service follows the contract")
    sys.exit(bool(problems))
