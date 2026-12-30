"""Send a song, run the script in a stand-in for Synthesizer V, export made-up voices, and take the tracks back."""
import http.client
import importlib.util
import io
import json
import os
import socket
import subprocess
import sys
import threading
import time
import zipfile
from fractions import Fraction
from pathlib import Path

import pytest
from lupa import lua54

import learning_tracks
import service as vocals_service
from add_tracks import NAMES, validate
from song import clock
from test_add_tracks import EXAMPLE, sing, write

ROOT = Path(__file__).resolve().parent.parent
ALL = "TLRB"


@pytest.fixture
def studio(tmp_path):
    """The service with a home of its own, whose clock and looks are in the test's hands."""
    program = tmp_path / "Studio/scripts"
    program.mkdir(parents=True)
    opened = []
    v = vocals_service.Vocals(tmp_path / "Barbershop", lambda: dict(found=True, version="2.3.1", scripts=program, problem=None), opened.append, pause=3600, installed_voices=lambda: [], remembered=lambda: [], own_voices=lambda: [])
    v.program, v.opened = program, opened
    return v


def ask(v, method, path, body=b""):
    status, answer, _ = v.answer(method, f"/api/vocals{path}", len(body), io.BytesIO(body))
    return answer


def send(v, title="Aura Lee"): return ask(v, "POST", f"/handoffs?title={title.replace(' ', '%20')}", EXAMPLE.read_bytes())


def export(v, voices=ALL, prefix="Aura Lee_", start=None, shift=0):
    song = json.loads((v.home / "song.json").read_text())
    seconds = clock(song["tempo"])
    start = 4 * 60 / song["tempo"][0]["bpm"] if start is None else start
    for p in song["parts"]:
        if p["voice"] in voices: write(v.exports / f"{prefix}{NAMES[p['voice']]}.wav", sing([{**n, "cents": n["cents"] + shift} for n in p["notes"]], seconds, start))


def settle(v):
    """What the watcher does over the next minute."""
    v.look(lambda: 0)
    ready = v.look(lambda: 60)
    if ready: v.take(*ready)
    return bool(ready)


def test_a_song_goes_out_and_its_tracks_come_back(studio, tmp_path, monkeypatch):
    assert ask(studio, "GET", "")["synthesizer"]["script"] == "missing"
    sent = send(studio)
    assert validate.schema_problems("handoff", sent) == [] and (sent["state"], sent["received"], sent["found"]) == ("waiting", False, [])
    assert (studio.program / "barbershop-sing.lua").read_bytes() == vocals_service.SCRIPT.read_bytes()
    assert ask(studio, "GET", "")["synthesizer"]["script"] == "installed"

    monkeypatch.delenv("USERPROFILE", raising=False)
    monkeypatch.setenv("HOME", str(tmp_path))
    lua = lua54.LuaRuntime()
    lua.execute((ROOT / "vocals/synthv/fake_host.lua").read_text())
    lua.execute((studio.program / "barbershop-sing.lua").read_text())
    lua.execute("main()")
    assert "Exports" in lua.globals().host.message
    about = ask(studio, "GET", "")
    assert about["synthesizer"]["script"] == "ready" and about["handoff"]["received"]
    assert validate.schema_problems("vocals-service", about) == []

    export(studio, "TL")
    assert not settle(studio) and ask(studio, "GET", f"/handoffs/{sent['id']}")["found"] == ["T", "L"]
    with pytest.raises(vocals_service.Problem): ask(studio, "GET", f"/handoffs/{sent['id']}/tracks")
    export(studio, "RB")
    assert settle(studio) and not settle(studio)
    done = ask(studio, "GET", f"/handoffs/{sent['id']}")
    assert validate.schema_problems("handoff", done) == [] and (done["state"], done["revision"]) == ("done", 1)
    assert ask(studio, "GET", f"/handoffs/{sent['id']}/tracks") == ["B.mp3", "L.mp3", "R.mp3", "T.mp3", "song.json", "tracks.json"]
    assert ask(studio, "GET", f"/handoffs/{sent['id']}/tracks/song.json") == (studio.home / "song.json").read_bytes()

    export(studio, "L", shift=5)  # one singer again
    assert settle(studio) and ask(studio, "GET", f"/handoffs/{sent['id']}")["revision"] == 2
    # Closing the app forgets nothing, and mixes nothing twice.
    again = vocals_service.Vocals(studio.home, studio.find_studio, pause=3600)
    assert ask(again, "GET", "")["handoff"]["revision"] == 2 and not settle(again)


