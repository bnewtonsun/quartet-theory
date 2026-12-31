"""The service between the Claude app and the page, with threads that stand in for both."""
import io, json, sys, threading, time, zipfile

import pytest

import service


def send(assistant, path, body):
    data = json.dumps(body).encode()
    return assistant.answer("POST", f"/api/assistant/{path}", len(data), io.BytesIO(data))


def poll(assistant, page="one"): return assistant.answer("GET", f"/api/assistant/requests?page={page}", None, None)


def ask(assistant, out, tool="get_song"):
    def run():
        try: out.append(send(assistant, "requests", dict(tool=tool, arguments={})))
        except service.Problem as e: out.append(e)
    thread = threading.Thread(target=run)
    thread.start()
    return thread


def test_a_request_reaches_the_page_and_its_answer_comes_back():
    assistant, out = service.Assistant(hold=5, patience=5), []
    thread = ask(assistant, out)
    status, request = poll(assistant)
    assert (status, request["tool"]) == (200, "get_song")
    assert send(assistant, f"requests/{request['id']}", dict(text="A song")) == (204, None)
    thread.join(5)
    assert out == [(200, dict(text="A song"))]


def test_without_a_page_the_assistant_is_told_at_once():
    with pytest.raises(service.Problem) as e: send(service.Assistant(grace=.05), "requests", dict(tool="get_song"))
    assert (e.value.status, e.value.code) == (503, "no-page")


def test_a_request_that_nobody_took_is_never_carried_out_later():
    assistant, out = service.Assistant(hold=.05, patience=.2, grace=5), []
    assert poll(assistant) == (204, None)
    ask(assistant, out, "change_song").join(5)
    assert out[0].status == 503
    assert poll(assistant) == (204, None)


def test_a_page_that_takes_too_long_leaves_the_outcome_open():
    assistant, out = service.Assistant(hold=1, patience=.3), []
    thread = ask(assistant, out, "change_song")
    _, request = poll(assistant)
    thread.join(5)
    assert out[0].status == 504 and "may still have been made" in str(out[0])
    with pytest.raises(service.Problem) as e: send(assistant, f"requests/{request['id']}", dict(text="late"))
    assert e.value.status == 404


def test_the_newest_page_answers():
    assistant, old = service.Assistant(hold=5, patience=5), []
    def first():
        try: old.append(poll(assistant, "old"))
        except service.Problem as e: old.append(e.status)
    waiting = threading.Thread(target=first)
    waiting.start()
    while not assistant.asking: time.sleep(.01)
    out = []
    new = threading.Thread(target=lambda: out.append(poll(assistant, "new")))
    new.start()
    waiting.join(5)
    assert old == [410]
    thread = ask(assistant, [])
    new.join(5)
    send(assistant, f"requests/{out[0][1]['id']}", dict(text="x"))
    thread.join(5)


@pytest.mark.parametrize("path, body, status", [("requests", [1], 422), ("requests", dict(tool=3), 422), ("requests/none", {}, 404), ("other", {}, 404)])
def test_what_makes_no_sense_is_refused(path, body, status):
    with pytest.raises(service.Problem) as e: send(service.Assistant(), path, body)
    assert e.value.status == status


def test_the_tools_are_complete():
    status, listed = service.Assistant().answer("GET", "/api/assistant/tools", None, None)
    assert status == 200 and len({t["name"] for t in listed["tools"]}) == len(listed["tools"])
    for tool in listed["tools"]: assert tool["description"] and tool["inputSchema"]["type"] == "object" and "readOnlyHint" in tool["annotations"]


@pytest.mark.parametrize("name, found", [("Claude", "installed"), ("", "missing"), ("Another program", "missing")])
def test_the_claude_app_is_found_by_the_links_it_opens(name, found):
    assert service.claude_app.look(lambda protocol: name, windows=True) == found


def test_a_fault_while_looking_is_not_an_answer():
    def broken(protocol): raise OSError
    assert service.claude_app.look(broken, windows=True) == "unknown"


def test_the_claude_app_is_found_on_a_mac(tmp_path):
    assert service.claude_app.look_on_a_mac([tmp_path]) == "missing"
    (tmp_path / "Claude.app").mkdir()
    assert service.claude_app.look_on_a_mac([tmp_path / "none", tmp_path]) == "installed"


