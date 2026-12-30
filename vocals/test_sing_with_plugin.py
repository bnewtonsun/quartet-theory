"""The plugin's way, with the stand-in from host/standin. The tests that need the two libraries run when SINGING_HOST and SINGING_PLUGIN name them."""
import json
import os
import struct
import time

import numpy as np
import pytest

import plugin_host
import plugin_state
import sing_with_plugin
from test_service import SAVED, ask, send, settle, studio, validate, vocals_service  # noqa: F401
from test_synthv_script import SONG
from test_write_project import VOICES
from write_project import write_project

built = pytest.mark.skipif(not (os.environ.get("SINGING_HOST") and os.environ.get("SINGING_PLUGIN")), reason="the audio host and the stand-in plugin are not built")


def state(inner):
    xml = b'<?xml version="1.0"?><VST3PluginState><IComponent>' + plugin_state._encode(inner).encode() + b"</IComponent></VST3PluginState>"
    return struct.pack("<II", plugin_state.MAGIC, len(xml)) + xml + b"\0"


def test_a_project_goes_into_the_state_and_the_rest_stays():
    end = bytes(8) + b"JUCEPrivateData\0\1"
    blank = json.dumps(dict(projectPath="C:/old.svp", projectContent=json.dumps(dict(tracks=[], time={})), sessionConfiguration=dict(channelLayout=5))).encode() + end
    song = write_project(SONG, {k: {**v, "name": "Zoë"} for k, v in VOICES.items()})
    new = plugin_state.replace(state(blank), song)
    assert plugin_state.read(new) == song and plugin_state.unwrap(new).endswith(end)
    assert json.loads(plugin_state.unwrap(new)[:-len(end)])["sessionConfiguration"] == dict(channelLayout=5)
    for other in (b"another form", b'{"projectContent": 5}', b'{"projectContent": "x"}'):
        with pytest.raises(plugin_state.UnknownState): plugin_state.read(state(other))


def test_only_the_instrument_of_version_2_is_used(tmp_path, monkeypatch):
    monkeypatch.delenv("SINGING_PLUGIN", raising=False)
    monkeypatch.setattr(sing_with_plugin.os, "name", "nt")
    monkeypatch.setattr(sing_with_plugin, "Path", type(tmp_path))
    monkeypatch.setenv("CommonProgramW6432", str(tmp_path))
    (tmp_path / "VST3").mkdir()
    for name in ("synthv-studio-plugin-x64", "synthv-studio-araplugin-x64", "Synthesizer V Studio 2 ARA Plugin"): (tmp_path / f"VST3/{name}.vst3").touch()
    assert sing_with_plugin.find_plugin() is None
    (tmp_path / "VST3/Synthesizer V Studio 2 Plugin.vst3").touch()
    assert sing_with_plugin.find_plugin().stem == "Synthesizer V Studio 2 Plugin"


def ready(v):
    sent = send(v)
    ask(v, "POST", "/voices/project", json.dumps(SAVED).encode())
    ask(v, "POST", "/voices", b'{"R": "Liam"}')
    return sent


def after(v, sent, seconds=240):
    stop = time.monotonic() + seconds
    while time.monotonic() < stop:
        now = ask(v, "GET", f"/handoffs/{sent['id']}")
        assert validate.schema_problems("handoff", now) == []
        if (now.get("singing") or {}).get("state") != "singing": return now
        time.sleep(.2)
    raise AssertionError("it did not end")


@built
def test_the_plugin_sings_a_whole_song_in_time(studio, monkeypatch):  # noqa: F811
    monkeypatch.setenv("PRETEND_WORK", "1500")
    monkeypatch.setenv("PRETEND_LATE", "170")  # the real one also begins some blocks late, and stays that late
    assert ask(studio, "GET", "")["synthesizer"]["plugin"] is True
    sent = send(studio)
    with pytest.raises(vocals_service.Problem, match="Choose a voice"): ask(studio, "POST", f"/handoffs/{sent['id']}/sing")
    sent = ready(studio)
    began = time.monotonic()
    assert ask(studio, "POST", f"/handoffs/{sent['id']}/sing")["singing"]["state"] == "singing"
    with pytest.raises(vocals_service.Problem, match="already"): ask(studio, "POST", f"/handoffs/{sent['id']}/sing")
    now = after(studio, sent)
    print(f"four parts in {time.monotonic() - began:.0f} seconds")
    assert "singing" not in now and sorted(f.name for f in studio.exports.iterdir()) == [f"Aura Lee_{n}.wav" for n in ("Baritone", "Bass", "Lead", "Tenor")]
    assert settle(studio)
    done = ask(studio, "GET", f"/handoffs/{sent['id']}")
    assert done["state"] == "done", done["problem"]
    parts = json.loads((studio.tracks(sent["id"]) / "tracks.json").read_text())["parts"]
    expected = 4 * 60 / json.loads((studio.home / "song.json").read_text())["tempo"][0]["bpm"]
    assert [p["songStart"] for p in parts.values()] == pytest.approx([expected] * 4, abs=.002), "nobody comes in late"
    assert not list(studio.private.glob("singing-*"))