def test_only_new_and_finished_files_count(studio):
    studio.set_up()
    (studio.exports / "Old_Tenor.wav").write_bytes(bytes(5000))
    os.utime(studio.exports / "Old_Tenor.wav", (time.time() - 100,) * 2)
    send(studio, "Lead me, Tenor Bass")
    for v in "TLRB": (studio.exports / f"Lead me, Tenor Bass_{NAMES[v]}.wav").write_bytes(bytes(5000))
    for mixed in ("_Master", ""): (studio.exports / f"Lead me, Tenor Bass{mixed}.wav").write_bytes(bytes(5000))
    files = studio.recordings(studio.handoff)
    assert {v: f[0].stem.split("_")[1] for v, f in files.items()} == {v: NAMES[v] for v in "TLRB"}  # the last name counts
    assert studio.look(lambda: 0) is None and studio.look(lambda: 2) is None
    with open(studio.exports / f"Lead me, Tenor Bass_Tenor.wav", "ab") as f: f.write(b"more")
    assert studio.look(lambda: 4) is None and studio.look(lambda: 6) is None and studio.look(lambda: 7.1)


def test_wrong_exports_are_explained_and_a_better_one_is_taken(studio):
    sent = send(studio)
    export(studio)
    good = (studio.exports / "Aura Lee_Tenor.wav").read_bytes()
    write(studio.exports / "Aura Lee_Tenor.wav", sing([], clock([dict(at="0", bpm=90)]), 1))
    settle(studio)
    failed = ask(studio, "GET", f"/handoffs/{sent['id']}")
    assert failed["state"] == "failed" and "Tenor is silent" in failed["problem"]["message"] and validate.schema_problems("handoff", failed) == []
    ask(studio, "POST", f"/handoffs/{sent['id']}/recordings?fileName=C%3A%5CMusic%5CAura%20Lee_Tenor.wav", good)
    settle(studio)
    assert ask(studio, "GET", f"/handoffs/{sent['id']}")["state"] == "done"
    with pytest.raises(vocals_service.Problem, match="in its name"): ask(studio, "POST", f"/handoffs/{sent['id']}/recordings?fileName=x.wav", good)


def test_a_newer_song_takes_the_place_of_the_last(studio):
    old = send(studio)
    export(studio)
    studio.look(lambda: 0)
    ready = studio.look(lambda: 60)
    new = send(studio, "Another")
    studio.take(*ready)  # it was about to be mixed
    assert ask(studio, "GET", "")["handoff"]["id"] == new["id"] and ask(studio, "GET", "")["handoff"]["state"] == "waiting"
    with pytest.raises(vocals_service.Problem, match="Another song"): ask(studio, "GET", f"/handoffs/{old['id']}")


def test_a_damaged_song_is_refused_and_the_last_one_stays(studio):
    kept = send(studio)
    with pytest.raises(vocals_service.Problem, match="could not be prepared"): ask(studio, "POST", "/handoffs?title=x", b"PK nothing")
    assert ask(studio, "GET", "")["handoff"]["id"] == kept["id"]
    assert sorted(f.name for f in studio.private.iterdir()) == ["handoff.json", "project.barbershop", "song.json"]


def test_a_script_in_a_folder_of_its_own_is_renewed_there(studio):
    (studio.program / "Mine").mkdir()
    (studio.program / "Mine/barbershop-sing.lua").write_text("old")
    assert studio.set_up()["synthesizer"]["script"] == "installed"
    assert [p.parent.name for p in studio.program.rglob("*.lua")] == ["Mine"]


def test_without_synthesizer_v_the_song_is_still_prepared(tmp_path):
    why = dict(code="missing", message="It was not found.")
    v = vocals_service.Vocals(tmp_path / "Barbershop", lambda: dict(found=False, version=None, scripts=None, problem=why), pause=3600)
    assert ask(v, "GET", "")["synthesizer"] == dict(found=False, script="missing", problem=why)
    assert send(v)["state"] == "waiting"


def test_each_song_opens_its_own_copy_of_the_starter(studio):
    send(studio)
    with pytest.raises(vocals_service.Problem): ask(studio, "POST", "/open/starter")
    studio.starter.write_text("four voices")
    ask(studio, "POST", "/open/starter")
    mine = studio.home / "Songs/Aura Lee.svp"
    assert studio.opened == [mine] and mine.read_text() == "four voices"
    mine.write_text("changed by hand")
    ask(studio, "POST", "/open/starter")
    assert mine.read_text() == "changed by hand"


