"""Writes a finished Synthesizer V project from the song file that build_song.py wrote: write_project.py <song.json> <project.svp> <voices.json>

It holds what `synthv/barbershop-sing.lua` would make inside the program with its steady pitch lines, plus the voices and
the settings of the Render panel. The tests compare the two, so change both together. The project format is plain JSON.
"""
import json
import math
import re
import secrets
import sys
import uuid
from collections import Counter
from fractions import Fraction
from pathlib import Path

QUARTER, COUNT_IN, EDGE, BACK = 705600000, 4, 21168000, 1000000
STYLE = 3  # goes up when the same song is written in another way, so that the app writes its project again
VARIATION, LOOK, GLIDE, GLIDE_SHARE = 6, .05, .45, .5
EARLY, LATE = .04, .08  # seconds before and after a change of chord in which a held note moves to its new tuning
NAMES = {"T": "Tenor", "L": "Lead", "R": "Baritone", "B": "Bass"}
PREFIX, FORMAT = "Barbershop", 204
# Drift and tone keep two parts that one voice sings from sounding like one stiff voice. A singer with a voice of their own gets neither,
# and no pitch lines: the voice moves by itself, Rigid keeps it straight, and the note is tuned as a whole.
TONE = {
    "Tenor": dict(gender=.12, tension=-.10, breathiness=.10),
    "Lead": dict(gender=0, tension=.10, breathiness=-.05),
    "Baritone": dict(gender=.10, tension=-.10, breathiness=.08),
    "Bass": dict(gender=-.12, tension=.05, breathiness=0),
}
LOUDER = {("t", "r"): (.3, .5)}
RIGID = dict(expValueX=-1.0, expValueY=-1.0)  # the corner of the expression pad that Synthesizer V calls Rigid
BURST = dict(position=.25, activity=1.0)  # how soon the closed mouth opens, as a share of the sound. Set by hand for "got"; left alone it is .6 to .8
BURSTS = set("ptkbdg")
# The vocal modes that suit a voice in a quartet, set by ear. Synthesizer V counts from 0 to 150.
MODES = {"Hayden 2": dict(Powerful=150), "Liam": dict(Bright=150, Heavy=40), "ASTERIAN II": dict(Clear=150, Warm=35)}
KINDS = ("pitchDelta", "vibratoEnv", "loudness", "tension", "breathiness", "voicing", "gender", "toneShift", "mouthOpening")
COLORS = ("ff7db235", "ff4794cb", "ffe2a634", "ffc35c5c")
STEPS = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
NO_VOICE = dict(name="", language="", languageOverride="", backendType="", version="-2")


def blicks(fraction): return int(Fraction(fraction) * QUARTER)


def pitch_number(name):
    letter, marks, octave = re.fullmatch(r"([A-G])([#b]*)(\d)", name).groups()
    return STEPS[letter] + len(marks) * (-1 if marks[:1] == "b" else 1) + 12 * (int(octave) + 1)


class Axis:
    """Places in the project and seconds, with the tempo marks of the song."""

    def __init__(self, song):
        self.marks = [(0 if i == 0 else blicks(m["at"]) + COUNT_IN * QUARTER, m["bpm"]) for i, m in enumerate(song["tempo"])]

    def seconds(self, at):
        return sum((min(at, after) - mark) / QUARTER * 60 / bpm for (mark, bpm), after in zip(self.marks, [m for m, _ in self.marks[1:]] + [math.inf]) if mark < at)

    def blick(self, seconds):
        for (mark, bpm), after in zip(self.marks, [m for m, _ in self.marks[1:]] + [math.inf]):
            span = (after - mark) / QUARTER * 60 / bpm
            if seconds <= span: return mark + seconds * bpm / 60 * QUARTER
            seconds -= span


def drifter(name):
    """The slow, irregular drift of one singer, the same as in the script."""
    seed = 1
    for byte in name.encode(): seed = (seed * 31 + byte) % 2147483647
    def draw():
        nonlocal seed
        seed = seed * 48271 % 2147483647
        return seed / 2147483647
    for _ in range(5): draw()
    waves = []
    for i in range(12):
        rate = .5 * 14 ** ((i + draw()) / 12)
        waves.append((rate, rate ** -.4, draw()))
    power = sum(size ** 2 / 2 for _, size, _ in waves)
    return lambda seconds: sum(size * math.sin(2 * math.pi * (rate * seconds + phase)) for rate, size, phase in waves) / math.sqrt(power)


def takes(): return dict(activeTakeId=0, takes=[dict(id=0, seedDuration=0, seedPitch=0, seedTimbre=0, liked=False)])


