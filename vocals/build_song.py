"""Builds the song file, which says what each singer sings, from a saved project.

Usage: python build_song.py song.barbershop [output file]
Without an output file it goes to Barbershop/song.json in your user folder, where the Synthesizer V script looks for it."""
import hashlib
import json
import math
import re
import sys
import tempfile
import zipfile
from bisect import bisect_right
from collections import Counter, defaultdict
from fractions import Fraction
from itertools import groupby
from pathlib import Path

from lxml import etree

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "contract"))
import performance  # noqa: E402
import validate  # noqa: E402
from edits import apply_edits, read_voices, semis  # noqa: E402
from song import Slight, clock, fits, placed  # noqa: E402

from pronounce import BEATS, HUMS, SINGABLE, VOWELS, begins_with_vowel, clean, look_up, shape, spelled, syllables, work_out  # noqa: E402

VERSION, SLIDING, BENDING, BALANCED, LOUD = "0.7", "0.12", "0.31", "0.34", "0.37"  # only a song with slides, with notes that are tuned again while they are held, with a balance that a person chose, or with a level for each singer, needs a newer script
BPM = 80  # when neither the score nor the settings give a tempo
FERMATA, BREATH = 2, 0.3

# Just tuning: cents from the piano's pitch to a pure interval above the root, which stays on the piano's pitch so that the key never drifts.
# Chords that are not listed stay as on the piano. The rules follow the Singing category of the Barbershop Harmony Society's judges; the numbers below them were chosen by ear.
MAJOR, SEVENTH = {"1": 0, "3": -14, "5": 2}, {"1": 0, "3": -14, "5": 2, "b7": -31}
PURE = {
    "major": MAJOR, "dominant-seventh": SEVENTH, "dominant-ninth": {**SEVENTH, "9": 4}, "added-ninth": {**MAJOR, "9": 4},
    "major-sixth": {**MAJOR, "6": -16}, "major-seventh": {**MAJOR, "7": -12},
    "minor": {"1": 0, "b3": 16, "5": 2}, "minor-seventh": {"1": 0, "b3": 16, "5": 2, "b7": 18},
    "minor-sixth": {"1": 0, "b3": -33, "5": 2, "6": -16}, "half-diminished-seventh": {"1": 0, "b3": 16, "b5": -17, "b7": 18},
}
HOME = 14  # cents: nobody moves the key note further, or the song seems to leave its key
AGAIN = 20  # cents: the most a singer moves a pitch that is sung again
SURE = 0.5  # a chord the analyzer is less sure of is not tuned

# Seconds. Measured in Synthesizer V or taken from its own timing, then rounded.
STOPS = dict.fromkeys(("p", "t", "k", "b", "d", "g"), .04)  # silent while the mouth is closed, so they are kept as short as can be
LEAD = {**STOPS, "tr": .13, "dr": .1, "dx": .03, "s": .09, "sh": .09, "f": .07, "th": .07, "ch": .08, "hh": .05}  # before the vowel, .06 for any other
PUFF = .07  # p, t and k at the start of a syllable, and what follows them there: they need their puff of air, or "tree" sounds like "dree"
TREE = [.14, .08]  # "t r", set by hand in Synthesizer V for "tree". The script also sings the two louder
ALONE = {"r": .12, "w": .1, "l": .1, "y": .1, "m": .09, "n": .09}  # sung consonants that stand alone before the vowel
CLUSTER = .05  # for each consonant of a group, except those listed above
TAIL = {**STOPS, "cl": .03, "dx": .03, "s": .1, "z": .09, "sh": .1, "zh": .09, "f": .08, "v": .07, "th": .08, "dh": .07, "ch": .08, "jh": .08}  # after the vowel
OPENING, OPENING_SHARE, OPENING_AT_MOST = .4, .3, .7  # when the "ae" of "now" becomes "aa": seconds after the beat, or this share of a short note, but before this share of the way to the next sound
HUM, HUM_SHARE = .08, .2  # when the "uh" of "dm" gives way to the hum, like the opening of "now"
NEAR = 8  # quarter notes, for `shares_words`
LAST_SINGABLE, INNER, OTHER, TURN = .12, .08, .06, .15
QUICK_TURN = .05  # the "ee" of "shine", set by hand in Synthesizer V: in "aa iy" with a consonant after it
HELD, HELD_AT_END, LONG = .35, .6, 1.5  # a singable last consonant where a phrase ends, on a syllable of at least LONG seconds
MOST_TAIL, MOST_GAP = .35, .4  # shares of a short note
MOST_LEAD, MOST_LEAD_AND_TAIL = .5, .4  # shares of the note before that the first sounds of a syllable can take, also when that note has last sounds of its own
LEAST_LEAD, LEAST_VOWEL = .6, .35  # but always this share of their full length, as long as the vowel before keeps this share of its note. Otherwise nobody hears them


def number(x): return str(Fraction(x))


def sha256(path): return hashlib.sha256(path.read_bytes()).hexdigest()


# What is printed