def test_the_plugin_starts_the_python_that_runs_the_app():
    status, data, _ = service.Assistant().answer("GET", "/api/assistant/plugin", None, None)
    packed = zipfile.ZipFile(io.BytesIO(data))
    assert status == 200 and json.loads(packed.read(".claude-plugin/plugin.json"))["name"] == "quartet-theory"
    server = json.loads(packed.read(".mcp.json"))["mcpServers"]["quartet-theory"]
    assert server["command"] == sys.executable and server["args"][-1].removeprefix("${CLAUDE_PLUGIN_ROOT}/") in packed.namelist()


def test_the_store_version_is_started_by_a_name_that_outlasts_updates():
    python, local = service.plugin.python, r"C:\Users\A B\AppData\Local"
    assert python(r"C:\Program Files\WindowsApps\QuartetTheory_1.24.0.0_x64__abc\python\python.exe", local) == local + r"\Microsoft\WindowsApps\quartet-theory-claude.exe"
    own = local + r"\Programs\Barbershop Chords\python\python.exe"
    assert python(own, local) == own


# The files of a person

def files(assistant, method, name, body=b"", /, **asked):
    import urllib.parse
    return assistant.answer(method, f"/api/assistant/{name}?{urllib.parse.urlencode(asked)}", len(body), io.BytesIO(body))


SONG = b"PK\3\4 a song"


def test_only_music_is_shown_and_read(tmp_path):
    for name in ("B side.pdf", "a tune.PDF", "a tune.barbershop", "taxes.docx", "key.txt", ".hidden.pdf", "~x.pdf"): (tmp_path / name).write_bytes(b"%PDF")
    (tmp_path / "Tags").mkdir()
    status, found = files(service.Assistant(), "GET", "folder", path=str(tmp_path))
    assert (status, found["folders"]) == (200, ["Tags"])
    assert found["files"] == [dict(name="a tune.barbershop"), dict(name="a tune.PDF", song="a tune.barbershop"), dict(name="B side.pdf")]
    status, data, about = files(service.Assistant(), "GET", "file", path=str(tmp_path / "B side.pdf"))
    assert (data, about["X-Name"], about["X-Folder"]) == (b"%PDF", "B side.pdf", str(tmp_path))
    for path in ("key.txt", "none.pdf", "Tags"):
        with pytest.raises(service.Problem) as e: files(service.Assistant(), "GET", "file", path=str(tmp_path / path))
        assert e.value.status == 422


@pytest.mark.parametrize("path", [r"\\elsewhere\share", "//elsewhere/share", "\\/elsewhere/x", "a\0b", "/no/such/folder"])
def test_other_computers_and_missing_folders_are_refused(path):
    for method, name in (("GET", "folder"), ("GET", "file")):
        with pytest.raises(service.Problem) as e: files(service.Assistant(), method, name, path=path if name == "folder" else path + "/x.pdf")
        assert e.value.status == 422


def test_no_file_is_replaced_that_has_changed(tmp_path):
    a, where = service.Assistant(), dict(folder=str(tmp_path), name="Tag.barbershop")
    _, first = files(a, "POST", "file", SONG, **where)
    assert (first["name"], (tmp_path / "Tag.barbershop").read_bytes()) == ("Tag.barbershop", SONG)
    _, other = files(a, "POST", "file", SONG + b"2", **where)
    assert other["name"] == "Tag (2).barbershop" and (tmp_path / "Tag.barbershop").read_bytes() == SONG
    _, same = files(a, "POST", "file", SONG + b"3", **where, replaces=first["sha256"])
    assert same["name"] == "Tag.barbershop" and (tmp_path / "Tag.barbershop").read_bytes() == SONG + b"3"
    _, late = files(a, "POST", "file", SONG + b"4", **where, replaces=first["sha256"])
    assert late["name"] == "Tag (3).barbershop"
    assert len(list(tmp_path.iterdir())) == 3, "nothing is left behind"


def test_a_song_file_stays_in_its_folder(tmp_path):
    _, made = files(service.Assistant(), "POST", "file", SONG, folder=str(tmp_path), name="../../a:b.barbershop")
    assert made["folder"] == str(tmp_path) and [p.name for p in tmp_path.iterdir()] == [made["name"]]
    with pytest.raises(service.Problem): files(service.Assistant(), "POST", "file", b"MZ program", folder=str(tmp_path), name="x")