def lua_number(value, places): return f"{value:.{places}f}"


def fingerprint(note):
    """What a person could have changed by hand, as the script writes it down."""
    parts = [f"{note['onset']} {note['duration']} {note['pitch']} {note['lyrics']} {note['phonemes']}"]
    for i, p in enumerate(note["attributes"].get("phonemes", []), 1):
        if "leftOffset" in p: parts.append(f"{i}@{lua_number(p['leftOffset'], 3)}")
        if p["strength"]: parts.append(f"{i}*{lua_number(p['strength'], 3)}")
    return " ".join(parts)


def make_note(axis, n):
    start, length = blicks(n["at"]) + COUNT_IN * QUARTER, blicks(n["duration"])
    if n.get("gap"): length = math.floor(axis.blick(axis.seconds(start + length) - n["gap"])) - start
    sounds, attributes = n.get("phonemes") or [], dict(RIGID, muted=False, evenSyllableDuration=True)
    louder = LOUDER.get(tuple(p["symbol"] for p in sounds[:2]), ()) if len(sounds) > 2 else ()
    if louder or any("start" in p or p["symbol"] in BURSTS for p in sounds):
        attributes["phonemes"] = [{**({"leftOffset": p["start"]} if "start" in p else {}), "strength": louder[i] if i < len(louder) else 0, "alt": 0, **(BURST if p["symbol"] in BURSTS else {})} for i, p in enumerate(sounds)]
    note = dict(uuid=secrets.token_hex(8), musicalType="singing", lyrics="-" if n.get("extends") else "la" if not n.get("word") else "+" if n["syllable"] > 1 else n["word"],
                phonemes=" ".join(p["symbol"] for p in sounds), accent="", onset=start, duration=length, pitch=pitch_number(n["pitch"]), detune=0,
                attributes=attributes, takes=takes())
    note["scriptData"] = dict(barbershopId=n["id"], barbershopMade=fingerprint(note))
    return note


def bent(axis, n, now):
    """How many cents a held note has moved from the tuning it began with, at this second."""
    cents, moved = n["cents"], 0
    for b in n.get("bends", ()):
        at = axis.seconds(blicks(b["at"]) + COUNT_IN * QUARTER)
        moved += (b["cents"] - cents) * max(0, min(1, (now - at + EARLY) / (EARLY + LATE)))
        cents = b["cents"]
    return moved


def bend_lane(axis, n, note):
    """The same as points for Synthesizer V's pitch deviation. It is 0 at both ends, so that no other note moves."""
    start, stop = note["onset"], note["onset"] + note["duration"]
    corners = {int(axis.blick(axis.seconds(blicks(b["at"]) + COUNT_IN * QUARTER) + shift)) for b in n["bends"] for shift in (-EARLY, LATE)}
    corners = sorted(c for c in corners if start < c < stop - BACK) + [stop - BACK]
    return [start, 0, *(x for c in corners for x in (c, round(bent(axis, n, axis.seconds(c)), 2))), stop, 0]


def pitch_line(axis, n, note, drift, number):
    start, length, pitch = note["onset"], note["duration"], note["pitch"]
    middle, half = start + length // 2, length // 2 - min(EDGE, length // 8)
    stop, first = axis.seconds(middle + half), axis.seconds(middle - half)
    glide, way = min(GLIDE, GLIDE_SHARE * (stop - first)), pitch_number(n["slideTo"]) - pitch if n.get("slideTo") else 0
    steps, points = max(1, math.ceil((axis.seconds(start + length) - axis.seconds(start)) / LOOK)), []
    for i in range(steps + 1):
        at = -half + 2 * half * i // steps
        now = axis.seconds(middle + at)
        points += [at, (VARIATION * drift(now) / 100 if drift else 0) + bent(axis, n, now) / 100 + way * max(0, 1 - (stop - now) / glide)]
    return dict(pos=middle, pitch=pitch + n["cents"] / 100, id=str(number), type="curve", points=points)


def group(name, notes=(), lines=(), **lanes):
    return dict(name=name, uuid=str(uuid.uuid4()), parameters={k: dict(mode="cubic", points=list(lanes.get(k, ()))) for k in KINDS}, vocalModes={},
                pitchControls=list(lines), notes=list(notes), musicalScale=dict(type="Major", root="C"))