def read_touches(path):
    """What belongs to single notes or measures and the contract's own reading leaves out: words, fermatas, breaths, accents, slides, and what is under a slur."""
    found = dict(lyrics={}, touch=defaultdict(set), grace=[], cut={}, compound={}, ids=[])
    for part_number, part in enumerate(etree.parse(str(path)).getroot().iter("part")):
        cut, compound, small, slurs = False, False, False, {}
        for m in part.iter("measure"):
            if m.findtext("attributes/time/beat-type"): cut, compound = m.findtext("attributes/time/beat-type") == "2", int(m.findtext("attributes/time/beat-type")) >= 8
            if part_number == 0:
                found["ids"].append(m.get("id"))
                found["cut"][m.get("id")], found["compound"][m.get("id")] = cut, compound
            for el in m.iter("note"):
                if el.find("grace") is not None:
                    small = True
                    continue
                k = el.get("id")
                if small: found["grace"].append(k)
                small = False
                for lyric in el.iter("lyric"):
                    text = "".join(x.text or "" for x in lyric.iter("text"))
                    if word := HOLD if text.strip() == HOLD else clean(text): found["lyrics"].setdefault(k, {})[lyric.get("number", "1")] = (word, lyric.findtext("syllabic") or "single")
                if next(el.iter("fermata"), None) is not None: found["touch"][k].add("fermata")
                found["touch"][k] |= {x.tag for x in el.iterfind("notations/articulations/*")}
                if any(x.get("type") == "start" for tag in ("slide", "glissando") for x in el.iter(tag)): found["touch"][k].add("slide")
                line, marks = el.findtext("voice"), {(x.get("type"), x.get("number", "1")) for x in el.iterfind("notations/slur")}
                for (voice, number), under in list(slurs.items()):
                    if voice != line: continue
                    under.append(k)
                    if ("stop", number) in marks:
                        for x in slurs.pop((voice, number)): found["touch"][x].add("slurred")
                for kind, number in marks:
                    if kind == "start": slurs[line, number] = []  # the first note under a slur has a syllable of its own
    return found


def unfollowed(signs):
    """Jumps whose goal is not on the page: [(place, what is missing)]."""
    out = []
    for i, mine in enumerate(signs):
        if "dal-segno" in mine and not any("segno" in s for s in signs[:i + 1]): out.append((i, "D.S. without a segno sign before it"))
        if "to-coda" in mine and not any("coda" in s for s in signs[i + 1:]): out.append((i, "To Coda without a coda sign after it"))
    return out


def chosen_tempo(given, order, places, ids, sizes):
    """[(at, bpm)] for the tempo marks in the settings, each time they are passed. They replace what is printed."""
    score_at, t = {}, Fraction(0)
    for m in ids: score_at[m], t = t, t + sizes[m]
    chosen = sorted({score_at[x["at"]["measureId"]] + Fraction(x["at"]["offset"]): x["bpm"] for x in given}.items())
    now = lambda place: chosen[max(bisect_right([p for p, _ in chosen], place) - 1, 0)][1]
    changes = {}
    for m, at in zip(order, places):
        changes[at] = now(score_at[m])
        changes.update({at + p - score_at[m]: bpm for p, bpm in chosen if score_at[m] < p < score_at[m] + sizes[m]})
    return sorted(changes.items())


def make_tempo(steps, finish, fermata, held):
    """[{at, bpm}] from [(at, bpm)], with slower stretches under the fermatas."""
    places, out = [at for at, _ in steps], []
    for time in sorted(set(places) | {x for span in held for x in span if x < finish}):
        bpm = steps[bisect_right(places, time) - 1][1]
        bpm = round(min(400, max(10, bpm / (fermata if any(a <= time < b for a, b in held) else 1))), 3)
        if not out or out[-1]["bpm"] != bpm: out.append(dict(at=number(time), bpm=bpm))
    return out


def fermata_spans(starred):
    """Singers hold a fermata together, from the last of their notes to start until the first to end."""
    spans = []
    for a, b in sorted(starred):
        if spans and a < spans[-1][1]: spans[-1] = (max(a, spans[-1][0]), min(b, spans[-1][1]))
        else: spans.append((a, b))
    return spans


# Notes and words

def sing(voice, schedule, passes, skips, report):
    """The notes of one singer in order, with ties joined and one line chosen where a part divides."""
    out, used, busy = [], set(), Fraction(0)
    for time in sorted(schedule):
        struck = {k: n for k, n in schedule[time].items() if (time, k) not in used
                  and not any(fits(w, dict(voice=voice, noteIds=[k], place=(n["measure"], n["start"]), **{"pass": passes[k, time]})) for w in skips)}
        if not struck: continue
        if time < busy:  # a second line of a divided part, or a note that the page gives to another singer
            report["notes left out because another one is still held"] += struck
            continue
        pick = (min if voice == "B" else max)(struck, key=lambda k: (semis(struck[k]["pitch"]), k))
        if len(struck) > 1: report["divided"].append(pick)
        ids, stop, note = [pick], time + struck[pick]["dur"], struck[pick]
        while note["tie"]:
            after = next((k for k, n in schedule.get(stop, {}).items() if semis(n["pitch"]) == semis(note["pitch"]) and k not in ids), None)
            if not after: break
            used.update((stop, k) for k in schedule[stop])
            ids.append(after)
            note = schedule[stop][after]
            stop += note["dur"]
        busy = stop
        out.append(dict(id=f"{pick}.{passes[pick, time]}", noteIds=ids, voice=voice, start=time, stop=stop, pitch=struck[pick]["pitch"],
                        place=(struck[pick]["measure"], struck[pick]["start"]), **{"pass": passes[pick, time]}))
    return out