def test_the_app_serves_both_services_and_refuses_other_websites(studio, tmp_path):
    spec = importlib.util.spec_from_file_location("serve", ROOT / "app/serve.py")
    serve = importlib.util.module_from_spec(spec)
    vocals_here = sys.modules.pop("service")  # the reader has a file of this name too
    try:
        spec.loader.exec_module(serve)
        server = serve.reader.serve(tmp_path / "jobs", None, 0, serve.handler_with(vocals_service, studio))
    finally: sys.modules["service"] = vocals_here
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def web(method, path, body=None, **headers):
        c = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=20)
        c.request(method, path, body, headers)
        r = c.getresponse()
        return r.status, r.read()

    assert web("GET", "/api/reader")[0] == 200
    assert web("GET", "/api/vocals", Origin="https://example.com")[0] == web("POST", "/api/vocals/set-up", Host="example.com")[0] == 403
    status, body = web("POST", "/api/vocals/handoffs?title=Aura%20Lee", EXAMPLE.read_bytes())
    assert status == 201 and json.loads(body)["title"] == "Aura Lee"
    assert web("POST", "/api/vocals/open/exports")[0] == 204 and studio.opened == [studio.exports]
    began = time.monotonic()
    assert web("POST", "/api/vocals/handoffs?title=x", b"x" * 3_000_000)[0] == 422 and web("POST", "/api/vocals/nothing", b"x" * 3_000_000)[0] == 404
    assert time.monotonic() - began < 10
    server.shutdown()
    server.server_close()


def test_the_learning_tracks_are_made_when_asked(studio, tmp_path, monkeypatch):
    def learn(project, title="Aura Lee"): return ask(studio, "POST", f"/learning?title={title.replace(' ', '%20')}&collection=My%20chorus", project)
    def finished(title="Aura%20Lee"):
        for _ in range(600):
            now = ask(studio, "GET", f"?title={title}")["learning"]
            if now["state"] != "making": return now
            time.sleep(.1)
    with pytest.raises(vocals_service.Problem, match="no singing yet"): learn(EXAMPLE.read_bytes())
    with pytest.raises(vocals_service.Problem, match="could not be read"): learn(b"PK nothing")
    sent = send(studio)
    export(studio)
    settle(studio)
    assert "learning" not in ask(studio, "GET", "?title=Aura%20Lee"), "nothing is made without being asked"

    def sung(without="", levels=()):
        out = io.BytesIO(EXAMPLE.read_bytes())
        with zipfile.ZipFile(out, "a") as z:
            for name in ask(studio, "GET", f"/handoffs/{sent['id']}/tracks"):
                data = (studio.tracks(sent["id"]) / name).read_bytes()
                if name == "tracks.json" and without:
                    said = json.loads(data)
                    del said["parts"][without]
                    data = json.dumps(said).encode()
                if name == "song.json" and levels:
                    song = json.loads(data)
                    for p, level in zip(song["parts"], levels): p["level"] = level
                    data = json.dumps(song).encode()
                z.writestr(f"vocals/tracks/{name}", data)
        return out.getvalue()
    with pytest.raises(vocals_service.Problem, match="no singing for Bass"): learn(sung(without="B"))

    used, mix = [], vocals_service.make_tracks
    monkeypatch.setattr(vocals_service, "make_tracks", lambda *a, **k: used.append((k["mixed"], k["pipe"] and k["pipe"].read_bytes()[:3], k["levels"])) or mix(*a, **k))
    began = learn(sung())
    assert began["state"] == "making" and not Path(began["folder"]).exists()
    with pytest.raises(vocals_service.Problem, match="still being made"): learn(sung(), "Other")
    done = finished()
    assert done == dict(state="done", folder=str(studio.learning / "Aura Lee"), count=17) and used == [(False, None, None)]
    assert len(list(Path(done["folder"]).iterdir())) == 17 and validate.schema_problems("vocals-service", ask(studio, "GET", "?title=Aura%20Lee")) == []

    # Made again: the ones before are kept
    first = {f.name: f.read_bytes() for f in Path(done["folder"]).iterdir()}
    (Path(done["folder"]) / "From Bob.mp3").write_bytes(b"mine")
    learn(sung())
    assert finished()["state"] == "done"
    aside = list((Path(done["folder"]) / "Earlier").iterdir())
    assert len(aside) == 1 and {f.name: f.read_bytes() for f in aside[0].iterdir()} == first and (Path(done["folder"]) / "From Bob.mp3").read_bytes() == b"mine"
    used.pop()

    # A song saved with its singing, on another day: the exports are gone and another song is with the synthesizer.
    project = sung(levels=(-5, 0, -3.5, -9))
    send(studio, "Another")
    for f in studio.exports.iterdir(): f.unlink()
    with_pipe = io.BytesIO(project)
    with zipfile.ZipFile(with_pipe, "a") as z: z.writestr("vocals/pitch-pipe.mp3", learning_tracks.ffmpeg("-f", "lavfi", "-i", "sine=466:duration=5", "-f", "mp3", "-"))
    learn(with_pipe.getvalue(), "Later: song.")
    later = finished("Later%3A%20song.")
    assert later["state"] == "done" and Path(later["folder"]).name == "Later song" and used == [(False, None, None), (True, b"ID3", dict(Tenor=-5, Lead=0, Baritone=-3.5, Bass=-9))]
    ask(studio, "POST", "/open/learning?title=Aura%20Lee")
    assert studio.opened == [studio.learning / "Aura Lee"]

    def fails(*a, **k): raise RuntimeError("The disk is full.")
    monkeypatch.setattr(vocals_service, "make_tracks", fails)
    learn(project)
    failed = finished()
    assert failed["state"] == "failed" and "The disk is full" in failed["problem"]
    assert validate.schema_problems("vocals-service", ask(studio, "GET", "?title=Aura%20Lee")) == [] and not list(studio.private.glob("learning-*"))