@built
def test_a_plugin_that_fails_is_explained_and_one_that_hangs_is_ended(studio, monkeypatch):  # noqa: F811
    sent = ready(studio)
    monkeypatch.setenv("PRETEND_LAYOUT", "1")
    ask(studio, "POST", f"/handoffs/{sent['id']}/sing")
    assert "in a form that the app does not know" in after(studio, sent)["singing"]["problem"] and not list(studio.exports.iterdir())
    monkeypatch.setenv("PRETEND_LAYOUT", "0")
    monkeypatch.setenv("PRETEND_HANG", "1")
    monkeypatch.setattr(sing_with_plugin, "STALLED", 5)
    ask(studio, "POST", f"/handoffs/{sent['id']}/sing")
    assert "stopped answering" in after(studio, sent, 60)["singing"]["problem"]
    monkeypatch.setattr(sing_with_plugin, "STALLED", 100)
    ask(studio, "POST", f"/handoffs/{sent['id']}/sing")
    time.sleep(3)
    assert "singing" not in ask(studio, "POST", f"/handoffs/{sent['id']}/stop")
    stop = time.monotonic() + 20
    while list(studio.private.glob("singing-*")) and time.monotonic() < stop: time.sleep(.2)
    assert not list(studio.private.glob("singing-*")) and not list(studio.exports.iterdir())


@built
def test_the_stretch_of_a_missing_note_is_played_again_and_otherwise_named(tmp_path, monkeypatch, capfd):
    """The stand-in sings differently every time, louder or softer and with other breath. That alone is never a reason to play it again."""
    monkeypatch.setenv("PRETEND_WORK", "200")
    project = write_project(SONG, VOICES, "/tmp", "Song")
    one = {**project, "tracks": project["tracks"][:1]}
    recorded = lambda: capfd.readouterr().err.count(" notes, peak ")
    files, missing = sing_with_plugin.sing_all(project, "Song", tmp_path / "a")
    assert len(files) == len(VOICES) == recorded() and not missing, "each part is played once"
    monkeypatch.setenv("PRETEND_DROP", "2")
    assert sing_with_plugin.sing_all(one, "Song", tmp_path / "b")[1] == {} and recorded() == 3
    monkeypatch.setenv("PRETEND_DROP", "0")
    monkeypatch.setenv("PRETEND_SILENT", "1")
    files, missing = sing_with_plugin.sing_all(one, "Song", tmp_path / "c")
    assert len(files) == 1 and [len(x) for x in missing.values()] == [1] and recorded() == 1 + plugin_host.AGAIN
    monkeypatch.setenv("PRETEND_SILENT", "1000")
    with pytest.raises(sing_with_plugin.Failed, match="stayed silent"): sing_with_plugin.sing_all(one, "Song", tmp_path / "d")


