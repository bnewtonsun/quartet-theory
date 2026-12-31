"""Checks a song file against the corrected score and the vocal settings. contract/README.md states the same rules in words."""
from bisect import bisect_right
from collections import Counter, defaultdict
from fractions import Fraction

from edits import semis

CLOSE = .002  # seconds, for times that were rounded


class Slight(str):
    """A problem that a listener would hardly notice, so the song can still be sung."""


def clock(tempo):
    """A function that turns quarter notes from the start of the song into seconds."""
    marks, seconds = [Fraction(t["at"]) for t in tempo], [0.0]
    for i in range(1, len(tempo)): seconds.append(seconds[-1] + float(marks[i] - marks[i - 1]) * 60 / tempo[i - 1]["bpm"])
    def at(beat):
        i = max(bisect_right(marks, beat) - 1, 0)
        return seconds[i] + float(beat - marks[i]) * 60 / tempo[i]["bpm"]
    return at


def fits(where, n):
    """Whether an adjustment is meant for this sung note."""
    facts = dict(voice=n["voice"], syllable=n.get("syllable"), word=n.get("word", "").lower(), **{"pass": n["pass"]})
    return (where.get("noteId", n["noteIds"][0]) in n["noteIds"]
            and ("at" not in where or (where["at"]["measureId"], Fraction(where["at"]["offset"])) == n["place"])
            and all(facts[k] == (v.lower() if k == "word" else v) for k, v in where.items() if k in facts))


def placed(sounds, stop):
    """The start of each sound in seconds from the start of a syllable whose sound stops at `stop`. None where the synthesizer decides."""
    return [-s["beforeBeat"] if "beforeBeat" in s else stop - s["beforeEnd"] if "beforeEnd" in s else None for s in sounds]


def syllables(sung, seconds):
    """Join each note with the notes that extend it. Adds when the syllable starts, when its sound stops, and the one that follows without a break."""
    groups = []
    for n in sung:
        if n.get("extends") and groups: groups[-1].append(n)
        else: groups.append([n])
    out = [dict(first=g[0], begin=seconds(g[0]["start"]), beats=(g[0]["start"], g[-1]["stop"]), gap=g[-1].get("gap", 0),
                stop=seconds(g[-1]["stop"]) - g[-1].get("gap", 0), sounds=g[0].get("phonemes", []), next=None) for g in groups]
    for a, b in zip(out, out[1:]):
        if a["beats"][1] == b["beats"][0] and not a["gap"]: a["next"] = b
    return out


def check_notes(voice, sung, notes, schedule, skipped):
    """One singer sings every note of the score in the order it is performed, with tied notes joined."""
    bad, covered, free = [], set(), Fraction(0)
    for n in sung:
        time = n["start"]
        if time < free: bad.append(f"song: {n['id']} starts before the note in front of it ends")
        for i, k in enumerate(n["noteIds"]):
            if k not in schedule.get(time, {}): bad.append(f"song: {k} is not sung by {voice} at {time}"); break
            if semis(notes[k]["pitch"]) != semis(n["pitch"]): bad.append(f"song: {n['id']} has the wrong pitch for {k}")
            if i and not notes[n["noteIds"][i - 1]]["tie"]: bad.append(f"song: {n['id']} joins notes that are not tied")
            covered.add(time)
            time += notes[k]["dur"]
        else:
            if time != n["stop"]: bad.append(f"song: {n['id']} should last {time - n['start']}")
            if notes[k]["tie"] and any(semis(notes[x]["pitch"]) == semis(n["pitch"]) for x in schedule.get(time, {})): bad.append(f"song: {n['id']} leaves out the note it is tied to")
        free = n["stop"]
    held = lambda t: any(n["start"] < t < n["stop"] for n in sung)  # a second line of a divided part
    return bad + [f"song: {voice} leaves out {' and '.join(ids)} at {t}" for t, ids in sorted(schedule.items()) if t not in covered | skipped and not held(t)]


def check_words(sung):
    bad, before, last_word = [], None, None
    for n, after in zip(sung, sung[1:] + [None]):
        if n.get("extends") and (not before or before["stop"] != n["start"]): bad.append(f"song: {n['id']} extends nothing")
        if n.get("syllable", 1) > 1 and (last_word is None or (last_word[0], last_word[1] + 1) != (n["word"], n["syllable"])):
            bad.append(f"song: {n['id']} needs the syllable before it")
        if not n.get("extends"): last_word = (n["word"], n["syllable"]) if "word" in n else None
        if (n.get("phraseEnd") == "end") != (after is None): bad.append(f"song: only the last note of a singer ends the song, not {n['id']}")
        if n.get("phraseEnd") == "rest" and after and after["start"] == n["stop"]: bad.append(f"song: no rest follows {n['id']}")
        before = n
    return bad