HOLD = "_"  # typed in place of a word: go on with the syllable before, whatever the others sing


def printed_words(sung, lyrics):
    """Join the printed syllables of one singer. {start: (word, syllable, how many, text)}

    The words of the verse whose turn it is are sung. A measure without any, as in a refrain, has the same words every time."""
    found, printed = [], defaultdict(set)
    for n in sung:
        for k in n["noteIds"]: printed[n["place"][0], n["pass"]] |= lyrics.get(k, {}).keys()
    for n in sung:
        there = printed[n["place"][0], n["pass"]]
        verse = str(n["pass"]) if str(n["pass"]) in there else min(there, default=None)
        for k in n["noteIds"]:
            if verse in lyrics.get(k, {}):
                if lyrics[k][verse][0] == HOLD: n["held"] = True
                else: found.append((n["start"], *lyrics[k][verse]))
                break
    groups, run = [], []
    for at, text, kind in found:
        if kind in ("single", "begin") and run:
            groups.append(run)
            run = []
        run.append((at, text))
        if kind in ("single", "end"):
            groups.append(run)
            run = []
    if run: groups.append(run)
    return {at: ("".join(t for _, t in g), i + 1, len(g), text, tuple(t for _, t in g)) for g in join_pieces(groups) for i, (at, text) in enumerate(g)}


def join_pieces(groups):
    """Put a word together whose hyphens the reader missed, such as 'voi' and 'ces'. Only when the same pieces are joined
    elsewhere in the song, or when a piece is no word by itself and the whole is a known word with that many syllables."""
    pieces = lambda run: tuple(t.lower() for g in run for _, t in g)
    joined = {pieces([g]) for g in groups if len(g) > 1}
    for i in range(len(groups)):
        for size in (2, 3, 4):
            if pieces(groups[i:i + size]) in joined and all(len(g) == 1 for g in groups[i:i + size]): groups[i:i + size] = [sum(groups[i:i + size], [])]
    spell = lambda run: ("".join(t for g in run for _, t in g), sum(map(len, run)))
    i = 0
    while i < len(groups):
        if not syllables(*spell(groups[i:i + 1])):
            for size in (2, 3, 4):
                a = next((a for a in range(max(0, i - size + 1), i + 1) if a + size <= len(groups) and syllables(*spell(groups[a:a + size]))), None)
                if a is None: continue
                groups[a:a + size] = [sum(groups[a:a + size], [])]
                i = a
                break
        i += 1
    return groups


def lenders_for(voice, notes, printed):
    """Whose words a singer shares in one measure, the best first. When the others sing different words at the same time, it is the one whose
    words fall on this singer's notes, and nobody who sings something else: a held "and" does not go with "When will you come"."""
    order = sorted(printed, key=lambda v: "LTRB".find(v) % 9)
    differ = lambda a, b: any(at in printed[b] and word.lower() != printed[b][at].lower() for at, word in printed[a].items())
    if not any(differ(a, b) for a in order for b in order): return order
    starts = {n["start"] for n in notes}
    fits = lambda v: sum(1 if at in starts else -1 for at in printed[v])
    agree = lambda v: sum(bool(printed[o]) and not differ(v, o) for o in order)
    first = max([v for v in order if printed[v]], key=lambda v: (fits(v), agree(v), {voice, v} in ({"T", "L"}, {"R", "B"})))
    return [first] + [v for v in order if v != first and not differ(first, v)]


def shares_words(n, own, other, lines):
    """Whether a singer with words of their own in this measure sings the other's word on a note that has none. Mostly the words of all stand
    between the staves, and a singer gets their own only where they part from the others. Then the note is no longer syllable, unless a slur says so
    or the words of the two differ nearby. Without any slurs in the song, they may not have been read, so the measures around it count too."""
    near = [m for m in lines if (abs(m["start"] - n["start"]) <= NEAR if not lines[0]["slurs"] else m["place"][0] == n["place"][0] and m["pass"] == n["pass"])]
    return not n["slurred"] and all(own[m["start"]][3].lower() == other[m["start"]][3].lower() for m in near if m["start"] in own and m["start"] in other)


def one_letter_off(a, b):
    """Whether two words of at least three letters differ in one letter, or one has a letter more."""
    if len(a) > len(b): a, b = b, a
    if a == b or len(a) < 3 or len(b) > len(a) + 1: return False
    i = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), len(a))
    return a[i:] == b[i + 1:] if len(a) < len(b) else a[i + 1:] == b[i + 1:]


def mend_words(printed, report):
    """A word that no dictionary has, one letter off from what another singer sings at the same moment, is that word: a stem ran through it on
    the page. Left alone, "doyn" would also keep the words after it from being shared."""
    for voice, own in printed.items():
        for at, (word, _, count, _, _) in list(own.items()):
            if count > 1 or word.lower() in BEATS or work_out((word,)): continue
            others = {there[at][0].lower(): there[at] for v, there in printed.items() if v != voice and at in there and there[at][2] == 1 and work_out((there[at][0],))}
            close = [found for other, found in others.items() if one_letter_off(word.lower(), other)]
            if len(close) == 1:
                own[at] = close[0]
                report["misread words"].append(f'"{word}" as "{close[0][0]}"')