VOICE = lambda name: dict(name=name, language="english", languageOverride="", backendType="SVR3", version="201")
SAVED = dict(tracks=[dict(name=t, mainRef=dict(database=VOICE(v)), groups=[dict(database=VOICE(""))]) for t, v in (("Tenor", "Kevin 2"), ("Lead", "Kevin 2"), ("Bass", "Liam"))])


def test_the_app_writes_the_project_with_the_chosen_voices(studio):
    sent = send(studio)
    assert ask(studio, "GET", "")["voices"] == dict(known=[], chosen={}, installed=0, others=[])
    with pytest.raises(vocals_service.Problem, match="Choose a voice for Tenor"): ask(studio, "POST", "/open/song")
    with pytest.raises(vocals_service.Problem, match="not a Synthesizer V project"): ask(studio, "POST", "/voices/project", b"RIFF")
    with pytest.raises(vocals_service.Problem, match="No track"): ask(studio, "POST", "/voices/project", b'{"tracks": []}')
    about = ask(studio, "POST", "/voices/project", json.dumps(SAVED).encode())
    assert about["voices"] == dict(known=["Kevin 2", "Liam"], chosen=dict(T="Kevin 2", L="Kevin 2", B="Liam"), installed=0, others=[]) and validate.schema_problems("vocals-service", about) == []
    with pytest.raises(vocals_service.Problem, match="for Baritone first"): ask(studio, "POST", "/open/song")
    with pytest.raises(vocals_service.Problem, match="not known"): ask(studio, "POST", "/voices", b'{"R": "Nobody"}')
    ask(studio, "POST", "/voices", b'{"R": "Liam"}')
    assert not ask(studio, "GET", f"/handoffs/{sent['id']}")["received"]
    ask(studio, "POST", "/open/song")
    path = studio.home / "Songs/Aura Lee.svp"
    project = json.loads(path.read_text(encoding="utf-8"))
    assert studio.opened == [path] and {k: v["name"] for k, v in vocals_service.voices_in(project).items()} == dict(Tenor="Kevin 2", Lead="Kevin 2", Baritone="Liam", Bass="Liam")
    assert project["renderConfig"]["destination"] == str(studio.exports) and ask(studio, "GET", f"/handoffs/{sent['id']}")["received"]
    export(studio)
    assert settle(studio) and ask(studio, "GET", f"/handoffs/{sent['id']}")["state"] == "done"
    # Another start of the app remembers the voices, and opening the song again leaves changes by hand alone.
    again = vocals_service.Vocals(studio.home, studio.find_studio, studio.opened.append, pause=3600, installed_voices=lambda: [], remembered=lambda: [], own_voices=lambda: [])
    path.write_text(json.dumps({**project, "loopEnd": 7}))
    ask(again, "POST", "/open/song")
    assert json.loads(path.read_text())["loopEnd"] == 7
    ask(again, "POST", "/voices", b'{"B": "Kevin 2"}')  # a new project takes its place, and the changed one is kept
    ask(again, "POST", "/open/song")
    assert json.loads(path.read_text())["loopEnd"] == 0 and json.loads((path.parent / "Aura Lee (earlier 1).svp").read_text())["loopEnd"] == 7
    ask(again, "POST", "/voices", b'{"B": "Liam"}')
    ask(again, "POST", "/open/song")
    assert len(list(path.parent.iterdir())) == 2, "a project that nobody changed is simply replaced"