def check_timing(parts, adjustments):
    """Sounds stand in order, words that singers share are timed alike, and every adjustment is followed."""
    bad, shared = [], defaultdict(dict)
    for voice, sylls in parts.items():
        last = float("-inf")
        for s in sylls:
            n, starts = s["first"], [p.get("start") for p in s["sounds"]]
            times = [s["begin"] + t for t in starts if t is not None]
            if times != sorted(set(times)) or times and (times[0] <= last or times[-1] >= s["stop"] - CLOSE) or s["stop"] <= s["begin"]:
                bad.append(f"song: the sounds of {n['id']} are out of order or do not fit in its time")
            last = max([last] + times)
            if starts and starts[-1] is not None and s["next"] and (s["next"]["sounds"] or [{}])[0].get("start") is None:
                bad.append(f"song: {n['id']} has a timed ending, so {s['next']['first']['id']} needs a time for its first sound")
            mine = [a for a in adjustments if fits(a["where"], n)]
            for sounds in [a["phonemes"] for a in mine if "phonemes" in a][-1:]:
                want = placed(sounds, s["stop"] - s["begin"])
                same = [p["symbol"] for p in sounds] == [p["symbol"] for p in s["sounds"]]
                if not same or any((a is None) != (b is None) or a is not None and abs(a - b) > CLOSE for a, b in zip(want, starts)):
                    bad.append(f"song: {n['id']} does not follow the settings for its sounds")
            if "word" in n and not any({"voice", "noteId"} & a["where"].keys() and {"phonemes", "gap"} & a.keys() for a in mine):
                key = (*s["beats"], n["word"].lower(), n["syllable"], *(p["symbol"] for p in s["sounds"]))
                shared[key][voice] = (starts, s["gap"])
    for (start, _, word, *_), singers in shared.items():
        first, *others = singers.values()
        place = next(s["first"]["place"][0] for s in parts[next(iter(singers))] if s["beats"][0] == start)
        if any(gap != first[1] or any((a is None) != (b is None) or a is not None and abs(a - b) > CLOSE for a, b in zip(starts, first[0])) for starts, gap in others):
            bad.append(Slight(f"song: {' and '.join(singers)} sing '{word}' together in {place} but time it differently"))
    return bad


def check_song(song, settings, notes, sizes):
    """`notes` are those of the corrected score with their singers, and `sizes` is how long each measure lasts."""
    bad, settings, adjustments = [], settings or {}, (settings or {}).get("adjustments", [])
    if "order" in settings and settings["order"] != [m["measureId"] for m in song["order"]]: bad.append("song: does not follow the order in the settings")
    marks = [Fraction(t["at"]) for t in song["tempo"]]
    if marks[0] != 0 or marks != sorted(set(marks)): bad.append("song: the tempo must begin at 0 and go forward")
    time, passes, schedule, measures = Fraction(0), Counter(), defaultdict(lambda: defaultdict(dict)), {}
    for m in song["order"]:
        if m["measureId"] not in sizes: return bad + [f"song: the score has no measure {m['measureId']}"]
        if Fraction(m["at"]) != time: bad.append(f"song: {m['measureId']} should start at {time}")
        passes[m["measureId"]] += 1
        for k, n in notes.items():
            if n["measure"] != m["measureId"] or not n["pitch"]: continue
            schedule[n["singer"]][time + n["start"]][k] = n
            measures[k, time + n["start"]] = passes[m["measureId"]]
        time += sizes[m["measureId"]]
    voices = [p["voice"] for p in song["parts"]]
    if sorted(voices) != sorted(schedule): return bad + [f"song: needs one part each for {', '.join(sorted(schedule))}"]
    parts, seconds = {}, clock(song["tempo"])
    for part in song["parts"]:
        voice, sung = part["voice"], []
        for n in part["notes"]:
            start, k = Fraction(n["at"]), n["noteIds"][0]
            sung.append({**n, "voice": voice, "start": start, "stop": start + Fraction(n["duration"]), "pass": measures.get((k, start), 0),
                         "place": (notes[k]["measure"], notes[k]["start"]) if k in notes else None})
        skips = [a["where"] for a in adjustments if "skip" in a]
        skipped = {t for t, struck in schedule[voice].items() if all(any(
            fits(w, dict(voice=voice, noteIds=[k], place=(n["measure"], n["start"]), **{"pass": measures[k, t]})) for w in skips) for k, n in struck.items())}
        wrong = check_notes(voice, sung, notes, schedule[voice], skipped)
        bad += wrong or check_words(sung)
        for n in sung:
            if not wrong and n["id"] != f"{n['noteIds'][0]}.{n['pass']}": bad.append(f"song: {n['id']} should be called {n['noteIds'][0]}.{n['pass']}")
            if "wordFrom" in n and n["wordFrom"] not in set(voices) - {voice}: bad.append(f"song: {n['id']} borrows its word from nobody")
            if any(fits(w, n) for w in skips): bad.append(f"song: {n['id']} should be left out, as the settings say")
            for field in ("cents", "loudness", "gap"):
                want = [a[field] for a in adjustments if field in a and fits(a["where"], n)]
                if want and n.get(field) != want[-1]: bad.append(f"song: {n['id']} should have the {field} {want[-1]} from the settings")
            if "bends" in n:
                places = [n["start"], *(Fraction(b["at"]) for b in n["bends"]), n["stop"]]
                if places != sorted(set(places)): bad.append(f"song: the bends of {n['id']} are out of order or outside the note")
                if any("cents" in a and fits(a["where"], n) for a in adjustments): bad.append(f"song: {n['id']} should not bend, as the settings give its cents")
            ends = [a["phraseEnd"] for a in adjustments if "phraseEnd" in a and fits(a["where"], n)][-1:]
            if ends and n is not sung[-1] and ends[0] != ("phraseEnd" in n): bad.append(f"song: {n['id']} should {'' if ends[0] else 'not '}end a phrase, as the settings say")
        parts[voice] = syllables(sung, seconds)
    return bad or check_timing(parts, adjustments)