def give_words(parts, lyrics, touch, report):
    """Every note gets a word, or goes on with the syllable before it. Words that are printed once are shared by all singers."""
    slurs = any("slurred" in marks for marks in touch.values())
    for sung in parts.values():
        for n in sung: n.update(slurs=slurs, slurred="slurred" in touch[n["noteIds"][0]])
    printed = {v: printed_words(sung, lyrics) for v, sung in parts.items()}
    mend_words(printed, report)
    bars = defaultdict(lambda: {v: {} for v in parts})  # {(measure, pass): {singer: {start: syllable}}}
    for v, sung in parts.items():
        for n in sung:
            if n["start"] in printed[v]: bars[n["place"][0], n["pass"]][v][n["start"]] = printed[v][n["start"]][3]
    for voice, sung in parts.items():
        own = printed[voice]
        with_words = {(n["place"][0], n["pass"]) for n in sung if n["start"] in own or "held" in n}
        before = last = None
        run = []  # the notes that sing the word so far
        notes = defaultdict(list)
        for n in sung: notes[n["place"][0], n["pass"]].append(n)
        lenders = {bar: lenders_for(voice, there, {v: words for v, words in bars[bar].items() if v != voice}) for bar, there in notes.items()}
        for n in sung:
            lender = voice if n["start"] in own else None
            if not lender and "held" not in n:
                alone = (n["place"][0], n["pass"]) in with_words
                lender = next((v for v in lenders[n["place"][0], n["pass"]] if n["start"] in printed[v] and (not alone or shares_words(n, own, printed[v], sung))), None)
            joined = before and before["stop"] == n["start"]
            if lender:
                word, syllable, count, text, pieces = printed[lender][n["start"]]
                sounds, sure = work_out(pieces) or (None, False)
                begun = syllable > 1 and last and [p.lower() for p in last[3]] == [p.lower() for p in pieces[:syllable - 1]] and last[1] == last[2] == syllable - 1
                if begun:  # printed for this singer up to here, and the rest only for another one
                    for i, m in enumerate(run): m.update(word=word, sounds=sounds and sounds[i], sure=sure, whole=word)
                run = run + [n] if begun or syllable > 1 and last and last[:3] == (word, syllable - 1, count) else [n]
                if syllable > 1 and len(run) == 1:  # the beginning of the word was not sung here
                    n.update(word=text, syllable=1)
                    last = None
                else:
                    n.update(word=word, syllable=syllable)
                    last = (word, syllable, count, pieces)
                n.update(sounds=sounds and sounds[syllable - 1], sure=sure, whole=word)
                if lender != voice: n["wordFrom"] = lender
            elif joined and ("word" in before or "extends" in before): n["extends"] = True
            else:
                report["notes without a word"].append(n["id"])
                last = None
            before = n
        spoken = [n for n in sung if "word" in n]
        for n in spoken:
            if not n["sounds"]: report["unknown words"].append(n["whole"])
            elif not n["sure"]: report["words sung as they are spelled"].append(n["whole"])
        for n, name in zip(spoken, spelled([n["word"] for n in spoken])):
            if name and n["word"].lower() in BEATS: n["sounds"] = look_up(n["word"])[-1]
        for n, after in zip(spoken, spoken[1:]):  # "thee" air, but "thuh" blackbird
            if n["word"].lower() == "the" and n["sounds"] == ["dh", "ax"] and begins_with_vowel(after["word"], after["sounds"]): n["sounds"] = ["dh", "iy"]


# Tuning and balance

def pure(c, m, voice, tonic):
    """Cents for one singer of a chord. The melody only lowers a major third. Its other notes stay on the piano's pitch."""
    cents = PURE.get(c["quality"], {}).get(m["degree"], 0) if c["confidence"] >= SURE else 0
    if voice == "L" and m["degree"] != "3": return 0
    return max(-HOME, min(HOME, cents)) if m["pitch"] % 12 == tonic else cents


def settle(cents, repeats):
    """The nearest tuning in which no repeated pitch moves by more than AGAIN. `repeats` holds pairs of places in `cents`."""
    push = [0] * len(repeats)
    for _ in range(500):
        most = 0
        for i, (a, b) in enumerate(repeats):
            way = cents[b] - cents[a] + 2 * push[i]
            new = (way - max(-AGAIN, min(AGAIN, way))) / 2
            cents[a] += new - push[i]
            cents[b] -= new - push[i]
            most, push[i] = max(most, abs(new - push[i])), new
        if most < .01: break
    return cents


def just_tuning(voice, sung, under, notes, tonics):
    """Gives each note its `cents`, and `bends` where the chord changes while the note is held."""
    spans = []  # (note, start, stop, cents), one for each chord under a note
    for n in sung:
        time, mine = n["start"], []
        for k in n["noteIds"]:
            for c, m in under[k]:
                begin = time + max(Fraction(0), Fraction(c["offset"]) - notes[k]["start"])
                mine.append((n, begin, begin + Fraction(c["duration"]), pure(c, dict(m, pitch=semis(n["pitch"])), voice, tonics[c["id"]])))
            time += notes[k]["dur"]
        if voice == "L" and mine:  # the melody never moves within a note
            lasts = Counter()
            for _, begin, stop, cents in mine: lasts[cents] += stop - begin
            mine = [(n, n["start"], n["stop"], max(lasts, key=lasts.get))]  # the first of equals
        spans += sorted(mine, key=lambda x: x[1])
        n["cents"] = 0
    repeats = [(i, i + 1) for i, (a, b) in enumerate(zip(spans, spans[1:])) if a[0] is not b[0] and min(a[2], a[0]["stop"]) == b[1] and semis(a[0]["pitch"]) == semis(b[0]["pitch"])]
    tuned, last = settle([float(x[3]) for x in spans], repeats), None
    for (n, begin, _, _), cents in zip(spans, tuned):
        cents = math.floor(cents + .5)
        if n is not last: n["cents"], now = cents, cents
        elif abs(cents - now) > 2:
            n.setdefault("bends", []).append(dict(at=number(begin), cents=cents))
            now = cents
        last = n


