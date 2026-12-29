"""Writes a finished Synthesizer V project from the song file that build_song.py wrote: write_project.py <song.json> <project.svp> <voices.json>

It holds what `synthv/barbershop-sing.lua` would make inside the program, plus the voices, their vocal modes, the takes
and the settings of the Render panel. The tests compare the two, so change both together. The project format is plain JSON.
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
STYLE = 4  # goes up when the same song is written in another way, so that the app writes its project again
LOOK, GLIDE, GLIDE_SHARE = .02, .45, .5
EARLY, LATE = .04, .08  # seconds before and after a change of chord in which a held note moves to its new tuning
NAMES = {"T": "Tenor", "L": "Lead", "R": "Baritone", "B": "Bass"}
PREFIX, FORMAT = "Barbershop", 204
# Set by ear against the buzz of a chord. A little breath and less tension soften the bright tones, which bring the buzz out. The flutter, in
# cents, moves each singer in their own quick way, about as much as a good barbershop singer moves, too fast to hear as a change of pitch.
TONE = {
    "Tenor": dict(tension=-.075, breathiness=.05),
    "Lead": dict(tension=-.075, breathiness=.15),
    "Baritone": dict(tension=-.075, breathiness=.05),
    "Bass": dict(tension=-.075, breathiness=.15),
}
FLUTTER = {"Tenor": 3.4, "Lead": 3.9, "Baritone": 4.2, "Bass": 6.2}
LOUDER = {("t", "r"): (.3, .5)}
RIGID = dict(expValueX=-1.0, expValueY=-1.0)  # the corner of the expression pad that Synthesizer V calls Rigid
BURST = dict(position=.25, activity=1.0)  # how soon the closed mouth opens, as a share of the sound. Set by hand for "got"; left alone it is .6 to .8
BURSTS = set("ptkbdg")
# The vocal modes that suit a voice in the part it was tried in, set by ear. Synthesizer V counts from 0 to 150. More of them buzzes in chords.
MODES = {("Hayden 2", "Tenor"): dict(Powerful=37.5), ("Liam", "Baritone"): dict(Bright=37.5, Heavy=10), ("ASTERIAN II", "Bass"): dict(Clear=37.5, Warm=8.75)}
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


def draws(name):
    """Whole numbers from 1 to 2147483646 that look random and are the same for this singer every time."""
    seed = 1
    for byte in name.encode(): seed = (seed * 31 + byte) % 2147483647
    def draw():
        nonlocal seed
        seed = seed * 48271 % 2147483647
        return seed
    for _ in range(5): draw()
    return draw


def flutterer(name):
    """The quick, irregular movement of one singer, about 1 in size, between 2 and 16 times a second. The same as in the script."""
    draw, waves = draws(name), []
    for i in range(24): waves.append((2 + 14 * (i + draw() / 2147483647) / 24, draw() / 2147483647))
    return lambda seconds: sum(math.sin(2 * math.pi * (rate * seconds + phase)) for rate, phase in waves) / math.sqrt(12)


def takes(draw=None):
    """The random numbers with which Synthesizer V sings a note. Its own are 0 for every note of every singer, so that all voices would move alike.
    `draw` gives this note numbers of its own, as AI Retakes would, but keeps the timing."""
    plain = dict(id=0, seedDuration=0, seedPitch=0, seedTimbre=0, liked=False)
    return dict(activeTakeId=0, takes=[plain]) if not draw else dict(activeTakeId=1, takes=[plain, dict(plain, id=1, seedPitch=draw(), seedTimbre=draw())])


def lua_number(value, places): return f"{value:.{places}f}"


def fingerprint(note):
    """What a person could have changed by hand, as the script writes it down."""
    parts = [f"{note['onset']} {note['duration']} {note['pitch']} {note['lyrics']} {note['phonemes']}"]
    for i, p in enumerate(note["attributes"].get("phonemes", []), 1):
        if "leftOffset" in p: parts.append(f"{i}@{lua_number(p['leftOffset'], 3)}")
        if p["strength"]: parts.append(f"{i}*{lua_number(p['strength'], 3)}")
    return " ".join(parts)


def make_note(axis, n, draw):
    start, length = blicks(n["at"]) + COUNT_IN * QUARTER, blicks(n["duration"])
    if n.get("gap"): length = math.floor(axis.blick(axis.seconds(start + length) - n["gap"])) - start
    sounds, attributes = n.get("phonemes") or [], dict(RIGID, muted=False, evenSyllableDuration=True)
    louder = LOUDER.get(tuple(p["symbol"] for p in sounds[:2]), ()) if len(sounds) > 2 else ()
    if louder or any("start" in p or p["symbol"] in BURSTS for p in sounds):
        attributes["phonemes"] = [{**({"leftOffset": p["start"]} if "start" in p else {}), "strength": louder[i] if i < len(louder) else 0, "alt": 0, **(BURST if p["symbol"] in BURSTS else {})} for i, p in enumerate(sounds)]
    note = dict(uuid=secrets.token_hex(8), musicalType="singing", lyrics="-" if n.get("extends") else "la" if not n.get("word") else "+" if n["syllable"] > 1 else n["word"],
                phonemes=" ".join(p["symbol"] for p in sounds), accent="", onset=start, duration=length, pitch=pitch_number(n["pitch"]), detune=0,
                attributes=attributes, takes=takes(draw))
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


def pitch_lane(axis, name, pairs):
    """Points for Synthesizer V's pitch deviation: the flutter of the singer, and the held notes that move when the chord changes."""
    if not pairs: return []
    flutter, size = flutterer(name), FLUTTER.get(name, 4)
    first, last = axis.seconds(pairs[0][1]["onset"]), axis.seconds(max(note["onset"] + note["duration"] for _, note in pairs))
    bending = [(note["onset"], note["onset"] + note["duration"], n) for n, note in pairs if n.get("bends") and not n.get("slideTo")]
    # a bent note stays bent to its end, and no other note moves
    places = [at for at in (int(axis.blick(first + i * LOOK)) for i in range(math.floor((last - first) / LOOK) + 1)) if not any(stop - 2 * BACK < at < stop + BACK for _, stop, _ in bending)]
    points = []
    for at in sorted(places + [at for _, stop, _ in bending for at in (stop - BACK, stop)]):
        now = axis.seconds(at)
        points += [at, round(size * flutter(now) + sum(bent(axis, n, now) for start, stop, n in bending if start < at < stop), 2)]
    return points


