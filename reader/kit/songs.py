"""Writes made-up barbershop songs whose every note is known, for testing readers.

The harmony follows common barbershop habits (sevenths moving around the circle of fifths, close
voicings, swipes, held posts, a bass that walks) but the music itself is random, so it carries no
copyright. Pitches are stored as they sound.
"""
import random
from dataclasses import dataclass, field
from fractions import Fraction as F

VOICES = "TLRB"  # tenor, lead, baritone, bass
STEPS = "CDEFGAB"
SEMITONE = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
FIFTHS = "FCGDAEB"
RANGE = dict(T=(55, 70), L=(50, 67), R=(46, 64), B=(40, 58))
# degree offsets in (letter steps, semitones)
QUALITIES = {
    "maj": [(0, 0), (2, 4), (4, 7), (0, 0)],
    "7": [(0, 0), (2, 4), (4, 7), (6, 10)],
    "min7": [(0, 0), (2, 3), (4, 7), (6, 10)],
    "6": [(0, 0), (2, 4), (4, 7), (5, 9)],
    "dim7": [(0, 0), (2, 3), (4, 6), (6, 9)],
    "m6": [(0, 0), (2, 3), (4, 7), (5, 9)],
    "9": [(1, 14), (2, 4), (4, 7), (6, 10)],
}
WORDS = ("ring that chord a-gain sweet har-mo-ny my dar-ling when the moon is low sing with me to-night "
         "lone-some riv-er roll on home old friends to-geth-er down the lane I re-mem-ber hon-ey for-ev-er "
         "un-der-neath a star-ry sky don't you cry love, mel-o-dy oh! how I miss you").split()


@dataclass
class Event:
    pitch: tuple | None  # (step, alter, octave), or None for a rest
    dur: F
    tie: bool = False  # tied to the next note of the same voice
    lyric: tuple | None = None  # (text, syllabic)
    triplet: bool = False


@dataclass
class Measure:
    fifths: int
    time: tuple
    length: F
    voices: dict = field(default_factory=dict)
    pickup: bool = False


@dataclass
class Song:
    title: str
    arranger: str
    lyricist: str
    copyright: str
    tempo: str
    measures: list


def midi(p):
    return 12 * (p[2] + 1) + SEMITONE[p[0]] + p[1]


def spell(root, offset, near):
    """Every octave of a chord tone, spelled from its root, inside the MIDI range `near`."""
    letters, semis = offset
    step = STEPS[(STEPS.index(root[0]) + letters) % 7]
    pc = (SEMITONE[root[0]] + root[1] + semis) % 12
    alter = (pc - SEMITONE[step] + 6) % 12 - 6
    out = [(step, alter, o) for o in range(1, 6)]
    return [p for p in out if near[0] <= midi(p) <= near[1]]


def key_root(fifths, degree_fifths):
    """The note `degree_fifths` steps up the circle of fifths from the tonic, as (step, alter)."""
    i = 1 + fifths + degree_fifths
    return FIFTHS[i % 7], i // 7


def voicings(root, quality, rng):
    tones = QUALITIES[quality]
    perms = [rng.sample(tones, 4) for _ in range(12)]
    out = []
    for perm in perms:
        for _ in range(3):
            v = {}
            for name, tone in zip(VOICES, perm):
                opts = spell(root, tone, RANGE[name])
                if not opts:
                    break
                v[name] = rng.choice(opts)
            if len(v) == 4 and all(abs(p[1]) <= 1 for p in v.values()):
                out.append(v)
    return out


def pick(root, quality, prev, rng):
    def cost(v):
        m = {k: midi(p) for k, p in v.items()}
        c = 0
        if m["B"] > min(m[x] for x in "TLR"): c += 12
        if m["T"] < m["L"]: c += 7  # crossing is allowed, but is not the norm
        if m["R"] > m["L"]: c += 2
        if max(m.values()) - m["B"] > 26: c += 8
        if prev:
            c += sum(abs(m[k] - midi(prev[k])) for k in v) * .8
        return c + rng.random() * 9
    options = voicings(root, quality, rng) or voicings(root, "maj", rng)
    return min(options, key=cost) if options else dict(prev)


PATTERNS = {
    (4, 4): ["2 2", "1 1 1 1", "3/2 1/2 1 1", "4", "3 1", "1 1/2 1/2 1 1", "1/2 1/2 1/2 1/2 2", "1 2 1", "2 1 1",
             "3/4 1/4 3/4 1/4 2", "t1/3 t1/3 t1/3 1 2", "1 t2/3 t2/3 t2/3 1", "1/2 1 1/2 2", "3/2 1/2 2", "1 r1 2", "2 1 r1", "r1 1 1 1"],
    (3, 4): ["3", "2 1", "1 1 1", "1 2", "3/2 1/2 1", "1 1/2 1/2 1", "2 1/2 1/2", "1/2 1/2 1 1", "2 r1", "r1 1 1"],
    (2, 2): ["2 2", "1 1 2", "4", "3 1", "3/2 1/2 2", "1 1 1 1", "2 1 1", "r2 1 1", "2 r2"],
    (6, 8): ["3/2 3/2", "1 1/2 1 1/2", "3", "1/2 1/2 1/2 3/2", "3/2 1 1/2", "3/4 1/4 1/2 1 1/2", "3/2 1 r1/2"],
    (12, 8): ["3/2 3/2 3", "1 1/2 1 1/2 3/2 3/2", "3 3", "1/2 1/2 1/2 1 1/2 3", "3 1 1/2 3/2", "6"],
}