def tune(parts, notes, analysis, follow, printed):
    """Cents and loudness, from the chord under each note and from what is printed. A note that lasts through several chords has the average loudness.

    Returns how loud each singer is on average, in decibels under the loudest one, which the loudness of the notes leaves out. Empty without a balance to follow."""
    averages, balanced = {}, set()
    under, length, tonics = defaultdict(list), {}, {}
    for c in analysis["chords"]:
        length[c["id"]] = Fraction(c["duration"])
        tonics[c["id"]] = semis(analysis["keys"][c["keyIndex"]]["tonic"] + "4") % 12 if "keyIndex" in c else None
        for m in c["members"]: under[m["noteId"]].append((c, m))
    for voice, sung in parts.items():
        just_tuning(voice, sung, under, notes, tonics)
        for n in sung:
            found = [x for k in n["noteIds"] for x in under[k]]
            if found and all("level" in m for _, m in found):
                n["level"] = float(sum(m["level"] * length[c["id"]] for c, m in found) / sum(length[c["id"]] for c, _ in found))
                if any("balanceFrom" in c for c, _ in found): n["balance"] = round(n["level"], 1) + 0.0
        if follow and any("level" in n for n in sung): balanced.add(voice)
        if any(printed(voice, n) for n in sung):
            for n in sung: n.setdefault("level", 0)
        known = [n for n in sung if "level" in n]
        for n in known: n["level"] = n["level"] * follow + printed(voice, n)
        total = float(sum(n["stop"] - n["start"] for n in known))
        average = sum(n["level"] * float(n["stop"] - n["start"]) for n in known) / total if known else 0
        for n in known: n["loudness"] = round(max(-24, min(24, n["level"] - average)), 1) + 0.0
        averages[voice] = average
    return {v: round(max(-48, a - max(averages.values())), 1) + 0.0 for v, a in averages.items()} if balanced == set(parts) else {}


def printed_loudness(bars, touch, parts_of):
    """A function that gives the decibels that printed marks add to a note. What holds where the note begins counts for all of it."""
    levels = {p: performance.loudness(bars, p) for p in set(parts_of.values())}
    stress = {p: performance.stress(bars, p) for p in levels}

    def at(voice, n):
        course, hits = levels[parts_of[voice]], stress[parts_of[voice]]
        own = max((performance.RULES["stress"].get(x, 0) for x in touch[n["noteIds"][0]]), default=0)
        return course[bisect_right([p for p, _ in course], n["start"]) - 1][1] + max(hits.get(n["start"], 0), own)
    return at


def slide(parts, touch):
    """Where a slide is printed, the end of the note goes to the pitch of the next one."""
    for sung in parts.values():
        for n, after in zip(sung, sung[1:]):
            if "slide" in touch[n["noteIds"][-1]] and after["start"] == n["stop"] and semis(after["pitch"]) != semis(n["pitch"]): n["slideTo"] = after["pitch"]


# Timing

def lead_lengths(before):
    """How long each sound before the vowel lasts."""
    lengths = [LEAD.get(s, ALONE.get(s, .06) if len(before) == 1 else CLUSTER) for s in before]
    if before == ["t", "r"]: return TREE
    return [PUFF] * len(before) if before and before[0] in ("p", "t", "k") else lengths


def lead_times(before, share):
    """When each sound before the vowel starts, in seconds before the beat."""
    lengths = lead_lengths(before)
    return [sum(lengths[i:]) * share for i in range(len(lengths))]


def tail_lengths(after, hold, vowel=""):
    """How long each sound after the vowel lasts."""
    out = []
    for i, s in enumerate(after):
        last = i == len(after) - 1
        if s in VOWELS: out.append(QUICK_TURN if (vowel, s) == ("aa", "iy") and not last else TURN)
        elif last and s in SINGABLE and hold: out.append(hold)
        elif last: out.append(LAST_SINGABLE if s in SINGABLE or s == "r" else TAIL.get(s, OTHER))
        else: out.append(TAIL.get(s, INNER) if s in SINGABLE or s == "r" or s in TAIL else OTHER)
    return out