def from_an_older_version(v):
    """Makes the kept song file one that an older version of the app wrote: with other sounds. Returns the service after the update, and the song file as it should be."""
    path = v.private / "song.json"
    right, old = path.read_bytes(), json.loads(path.read_text(encoding="utf-8"))
    for p in old["parts"]:
        for n in p["notes"]:
            if n.get("phonemes"): n["phonemes"] = [dict(symbol="d"), dict(symbol="iy")]
    for place in (path, v.home / "song.json"): place.write_text(json.dumps(old), encoding="utf-8")
    kept = json.loads((v.private / "handoff.json").read_text(encoding="utf-8"))
    (v.private / "handoff.json").write_text(json.dumps({**kept, "contractVersion": "0.18", "code": vocals_service.song_code(path.read_bytes())}), encoding="utf-8")
    return vocals_service.Vocals(v.home, v.find_studio, v.opener, pause=3600, installed_voices=lambda: [], remembered=lambda: [], own_voices=lambda: []), right


def test_a_song_that_an_older_version_prepared_is_sung_by_the_rules_of_this_one(studio, monkeypatch):
    sent = send(studio)
    ask(studio, "POST", "/voices/project", json.dumps(SAVED).encode())
    ask(studio, "POST", "/voices", b'{"R": "Liam"}')
    again, right = from_an_older_version(studio)
    sung = []
    monkeypatch.setattr(vocals_service, "plugin_ready", lambda: True)
    monkeypatch.setattr(vocals_service, "sing_all", lambda project, *_: sung.append(project) or ({}, {}))
    ask(again, "POST", f"/handoffs/{sent['id']}/sing")
    for _ in range(100):
        if sung: break
        time.sleep(.05)
    assert (again.private / "song.json").read_bytes() == right == (again.home / "song.json").read_bytes()
    assert '"d iy"' not in json.dumps(sung[0]) and again.handoff["code"] == vocals_service.song_code(right)
    assert ask(again, "GET", "")["handoff"]["id"] == sent["id"], "the page still finds it"


def test_a_project_from_an_older_version_is_written_anew_unless_changed_by_hand(studio):
    send(studio)
    ask(studio, "POST", "/voices/project", json.dumps(SAVED).encode())
    ask(studio, "POST", "/voices", b'{"R": "Liam"}')
    again, right = from_an_older_version(studio)
    renew, again.renew = again.renew, lambda h: None
    ask(again, "POST", "/open/song")
    path = studio.home / "Songs/Aura Lee.svp"
    assert '"d iy"' in path.read_text(encoding="utf-8")
    again.renew = renew
    ask(again, "POST", "/open/song")
    assert '"d iy"' not in path.read_text(encoding="utf-8") and len(list(path.parent.iterdir())) == 1
    path.write_text("{}")
    again, right = from_an_older_version(again)
    ask(again, "POST", "/open/song")
    assert path.read_text() == "{}"


def test_voices_are_found_in_projects_that_are_there_already(studio):
    studio.set_up()
    (studio.home / "Songs").mkdir()
    (studio.home / "Songs/Damaged.svp").write_text("[]")
    (studio.home / "Songs/Old.svp").write_text(json.dumps(SAVED))
    assert ask(studio, "GET", "")["voices"]["chosen"] == dict(T="Kevin 2", L="Kevin 2", B="Liam")


def test_voices_are_learned_from_the_projects_that_the_synthesizer_remembers(studio, tmp_path):
    def again():
        studio.voices_seen = float("-inf")
        return ask(studio, "GET", "")["voices"]
    path, project = tmp_path / "Mine.svp", json.loads(json.dumps(SAVED))
    path.write_text(json.dumps(project))
    studio.remembered, studio.installed_voices = lambda: [path, tmp_path / "gone.svp"], lambda: [{"199"}]
    assert again() == dict(known=[], chosen={}, installed=1, others=[]), "a voice that is not installed any more is not offered"
    versions = {v["version"] for v in vocals_service.voices_in(project).values()}
    studio.installed_voices = lambda: [versions, {"300"}, {"112"}]
    assert again() == dict(known=["Kevin 2", "Liam"], chosen={}, installed=3, others=[])
    for version in ("300", "112"):  # the newest installed version is used, whichever project is read last
        project["tracks"][2]["mainRef"]["database"]["version"] = version
        path.write_text(json.dumps(project) + " " * int(version))
        again()
    assert studio.voices["known"]["Liam"]["version"] == "300"
    project["tracks"][2]["mainRef"]["database"].update(name="Mai", language="japanese")
    path.write_text(json.dumps(project))
    assert again()["others"] == ["Mai"]
    path.write_text("[]")
    assert again()["known"] == ["Kevin 2", "Liam"]


