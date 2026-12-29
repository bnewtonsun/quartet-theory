"""Lets the installed Mac app sing a song with a stand-in for the Synthesizer V plugin: python plugin_mac.py <Quartet Theory.app> <Pretend.vst3>. plugin.ps1 does the same on Windows.

It puts the stand-in, the program and one voice where Synthesizer V keeps them on a Mac, and takes them away again.
"""
import json, os, pathlib, plistlib, shutil, subprocess, sys, time, urllib.parse, urllib.request

app, pretend = map(pathlib.Path, sys.argv[1:3])
home, at = pathlib.Path.home(), "http://127.0.0.1:8765/api"
plugin = home / "Library/Audio/Plug-Ins/VST3/Synthesizer V Studio 2 Plugin.vst3"
program = home / "Applications/Synthesizer V Studio 2 Pro.app"
studio = home / "Library/Application Support/Dreamtonics/Synthesizer V Studio 2"
if studio.exists() or plugin.exists() or program.exists(): sys.exit("Synthesizer V is on this Mac, so this would mix up its files.")


def ask(path, method="GET", data=None, kind="application/json"):
    with urllib.request.urlopen(urllib.request.Request(at + path, data, {"Content-Type": kind}, method=method), timeout=60) as answer:
        text = answer.read()
        return json.loads(text) if text else None


def those(pattern): return subprocess.run(["pgrep", "-f", pattern], capture_output=True, text=True).stdout.split()
def workers(): return those("sing_with_plugin.py")
def quit_app(): subprocess.run(["osascript", "-e", 'tell application "Quartet Theory" to quit'], capture_output=True)  # it says "canceled" when the app first tidies up and then ends


def until(what, seconds, why):
    stop = time.monotonic() + seconds
    while time.monotonic() < stop:
        try:
            if found := what(): return found
        except OSError: pass
        time.sleep(1)
    sys.exit(why)


try:
    plugin.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(pretend, plugin)
    (program / "Contents").mkdir(parents=True)
    (program / "Contents/Info.plist").write_bytes(plistlib.dumps(dict(CFBundleShortVersionString="2.3.1", CFBundleName="Synthesizer V Studio 2 Pro")))
    for folder in ("databases/one/201", "recovery/1"): (studio / folder).mkdir(parents=True)
    (studio / "databases/one/201/voice.dnni").touch()
    voice = dict(name="Danny", language="english", languageOverride="", backendType="SVR3", version="201")
    (studio / "recovery/1/A song.svp").write_text(json.dumps(dict(tracks=[dict(name="Lead", mainRef=dict(database=voice), groups=[])])))
    subprocess.run(["open", "-a", app], check=True)
    until(lambda: ask("/app"), 120, "The app did not start.")

    def known():
        about = ask("/vocals")
        return about if about["synthesizer"].get("plugin") and "Danny" in about["voices"]["known"] else None
    print(json.dumps(until(known, 60, "The app did not find the plugin, its own library or the voice."), indent=1))
    sent = ask("/vocals/handoffs?" + urllib.parse.urlencode(dict(title="By the plugin")), "POST", pathlib.Path("app/test/aura-lee.barbershop").read_bytes(), "application/octet-stream")
    ask("/vocals/voices", "POST", json.dumps({p: "Danny" for p in "TLRB"}).encode())
    ask(f"/vocals/handoffs/{sent['id']}/sing", "POST")
    began = time.monotonic()

    def done():
        now = ask(f"/vocals/handoffs/{sent['id']}")
        if now.get("singing", {}).get("state") == "failed" or now["state"] == "failed": sys.exit(f"The plugin did not sing: {json.dumps(now, indent=1)}")
        return now if now["state"] == "done" else None
    until(done, 600, "Singing took too long.")
    print(f"Sung and mixed in {time.monotonic() - began:.0f} seconds.")
    if workers(): sys.exit("The plugin is still running.")

    ask(f"/vocals/handoffs/{sent['id']}/sing", "POST")
    until(workers, 60, "The plugin did not start again.")
    quit_app()
    until(lambda: not those("Quartet Theory.app/Contents/MacOS/Quartet Theory"), 20, "The app did not quit.")
    until(lambda: not workers(), 20, "The plugin goes on after the app was closed.")
    print("Closing the app ended the singing.")

    subprocess.run(["open", "-a", app], check=True)
    until(lambda: ask("/app"), 120, "The app did not start again.")
    ask(f"/vocals/handoffs/{sent['id']}/sing", "POST")
    until(workers, 60, "The plugin did not start a third time.")
    subprocess.run(["pkill", "-9", "-f", "Quartet Theory.app/Contents/MacOS/Quartet Theory"], check=True)
    until(lambda: not workers(), 20, "The plugin goes on after the app was ended by force.")
    print("Ending the app by force ended the singing.")
finally:
    quit_app()
    log = home / "Library/Application Support/Quartet Theory/desktop-log.txt"
    if log.exists(): print(log.read_text(errors="replace")[-6000:])
    for left in (plugin, program, studio): shutil.rmtree(left, ignore_errors=True)
