"""The plugin's way, with the stand-in from host/standin. The tests that need the two libraries run when SINGING_HOST and SINGING_PLUGIN name them."""
import json
import os
import struct
import time

import numpy as np
import pytest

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
def test_notes_that_never_come_are_named_and_do_not_stop_the_song(tmp_path, monkeypatch):
    monkeypatch.setenv("PRETEND_WORK", "200")
    monkeypatch.setenv("PRETEND_SILENT", "1")
    files, remarks = sing_with_plugin.sing_all(write_project(SONG, VOICES, "/tmp", "Song"), "Song", tmp_path, unchanged=3)
    assert len(files) == len(remarks) == len(VOICES) and "1 of " in remarks[0] and "could not be heard, at 0:" in remarks[0]
    monkeypatch.setenv("PRETEND_SILENT", "4")  # too many to be sure early, but what there is gets saved
    project = write_project(SONG, VOICES, "/tmp", "Song")
    files, remarks = sing_with_plugin.sing_all({**project, "tracks": project["tracks"][:1]}, "Song", tmp_path, unchanged=1, patience=20)
    assert len(files) == 1 and "4 of " in remarks[0]
    monkeypatch.setenv("PRETEND_SILENT", "1000")
    with pytest.raises(sing_with_plugin.Failed, match="stayed silent"): sing_with_plugin.sing_all({**project, "tracks": project["tracks"][:1]}, "Song", tmp_path, patience=5)


def test_singing_that_is_late_is_noticed():
    from plugin_host import RATE, lateness
    notes = [(i * .5 + .5, i * .5 + 1, 60 + 4 * (i % 2)) for i in range(14)]
    t, sound = np.arange(RATE * 9) / RATE, np.zeros(RATE * 9)
    for a, b, pitch in notes:
        for k in range(1, 5): sound += np.where((t >= a + .05) & (t < b + .05), np.sin(2 * np.pi * 440 * 2 ** ((pitch - 69) / 12) * k * t) / k, 0)
    late, places = lateness(sound[None], notes)
    assert late == pytest.approx(.05, abs=.006) and places == 13


def test_the_bar_moves_evenly_and_learns_from_the_part_before(tmp_path, monkeypatch):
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
    assert shares[60] == 50 and steps.min() >= 0 and steps.max() <= 2 and 95 < shares[-1] < 100
    pace.finished()
    pace.start()
    now[0] += 150
    assert pace.share() == 50
    assert vocals_service.Pace(file, 40).pace * 40 == pytest.approx(150)


def test_breath_that_differs_does_not_count_as_a_change_but_other_singing_does():
    from plugin_host import RATE, SETTLED, largest_change
    dice, t = np.random.default_rng(1), np.arange(RATE * 6) / RATE
    voice = lambda level: ((.2 * np.sin(2 * np.pi * 220 * t + dice.uniform(0, 6)) + .02 * dice.standard_normal(len(t))) * level)[None]
    other = np.where((t > 3) & (t < 4), .6, 1)
    assert largest_change(voice(1), voice(1))[0] < SETTLED / 2 and largest_change(voice(1), voice(other))[:2] > (5 * SETTLED, 2)
    assert largest_change(voice(0) * 0, voice(0) * 0)[0] == 0


def test_a_library_that_may_not_run_from_the_apps_folder_is_copied(tmp_path, monkeypatch):
    import plugin_host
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