def test_voices_are_learned_from_the_account(studio):
    def again():
        studio.voices_seen = float("-inf")
        return ask(studio, "GET", "")["voices"]
    studio.own_voices = lambda: [("Kevin 2", ["english"]), ("Mai", ["japanese"]), ("SOLARIA", ["english", "japanese"])]
    assert again() == dict(known=[], chosen={}, installed=0, others=[]), "nothing is installed"
    studio.installed_voices = lambda: [{"200", "201"}, {"112"}, {"101"}]
    about = ask(studio, "GET", "") if again() else None
    assert about["voices"] == dict(known=["Kevin 2", "SOLARIA"], chosen={}, installed=3, others=["Mai"]) and validate.schema_problems("vocals-service", about) == []
    assert studio.voices["known"]["Kevin 2"] == VOICE("Kevin 2")
    assert vocals_service.read_json(studio.private / "voices.json")["known"] == studio.voices["known"]
    chosen = ask(studio, "POST", "/voices", json.dumps(dict(T="SOLARIA")).encode())["voices"]["chosen"]
    assert chosen == dict(T="SOLARIA")


def test_a_song_that_cannot_be_sung_names_the_measure_in_words(studio, monkeypatch):
    from build_song import Fault
    fault = Fault("song: n358L.1 extends nothing")
    fault.measure, fault.number, fault.voice = "m85", "85", "L"
    monkeypatch.setattr(vocals_service, "build", lambda project, out: ([Fault("song: the tempo must begin at 0"), fault], {}))
    with pytest.raises(vocals_service.Problem) as why: ask(studio, "POST", "/handoffs?title=Song", EXAMPLE.read_bytes())
    assert why.value.more == dict(measureId="m85", cause="app") and "measure 85 of the lead" in str(why.value) and "fault in the app" in str(why.value) and "n358L" not in str(why.value)
    wrong = Fault("song: n365T.1 extends nothing")
    wrong.measure, wrong.number, wrong.voice, wrong.lengths = "m81", "81", "T", [("T", 5, 4), ("R", Fraction(11, 3), 4)]
    monkeypatch.setattr(vocals_service, "build", lambda project, out: ([fault, wrong], {}))
    with pytest.raises(vocals_service.Problem) as why: ask(studio, "POST", "/handoffs?title=Song", EXAMPLE.read_bytes())
    assert why.value.more == dict(measureId="m81", cause="lengths") and "In measure 81, the tenor has 5 beats instead of 4 and the baritone has 3.67 beats instead of 4" in str(why.value)
    monkeypatch.setattr(vocals_service, "build", lambda project, out: ([Fault("song: the tempo must begin at 0")], {}))
    with pytest.raises(vocals_service.Problem) as why: ask(studio, "POST", "/handoffs?title=Song", EXAMPLE.read_bytes())
    assert why.value.more == {} and "tempo" not in str(why.value)


def test_the_app_ends_at_once_while_a_song_is_sung(tmp_path):
    with socket.create_server(("127.0.0.1", 0)) as free: port = free.getsockname()[1]
    sings = ("import runpy, sys, threading, time\nfrom concurrent.futures import ThreadPoolExecutor\n"
             "def parts():\n    with ThreadPoolExecutor(1) as pool: list(pool.map(time.sleep, [30, 30]))\n"
             f"threading.Thread(target=parts, daemon=True).start()\nsys.argv = ['serve.py', '--port', '{port}', '--tied']\nrunpy.run_path({str(ROOT / 'app/serve.py')!r}, run_name='__main__')\n")
    app = subprocess.Popen([sys.executable, "-c", sings], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env={**os.environ, "BARBERSHOP_DATA": str(tmp_path)})
    try:
        assert "is running" in app.stdout.readline()
        app.stdin.close()
        assert app.wait(15) == 0
    finally:
        app.kill()
        app.wait()
        app.stdout.close()