def pitch_line(axis, n, note, number):
    """Holds a note that slides to the next pitch, as printed."""
    start, length, pitch = note["onset"], note["duration"], note["pitch"]
    middle, half = start + length // 2, length // 2 - min(EDGE, length // 8)
    stop, first = axis.seconds(middle + half), axis.seconds(middle - half)
    glide, way = min(GLIDE, GLIDE_SHARE * (stop - first)), pitch_number(n["slideTo"]) - pitch if n.get("slideTo") else 0
    steps, points = max(1, math.ceil((axis.seconds(start + length) - axis.seconds(start)) / LOOK)), []
    for i in range(steps + 1):
        at = -half + 2 * half * i // steps
        now = axis.seconds(middle + at)
        points += [at, bent(axis, n, now) / 100 + way * max(0, 1 - (stop - now) / glide)]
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


def sing(axis, part, name):
    """The note group of one singer. No pitch is drawn, except for a printed slide: a still line sounds robotic. The voice moves by itself, Rigid
    keeps it straight, and each note is tuned as a whole. It is the same for a voice that sings two parts."""
    draw = draws(name)
    notes = [make_note(axis, n, draw) for n in part["notes"]]
    pairs = list(zip(part["notes"], notes))
    lines = [pitch_line(axis, n, note, i) for i, (n, note) in enumerate((n, note) for n, note in pairs if n.get("slideTo"))]
    for n, note in pairs:
        if not n.get("slideTo"): note["detune"] = math.floor(n["cents"] + .5)
    stop, loudness = max((n["onset"] + n["duration"] for n in notes), default=QUARTER), []
    for n, note in pairs:
        edge = min(EDGE, note["duration"] // 8)
        if n.get("loudness") is not None: loudness += [note["onset"] + edge, n["loudness"], note["onset"] + note["duration"] - edge, n["loudness"]]
    flat = {kind: [0, amount, stop, amount] for kind, amount in dict(TONE.get(name, {}), vibratoEnv=0).items()}
    return group(f"{PREFIX} {name}", notes, lines, loudness=loudness, pitchDelta=pitch_lane(axis, name, pairs), **flat)


def shared_voices(names):
    """The singers whose voice sings another part too, or is not known. `names` holds the name of the voice for every singer."""
    parts = Counter(names.values())
    return {singer for singer, name in names.items() if not name or parts[name] > 1}


def write_project(song, voices, exports="", title="Song"):
    """The project. `voices` holds the `database` of a voice for every singer id, such as "T"."""
    axis, library, tracks = Axis(song), [], []
    for i, part in enumerate(song["parts"]):
        name = NAMES.get(part["voice"], part["voice"])
        own, main = sing(axis, part, name), group("main")
        library.append(own)
        tracks.append(dict(name=name, dispColor=COLORS[i % len(COLORS)], dispOrder=i, renderEnabled=True, mixer=mixer(), mainGroup=main,
                           mainRef=reference(main, voices[part["voice"]]), groups=[reference(own, NO_VOICE, MODES.get((voices[part["voice"]]["name"], name)))]))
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