def test_only_the_stretch_with_the_missing_note_is_replaced():
    rate, spans = plugin_host.RATE, [(0, 1), (1, 2), (2.2, 3), (3, 4), (4.2, 5)]  # three phrases
    notes = [(a, b, 60) for a, b in spans]

    class Fake(plugin_host.Plugin):
        def __init__(self, *missing): self.missing, self.made, self.ends = missing, 0, []

        def settle(self, *_, **__): return True, True

        def play(self, _, seconds, notes, going=None):
            """Each playing has a loudness of its own, and misses some notes."""
            self.made += 1
            sound = np.zeros((2, int(seconds * rate)), dtype=np.float32)
            for i, (a, b) in enumerate(spans):
                if i not in self.missing[self.made - 1]: sound[:, int(a * rate):int(b * rate)] = self.made / 10
            self.ends.append(next((x for x in range(0, sound.shape[1], 1000) if going(x)), None))
            return sound, (0, 9)
    level = lambda sound: [round(float(sound[0, int((a + b) / 2 * rate)]) * 10) for a, b in spans]
    for missing, levels in (([()], [1] * 5), ([(3,), ()], [1, 1, 2, 2, 1]), ([(3,), (0, 3), (4,)], [1, 1, 3, 3, 1]), ([(1, 4), (1,), (4,)], [3, 3, 1, 1, 2]), ([(4,)] * 5, [1, 1, 1, 1, 0])):
        plugin = Fake(*missing)
        sound, there = plugin.sing({}, 5.5, notes)
        assert level(sound) == levels and there == [x > 0 for x in levels] and plugin.made == min(len(missing), 1 + plugin_host.AGAIN)
    plugin = Fake((0,), ())
    plugin.sing({}, 5.5, notes)
    assert plugin.ends[0] is None and 2 < plugin.ends[1] / rate < 2.2 + plugin_host.LONGER, "it does not play further than the stretch"
    spans = [(i, i + .9) for i in range(20)]
    notes = [(a, b, 60) for a, b in spans]
    plugin = Fake(range(20), range(8), range(7, 14), (19,), (18, 19), (19,), ())
    assert all(plugin.sing({}, 20, notes)[1]) and plugin.made == 4, "many missing notes mean that it was only too early"
    plugin = Fake(range(20), range(20), range(20), (5,), (5,), (5,), ())
    assert all(plugin.sing({}, 20, notes)[1]) and plugin.made == 7
    spans, notes = spans[:5], notes[:5]
    with pytest.raises(RuntimeError, match="silent"): Fake(*[range(5)] * 4).sing({}, 5.5, notes)


def test_parts_run_side_by_side_as_the_computer_allows(tmp_path, monkeypatch):
    s = sing_with_plugin
    for cores, free, seconds, at_once in ((8, 20, 189, 4), (8, 4.8, 189, 2), (8, 4.8, 82, 3), (8, 7, 82, 4), (8, 1, 82, 1), (4, 20, 82, 2), (1, 20, 82, 1)):
        monkeypatch.setattr(s.os, "cpu_count", lambda: cores)
        monkeypatch.setattr(s, "free_memory", lambda: free)
        assert s.side_by_side(4, seconds) == at_once
    monkeypatch.setattr(s, "find_plugin", lambda: "plugin")
    project, running, most, tries = write_project(SONG, VOICES, "/tmp", "Song"), [], [], []

    def sing(name, job, folder, stopped):
        running.append(name)
        time.sleep(.1)
        most.append(len(running))
        crowded = len(running) > 1
        time.sleep(.1)
        running.remove(name)
        tries.append(name)
        if name == "Lead" and crowded: raise s.Failed("The Synthesizer V plugin closed by itself.")
        return []
    monkeypatch.setattr(s, "sing_track", sing)
    said = []
    assert len(s.sing_all(project, "Song", tmp_path / "a", tell=lambda *x: said.append(x), at_once=4)[0]) == 4
    assert max(most) == 4 and tries.count("Lead") == 2 and len(tries) == 5, "one that found no room is sung again, alone"
    assert sorted(x for x in said if x[1]) == [(n, True) for n in ("Baritone", "Bass", "Lead", "Tenor")]
    most.clear()
    s.sing_all(project, "Song", tmp_path / "b", at_once=1)
    assert max(most) == 1
    with pytest.raises(s.Failed, match="You stopped it"): s.sing_all(project, "Song", tmp_path / "c", stopped=lambda: True)


def test_a_missing_note_is_named_with_its_measure(studio):  # noqa: F811
    send(studio)
    song = json.loads((studio.private / "song.json").read_text())
    part = song["parts"][0]["notes"]
    last = next(m["measureId"] for m in reversed(song["order"]) if vocals_service.Fraction(m["at"]) <= vocals_service.Fraction(part[-1]["at"]))
    said = studio.unheard("Tenor", [[1.0, part[0]["id"], "love"], [2.0, part[0]["id"], "-"], [9.0, part[-1]["id"], "+"]])
    assert said.startswith("Tenor: 3 notes could not be heard, in measures 1 (love), ") and last.removeprefix("m") in said and said.endswith("sing the song again.")