def set_gaps(parts, touch, lyrics, short, adjustments, breath, seconds):
    """Mark where phrases end, and cut staccato notes short. What is printed for one singer is done by all who end a syllable there.

    A breath mark inside a word of any verse is not followed: it holds for all verses, so it was misread. A person can still ask for a breath there."""
    ends, resting, cut = defaultdict(list), defaultdict(list), {}
    for sung in parts.values():
        kinds = set()  # of the printed syllable in each verse, which can go on over several notes
        for n, after in zip(sung, sung[1:] + [None]):
            kinds = {kind for k in n["noteIds"] for text, kind in lyrics.get(k, {}).values() if text != HOLD} or kinds
            wish = [a["phraseEnd"] for a in adjustments if "phraseEnd" in a and fits(a["where"], n)][-1:]
            finishes, joined = not after or "extends" not in after, after and after["start"] == n["stop"]
            if not after: n["phraseEnd"] = "end"
            elif wish == [False]: pass
            elif not joined: n["phraseEnd"] = "rest"
            elif wish: n["phraseEnd"] = "breath"
            elif finishes and any("fermata" in touch[k] for k in n["noteIds"]): n["phraseEnd"] = "fermata"
            share = min((short[x] for x in touch[n["noteIds"][-1]] if x in short), default=1)
            if share < 1 and finishes: cut[n["start"], n["stop"]] = min(share, cut.get((n["start"], n["stop"]), 1))
            if not joined and wish != [False]: resting[n["stop"]].append(n)
            if joined and finishes and wish != [False]: ends[n["stop"]].append((n, bool(wish), any(touch[k] & {"breath-mark", "caesura"} for k in n["noteIds"]), bool(kinds & {"begin", "middle"})))
    for stop, notes in ends.items():
        if not any(asked for _, asked, *_ in notes) and (not any(marked for _, _, marked, _ in notes) or any(within for *_, within in notes)): continue
        gap = round(min([breath] + [MOST_GAP * (seconds(stop) - seconds(n["start"])) for n in [*(n for n, *_ in notes), *resting[stop]]]), 3)
        for n, *_ in notes: n.update(phraseEnd="breath", gap=gap)
        for n in resting[stop]: n["gap"] = gap  # whoever has a rest there stops with the others
    for sung in parts.values():
        for n, after in zip(sung, sung[1:] + [None]):
            share = cut.get((n["start"], n["stop"]), 1)
            if share < 1 and not (after and "extends" in after):
                n["gap"] = max(n.get("gap", 0), min(5, round((1 - share) * (seconds(n["stop"]) - seconds(n["start"])), 3)))
    # The rules above go by notes, and singers can divide the same syllable into different notes. They still stop together.
    together = defaultdict(list)
    for sung in parts.values():
        for s in group(sung, seconds): together[s["key"]].append(s["notes"][-1])
    for lasts in together.values():
        if any(n.get("gap") for n in lasts):
            gap = min(n.get("gap") or round(MOST_GAP * (seconds(n["stop"]) - seconds(n["start"])), 3) for n in lasts)
            for n in lasts: n["gap"] = gap
    for sung in parts.values():
        for n in sung:
            for a in adjustments:
                if "gap" in a and fits(a["where"], n): n["gap"] = a["gap"]


def group(sung, seconds):
    """Join each note with those that extend it, and say when the syllable starts and when its sound stops."""
    out = []
    for n in sung:
        if n.get("extends") and out: out[-1]["notes"].append(n)
        else: out.append(dict(notes=[n]))
    for s in out:
        first, last = s["notes"][0], s["notes"][-1]
        s.update(first=first, begin=seconds(first["start"]), stop=seconds(last["stop"]) - last.get("gap", 0), next=None, follower=None, room=float("inf"),
                 key=(first["start"], last["stop"], first.get("word", "").lower(), first.get("syllable"), tuple(first.get("sounds") or ())))
        s["seconds"] = s["stop"] - s["begin"]
    for a, b in zip(out, out[1:]):
        sounds, own = a["first"].get("sounds"), b["first"].get("sounds")
        ends = not sounds or bool(shape(sounds)[2])
        least = min(LEAST_LEAD * sum(lead_lengths(shape(own)[0])), (1 - LEAST_VOWEL - (.1 if ends else 0)) * a["seconds"]) if own else 0
        b["room"] = b["begin"] - a["stop"] + max((MOST_LEAD_AND_TAIL if ends else MOST_LEAD) * a["seconds"], least)
        a["follower"] = b
        if a["notes"][-1]["stop"] == b["first"]["start"] and not a["notes"][-1].get("gap"): a["next"] = b
    return out