def parse(pattern):
    out = []
    for w in pattern.split():
        out.append((F(w.lstrip("rt")), w[0] == "r", w[0] == "t"))
    return out


def splits(d):
    """Ways to cut a held note in two, both writable as single notes."""
    return {F(2): (F(1), F(1)), F(3): (F(2), F(1)), F(4): (F(2), F(2)), F(1): (F(1, 2), F(1, 2)),
            F(3, 2): (F(1), F(1, 2))}.get(d)


def make_song(seed, bars=20):
    rng = random.Random(seed)
    fifths = rng.choice([-5, -4, -3, -3, -2, -2, -1, -1, 0, 1, 2, 3])
    time = rng.choice([(4, 4)] * 5 + [(3, 4)] * 2 + [(2, 2), (6, 8), (12, 8)])
    measures, prev, degree = [], None, 0
    change = rng.randrange(8, 16) if rng.random() < .4 else None
    pickup = rng.random() < .5
    for i in range(bars + pickup):
        if i == change:
            fifths += 1 if fifths > 3 else rng.choice([-5, 1, 2] if fifths > 0 else [1, 2])
        bar = F(time[0] * 4, time[1])
        if i == 0 and pickup:
            slots = [(F(1, 2) if time[1] == 8 else F(1), False, False)]
            m = Measure(fifths, time, slots[0][0], pickup=True)
        else:
            slots = parse(rng.choice(PATTERNS[time]))
            m = Measure(fifths, time, bar)
        if i == bars + pickup - 1:
            slots = [(bar, False, False)]
            degree = 1
        m.voices = {v: [] for v in VOICES}
        solo = rng.random() < .07 and len(slots) > 1  # lead alone, the others rest
        for dur, rest, trip in slots:
            if rest:
                for v in VOICES: m.voices[v].append(Event(None, dur))
                continue
            if rng.random() < .55 or prev is None:
                degree = degree - 1 if degree > 0 else rng.choice([0, 0, 1, 2, 3, 4, -1, -2])
                quality = rng.choice(["maj", "maj", "6"]) if degree == 0 else rng.choice(["7"] * 6 + ["min7", "dim7", "m6", "9"])
            root = key_root(fifths, degree)
            chord = pick(root, quality, prev, rng)
            movers, cut = {}, splits(dur)
            if cut and not trip and not solo:
                r = rng.random()
                if dur >= 1 and r < .10:
                    movers = {"B": pick(root, quality, chord, rng)["B"]}
                elif dur >= 2 and r < .28:  # a swipe: some parts move while the rest hold
                    other = pick(key_root(fifths, degree - 1), "7", chord, rng)
                    movers = {v: other[v] for v in rng.sample(VOICES, rng.choice([1, 2, 2, 3]))}
            for v in VOICES:
                if solo and v != "L":
                    m.voices[v].append(Event(None, dur, triplet=trip))
                elif v in movers and midi(movers[v]) != midi(chord[v]):
                    m.voices[v] += [Event(chord[v], cut[0]), Event(movers[v], cut[1])]
                else:
                    m.voices[v].append(Event(chord[v], dur, triplet=trip))
            prev = {**chord, **movers}
        measures.append(m)
    add_ties(measures, rng)
    add_lyrics(measures, rng)
    names = ["Moonlit River Tag", "Old Friends Again", "When Harmony Rings", "Star of the Lane", "My Lonesome Darling"]
    return Song(f"{rng.choice(names)} No. {seed}", f"Arr. by Test Arranger {seed}", "Words by A. Nonymous",
                f"© 2026 Quartet Workshop Project. Test page {seed}.", rng.choice(["Freely", "Moderately", "With a lilt"]), measures)


def add_ties(measures, rng):
    """Turn some barlines into held chords, for all voices or only some of them."""
    for a, b in zip(measures, measures[1:]):
        if rng.random() > .22: continue
        for v in rng.choice(["TLRB", "TLR", "TLRB", "B", "L", "TR"]):
            x, y = a.voices[v][-1], b.voices[v][0]
            if x.pitch and y.pitch and not x.triplet and not y.triplet:
                later = b.voices[v][1].pitch if len(b.voices[v]) > 1 else None
                if x.pitch != later or later is None:
                    y.pitch, x.tie = x.pitch, True


def add_lyrics(measures, rng):
    syllables, tied = [], False
    for m in measures:
        for e in m.voices["L"]:
            if e.pitch and not tied:
                if not syllables:
                    parts = rng.choice(WORDS).split("-")
                    kinds = ["single"] if len(parts) == 1 else ["begin"] + ["middle"] * (len(parts) - 2) + ["end"]
                    syllables = list(zip(parts, kinds))
                if rng.random() > .05: e.lyric = syllables.pop(0)  # otherwise a slurred extra note
            tied = bool(e.pitch) and e.tie