def test_singing_that_is_late_is_noticed():
    from plugin_host import RATE, delay, lateness
    notes = [(i * .5 + .5, i * .5 + 1, 60 + 4 * (i % 2)) for i in range(14)]
    t, sound = np.arange(RATE * 9) / RATE, np.zeros(RATE * 9)
    for a, b, pitch in notes:
        for k in range(1, 5): sound += np.where((t >= a + .05) & (t < b + .05), np.sin(2 * np.pi * 440 * 2 ** ((pitch - 69) / 12) * k * t) / k, 0)
    late, places = lateness(sound[None], notes)
    assert late == pytest.approx(.05, abs=.006) and places == 13
    for more in (0, .046, .42, 1.5):  # also when it is late by more than a note
        moved = np.concatenate([np.zeros(int(more * RATE)), sound])[None].astype(np.float32)
        late, places = delay(moved, notes)
        assert late == pytest.approx(.05 + more, abs=.006) and places >= 12
    assert delay(np.zeros((1, RATE)), notes)[1] == 0


def test_the_bar_moves_evenly_and_learns_from_earlier_songs(tmp_path, monkeypatch):
    now = [100.0]
    monkeypatch.setattr(vocals_service.time, "monotonic", lambda: now[0])
    file, shares = tmp_path / "pace.json", []
    pace = vocals_service.Pace(file, 80)
    assert pace.share() == 0
    pace.start()
    for _ in range(300):
        shares.append(pace.share())
        now[0] += 1
    steps = np.diff(shares)
    assert shares[24] == 50 and steps.min() >= 0 and steps.max() <= 3 and 95 < shares[-1] < 100
    pace.finished()
    assert pace.share() == 100
    assert vocals_service.Pace(file, 40).pace * 40 == pytest.approx(150)


def test_a_library_that_may_not_run_from_the_apps_folder_is_copied(tmp_path, monkeypatch):
    file, tried = tmp_path / "WindowsApps" / "app" / "host.dll", []
    file.parent.mkdir(parents=True)
    file.write_bytes(b"library")

    def only_elsewhere(path):
        tried.append(path)
        if path in (str(file), str(tmp_path / "host.dll")): raise PermissionError(5, "Access is denied")
        return "loaded"
    monkeypatch.setattr(plugin_host.c, "CDLL", only_elsewhere)
    monkeypatch.delenv("BARBERSHOP_DATA", raising=False)
    with pytest.raises(PermissionError): plugin_host.open_library(file)
    monkeypatch.setenv("BARBERSHOP_DATA", str(tmp_path / "data"))
    with pytest.raises(PermissionError): plugin_host.open_library(tmp_path / "host.dll")  # not the Store version, so perhaps a virus scanner
    assert not (tmp_path / "data").exists()
    assert plugin_host.open_library(file) == plugin_host.open_library(file) == "loaded"
    copies = [p for p in (tmp_path / "data").rglob("*") if p.is_file()]
    assert [str(p) for p in copies] == [tried[-1]] and copies[0].read_bytes() == b"library"


def test_the_free_memory_of_a_mac():
    said = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               65536.\nPages active:                            400000.\nPages inactive:                          131072.\nPages speculative:                        65536.\n"
    assert sing_with_plugin.mac_memory(said) == 4 and sing_with_plugin.mac_memory("") == 0


@pytest.mark.skipif(os.name == "nt", reason="Windows looks elsewhere")
def test_the_plugin_on_a_mac(tmp_path, monkeypatch):
    monkeypatch.delenv("SINGING_PLUGIN", raising=False)
    monkeypatch.setattr(sing_with_plugin.sys, "platform", "darwin")
    monkeypatch.setattr(sing_with_plugin.Path, "home", lambda: tmp_path)
    folder = tmp_path / "Library/Audio/Plug-Ins/VST3"
    (folder / "Synthesizer V Studio 2 ARA Plugin.vst3/Contents/MacOS").mkdir(parents=True)
    assert sing_with_plugin.find_plugin() is None
    (folder / "Synthesizer V Studio 2 Plugin.vst3/Contents/MacOS").mkdir(parents=True)
    assert sing_with_plugin.find_plugin() == folder / "Synthesizer V Studio 2 Plugin.vst3"