def place_sounds(parts, adjustments, seconds):
    """Time every sound. Singers with the same syllable at the same time are timed as one."""
    lines = [group(sung, seconds) for sung in parts.values()]
    every = [s for line in lines for s in line]
    for s in every:
        chosen = [a["phonemes"] for a in adjustments if "phonemes" in a and fits(a["where"], s["first"])][-1:]
        s["chosen"] = chosen[0] if chosen else None
    together = lambda: [list(g) for _, g in groupby(sorted(every, key=lambda s: tuple(map(str, s["key"]))), key=lambda s: s["key"])]
    for singers in together():
        room = min(s["room"] for s in singers)
        for s in singers:
            sounds = s["first"].get("sounds")
            s["lead"] = None
            if s["chosen"]:
                s["times"] = [(x["symbol"], t) for x, t in zip(s["chosen"], placed(s["chosen"], s["seconds"]))]
                s["lead"] = None if s["times"][0][1] is None else max(0, -s["times"][0][1])
            elif sounds:
                before, vowel, after = shape(sounds)
                need = sum(lead_lengths(before))
                leads = lead_times(before, min(1, max(room, .01) / need) if before else 1)
                s["times"] = [(x, -t) for x, t in zip(before, leads)] + [(vowel, 0)]
                s["after"], s["lead"] = after, leads[0] if leads else 0
    ours = [[s for s in singers if not s["chosen"] and s["first"].get("sounds")] for singers in together()]
    ours = [mine for mine in ours if mine]
    # A sound that ends a syllable is left to the synthesizer when it also times the next word. That can pass
    # from word to word, because a syllable with only a vowel then has no time for its first sound either.
    changed = True
    while changed:
        changed = False
        for mine in ours:
            if not mine[0]["after"] and mine[0]["times"][-1][1] is not None and any(s["next"] and s["next"]["lead"] is None for s in mine):
                changed = True
                for s in mine:
                    s["times"][-1] = (s["times"][-1][0], None)
                    if len(s["times"]) == 1: s["lead"] = None
    for mine in ours:
        if not mine[0]["after"]: continue
        followers = [s["next"] for s in mine if s["next"]]
        untimed = any(f["lead"] is None for f in followers)
        # The first sounds of the next syllable can begin before a short gap does.
        reserve = max(0, *((s["follower"]["lead"] or 0) - (s["follower"]["begin"] - s["stop"]) if s["follower"] else 0 for s in mine))
        ends = {s["notes"][-1].get("phraseEnd") for s in mine}
        length, after = min(s["seconds"] for s in mine), mine[0]["after"]
        hold = 0 if None in ends or length < LONG else HELD_AT_END if ends == {"end"} else HELD
        opens = after[:2] == ["aa", "uh"] and mine[0]["times"][-1][0] == "ae"
        if opens:
            after = after[1:]
        if mine[0]["first"]["sounds"][-1] in HUMS:
            for s in mine: s["times"].append((after[0], None if untimed else min(HUM, HUM_SHARE * s["seconds"])))
            continue
        lengths = tail_lengths(after, hold, mine[0]["times"][-1][0])
        most = min(MOST_TAIL * length, max((1 - LEAST_VOWEL) * length - reserve, .1 * length))
        share = min(1, max(most, .01) / sum(lengths))
        for s in mine:
            for i, x in enumerate(after):
                late = s["seconds"] - reserve - sum(lengths[i:]) * share
                if opens and i == 0: s["times"].append(("aa", None if untimed else min(OPENING, OPENING_SHARE * s["seconds"], OPENING_AT_MOST * late)))
                s["times"].append((x, None if untimed else late))
    for s in every:
        if "times" in s: s["first"]["phonemes"] = [dict(symbol=x, **({} if t is None else {"start": round(t, 4) + 0.0})) for x, t in s["times"]]


# The whole song

FIELDS = ("id", "noteIds", "at", "duration", "pitch", "cents", "bends", "word", "syllable", "wordFrom", "extends", "phonemes", "loudness", "balance", "phraseEnd", "gap", "slideTo")