def reference(target, voice, modes=None):
    return dict(uuid=str(uuid.uuid4()), groupID=target["uuid"], blickAbsoluteBegin=0, blickAbsoluteEnd=-1, blickOffset=0, pitchOffset=0, mute=False, isInstrumental=False,
                database=dict(voice), dictionary="", voice=dict(vocalModeInherited=not modes, vocalModePreset="", vocalModeParams={k: dict.fromkeys(("pitch", "timbre", "pronunciation"), float(v)) for k, v in (modes or {}).items()}, choirSeatingSeparation=.7), voicePresetName="",
                takes=takes(), timestampLMR=0, timestampLRSR=0)


def mixer():
    return dict(gainDecibel=0.0, pan=0.0, mute=False, solo=False, display=True, fxPresetName="", fxParams=dict(
        room=dict(enabled=False, positionX=0.0, positionY=0.0, size=15.0, reflectionGain=0.0),
        postRoomEq=dict(enabled=False, filters=[dict(freq=f, gain=0.0, q=.71) for f in (117.7, 692.8, 4077.7)], lowShelf=dict(freq=25.0, gain=0.0)),
        compressor=dict(enabled=False, attack=0.0, ratio=4.0, threshold=-10.0),
        reverb=dict(enabled=False, type="clean", preDelay=.05, decay=1.0, dryWetRatio=.5)))


def shared_voices(names):
    """The singers whose voice sings another part too, or is not known. `names` holds the name of the voice for every singer."""
    parts = Counter(names.values())
    return {singer for singer, name in names.items() if not name or parts[name] > 1}


def sing(axis, part, name, shares):
    """The note group of one singer. `shares` says that the same voice sings another part."""
    notes = [make_note(axis, n) for n in part["notes"]]
    drift = drifter(name) if shares else None
    drawn = [(n, note) for n, note in zip(part["notes"], notes) if shares or n.get("slideTo")]
    lines, bends = [pitch_line(axis, n, note, drift, i) for i, (n, note) in enumerate(drawn)], []
    for n, note in zip(part["notes"], notes):
        if shares or n.get("slideTo"): continue
        note["detune"] = math.floor(n["cents"] + .5)
        if n.get("bends"): bends += bend_lane(axis, n, note)
    stop, loudness = max((n["onset"] + n["duration"] for n in notes), default=QUARTER), []
    for n, note in zip(part["notes"], notes):
        edge = min(EDGE, note["duration"] // 8)
        if n.get("loudness") is not None: loudness += [note["onset"] + edge, n["loudness"], note["onset"] + note["duration"] - edge, n["loudness"]]
    flat = {kind: [0, amount, stop, amount] for kind, amount in dict(vibratoEnv=0, **(TONE.get(name, {}) if shares else {})).items()}
    return group(f"{PREFIX} {name}", notes, lines, loudness=loudness, pitchDelta=[x for i in range(0, len(bends), 2) if i + 2 >= len(bends) or bends[i] != bends[i + 2] for x in bends[i:i + 2]], **flat)


def write_project(song, voices, exports="", title="Song"):
    """The project. `voices` holds the `database` of a voice for every singer id, such as "T"."""
    axis, library, tracks, shared = Axis(song), [], [], shared_voices({p["voice"]: voices[p["voice"]]["name"] for p in song["parts"]})
    for i, part in enumerate(song["parts"]):
        name = NAMES.get(part["voice"], part["voice"])
        own, main = sing(axis, part, name, part["voice"] in shared), group("main")
        library.append(own)
        tracks.append(dict(name=name, dispColor=COLORS[i % len(COLORS)], dispOrder=i, renderEnabled=True, mixer=mixer(), mainGroup=main,
                           mainRef=reference(main, voices[part["voice"]]), groups=[reference(own, NO_VOICE, MODES.get(voices[part["voice"]]["name"]))]))
    return dict(version=FORMAT, uuid=str(uuid.uuid4()),
                time=dict(meter=[dict(index=0, numerator=4, denominator=4)], tempo=[dict(position=at, bpm=bpm) for at, bpm in axis.marks], startTimeSeconds=0.0),
                library=library, tracks=tracks,
                renderConfig=dict(destination=str(exports), filename=title, numChannels=1, aspirationFormat="noAspiration", bitDepth=24, sampleRate=48000,
                                  exportMixDown=False, exportPitch=False, bypassPan=False, bypassGain=False, bypassEffects=False),
                projectMixer=dict(linkRoomSettings=True), loopBegin=0, loopEnd=0, loopEnabled=False)


def main():
    song, target, voices = sys.argv[1:]
    project = write_project(json.loads(Path(song).read_text(encoding="utf-8")), json.loads(Path(voices).read_text(encoding="utf-8")), title=Path(target).stem)
    Path(target).write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__": main()