def make(folder):
    """(song, report) for a saved project that has been unpacked in this folder."""
    fixed, report = folder / "corrected", defaultdict(list)
    path = folder / "vocals/settings.json"
    settings = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    adjustments = settings.get("adjustments", [])
    notes, lengths = validate.read_score(fixed / "score.musicxml")
    reading = folder / "reading.json"
    voices = read_voices(notes, json.loads(reading.read_text(encoding="utf-8")) if reading.exists() else None)
    _, notes = apply_edits([], notes, lengths, voices)
    sizes, found = validate.measure_sizes(notes, lengths), read_touches(fixed / "score.musicxml")
    signs, marks = performance.read_marks(fixed / "score.musicxml")
    ids, touch, follow = found["ids"], found["touch"], settings.get("followMarks", True)

    order = settings.get("order") or [ids[i] for i in performance.play_order([signs[m] for m in ids])]
    if "order" not in settings:
        report["jumps that were not followed"] += [f"{what} ({ids[i]})" for i, what in unfollowed([signs[m] for m in ids])]
        report["jumps that were not followed"] += [f"{text} ({m})" for m in ids for _, _, text in marks[m] if re.search(r"\bD\.? ?[CS]\b", text, re.I)]
    places, time, schedule, passes, count = [], Fraction(0), defaultdict(lambda: defaultdict(dict)), {}, Counter()
    by_measure = defaultdict(list)
    for k, n in notes.items():
        if n["pitch"]: by_measure[n["measure"]].append((k, n))
    for m in order:
        places.append(time)
        count[m] += 1
        for k, n in by_measure[m]:
            schedule[n["singer"]][time + n["start"]][k] = n
            passes[k, time + n["start"]] = count[m]
        time += sizes[m]

    skips = [a["where"] for a in adjustments if "skip" in a]
    singers = [v for v in dict.fromkeys(voices.values()) if v in schedule]
    parts = {v: sing(v, schedule[v], passes, skips, report) for v in singers}
    starred = [(at, at + notes[k]["dur"]) for (k, at) in passes if "fermata" in touch[k]]
    bars = [dict(at=at, size=sizes[m], cut=found["cut"][m], compound=found["compound"][m], marks=marks[m] if follow else [], onsets=[n["start"] for _, n in by_measure[m]],
                 held=[n["start"] + n["dur"] for k, n in by_measure[m] if "fermata" in touch[k]]) for m, at in zip(order, places)]
    if "tempo" in settings: steps = chosen_tempo(settings["tempo"], order, places, ids, sizes)
    else:
        page = [dict(marks=marks[m], cut=found["cut"][m]) for m in ids]
        if "speed" not in settings and not performance.main_speed(page, 0): report["tempo"].append(f"none is given, so {BPM} is used")
        main = performance.main_speed(page, BPM)
        steps = [(at, bpm * settings.get("speed", main) / main) for at, bpm in performance.paces(bars, main)]
    tempo = make_tempo(steps, time, settings.get("fermata", FERMATA), fermata_spans(starred))
    seconds = clock(tempo)

    give_words(parts, found["lyrics"], touch, report)
    report["grace notes that are not sung"] += found["grace"]
    if follow: slide(parts, touch)
    analysis = json.loads((fixed / "analysis.json").read_text(encoding="utf-8")) if (fixed / "analysis.json").exists() else dict(chords=[], keys=[])
    printed = printed_loudness(bars, touch if follow else defaultdict(set), {v: part for (part, _), v in voices.items()})
    levels = tune(parts, notes, analysis, settings.get("followLevels", 1), printed)
    set_gaps(parts, touch, found["lyrics"], performance.RULES["short"] if follow else {}, adjustments, settings.get("breath", BREATH), seconds)
    place_sounds(parts, adjustments, seconds)
    everything = [n for sung in parts.values() for n in sung]
    for a in adjustments:
        found = [n for n in everything if fits(a["where"], n)]
        for n in found:
            n.update({k: a[k] for k in ("cents", "loudness") if k in a})
            if "cents" in a: n.pop("bends", None)
        if not found and "skip" not in a: report["settings that fit no note"].append(json.dumps(a["where"]))
    for n in everything: n.update(at=number(n["start"]), duration=number(n["stop"] - n["start"]))
    song = dict(contractVersion=LOUD if levels else BALANCED if any("balance" in n for n in everything) else BENDING if any("bends" in n for n in everything) else SLIDING if any("slideTo" in n for n in everything) else VERSION, scoreSha256=sha256(fixed / "score.musicxml"))
    if analysis["chords"]: song["analysisSha256"] = sha256(fixed / "analysis.json")
    if path.exists(): song["settingsSha256"] = sha256(path)
    song.update(order=[dict(measureId=m, at=number(t)) for m, t in zip(order, places)], tempo=tempo,
                parts=[dict(voice=v, **(dict(level=levels[v]) if levels else {}), notes=[{f: n[f] for f in FIELDS if f in n} for n in sung]) for v, sung in parts.items()])
    return song, {k: list(dict.fromkeys(v)) for k, v in report.items() if v}


class Fault(str):
    """A problem in words for a programmer, with the place in the music: a measure id with its printed number, and a singer, or None.

    `lengths` has (singer, quarter notes, quarter notes in the measure) for each line there that does not add up. Without one, the notes are hardly the reason."""
    measure = number = voice = None
    lengths = ()


def find_place(problem, folder):
    """The problem with the first measure and singer that it names."""
    fault, numbers = Fault(problem), {m.get("id"): m.get("number") for m in etree.parse(str(folder / "corrected/score.musicxml")).getroot().iter("measure")}
    notes, sizes = validate.read_score(folder / "corrected/score.musicxml")
    reading = folder / "reading.json"
    singers = read_voices(notes, json.loads(reading.read_text(encoding="utf-8")) if reading.exists() else None)
    for word in re.findall(r"[^\s,;:']+", problem):
        note = notes.get(word) or notes.get(re.sub(r"\.\d+$", "", word))
        if note: fault.voice = fault.voice or singers.get((note["part"], note["voice"]))
        fault.measure = fault.measure or (note["measure"] if note else word if word in numbers else None)
    fault.number, full, lines = numbers.get(fault.measure), sizes.get(fault.measure), defaultdict(set)
    for n in notes.values():
        if n["measure"] == fault.measure and (n["part"], n["voice"]) in singers: lines[singers[n["part"], n["voice"]]].add((n["start"], n["dur"]))
    if full: fault.lengths = [(voice, total, full) for voice, line in lines.items() if (total := sum(d for _, d in line)) != full]
    return fault


def build(project, out):
    """Write the song file of a project, and check it against the contract. Returns (problems, report). Slight problems are only printed."""
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(project)
        if folder.is_file():
            zipfile.ZipFile(project).extractall(tmp)
            folder = Path(tmp)
        song, report = make(folder)
        draft = Path(tmp) / "song-draft.json"
        draft.write_text(json.dumps(song, indent=1), encoding="utf-8", newline="\n")
        found = validate.check(folder, draft)
        for problem in found:
            if isinstance(problem, Slight): print(problem, file=sys.stderr)
        problems = [find_place(p, folder) for p in found if not isinstance(p, Slight)]
        if not problems:
            Path(out).parent.mkdir(parents=True, exist_ok=True)
            Path(out).write_bytes(draft.read_bytes())
    return problems, report


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3): sys.exit(__doc__)
    target = sys.argv[2] if len(sys.argv) > 2 else Path.home() / "Barbershop/song.json"
    wrong, remarks = build(sys.argv[1], target)
    for what, items in remarks.items(): print(f"{what}: {', '.join(items)}")
    print("\n".join(["No song file was written:"] + wrong) if wrong else f"Wrote {target}")
    sys.exit(bool(wrong))
