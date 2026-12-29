"""Follows corrections.json step by step. contract/README.md states the same rules in words."""
import copy
from fractions import Fraction
from itertools import groupby

from performance import check_signs, is_known, signs_text

NAMES = ("chord-name", "key", "melody")  # these fields belong to a place in the score, not to a note
SEMITONE = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)


def semis(p, octave=True):
    name, o = (p[:-1], int(p[-1])) if octave else (p, 0)
    return SEMITONE[name[0]] + name.count("#") - name[1:].count("b") + 12 * o


def is_ai(edit): return edit.get("by", {}).get("kind") == "ai"


def matter(edit):
    """What an edit decides about its note. Each verse has words of its own."""
    return f"lyric {edit['verse']}" if edit.get("field") == "lyric" and edit.get("verse", 1) > 1 else edit.get("field")


def is_applied(edit): return edit.get("status", "applied") == "applied"


def read_voices(notes, reading=None):
    """{(part, voice): singer id}. Without a reading report, four lines in order are tenor, lead, baritone and bass."""
    if reading: return {(v["part"], v["voice"]): v["id"] for v in reading["voices"]}
    lines = sorted({(n["part"], n["voice"]) for n in notes.values() if n["pitch"]}, key=lambda line: (len(line[0]), line[0], int(line[1])))
    return dict(zip(lines, "TLRB" if len(lines) == 4 else [f"V{i + 1}" for i in range(len(lines))]))


class Score:
    """The notes and rests while the edits are applied: {id: measure, singer, start, dur, pitch, tie}, in quarter notes.

    Notes that one singer's line holds at the same moment, as in a divided part, share a `strike` and move together."""

    def __init__(self, notes, lengths, voices):
        self.lengths, self.singers = lengths, set(voices.values())
        self.notes = {k: dict(measure=n["measure"], singer=voices.get((n["part"], n["voice"])), start=n["start"], dur=n["dur"], pitch=n["pitch"],
                              tie=n["tie"], strike=(n["part"], n["voice"], n["measure"], n["start"])) for k, n in notes.items()}
        self.touched = set()
        self.room = {(m, s): max([length or 0] + [end(n) for n in self.sung(m, s)]) for m, length in lengths.items() for s in self.singers}

    def sung(self, measure, singer):
        return sorted((n for n in self.notes.values() if (n["measure"], n["singer"]) == (measure, singer) and n["pitch"]), key=lambda n: n["start"])

    def strikes(self, measure, singer):
        """[(start, end, notes)] for each moment at which this singer's line begins a note"""
        groups = [list(g) for _, g in groupby(self.sung(measure, singer), key=lambda n: (n["start"], n["strike"]))]
        return [(g[0]["start"], max(map(end, g)), g) for g in groups]

    def insert(self, edit):
        """Rests give way to the new note. A note that is in the way moves later, only as far as it has to."""
        if "at" not in edit:  # versions before 0.4 had no place for it
            self.notes[edit["noteId"]] = dict(measure=None, singer=None, start=Fraction(0), dur=Fraction(0), pitch=edit.get("after"), tie=False, strike=edit["id"])
            return
        measure, singer = edit["at"]["measureId"], edit["voice"]
        new = dict(measure=measure, singer=singer, start=Fraction(edit["at"]["offset"]), dur=Fraction(edit["duration"]), pitch=edit["after"], tie=False, strike=edit["id"])
        if any(n["start"] < new["start"] < end(n) for n in self.sung(measure, singer)): raise ValueError("starts in the middle of another note")
        free = end(new)
        for start, stop, notes in self.strikes(measure, singer):
            if start < new["start"]: continue
            for n in notes: n["start"] = max(start, free)
            free = max(start, free) + stop - start
        self.notes[edit["noteId"]] = new
        self.touched.add((measure, singer))

    def change(self, edit):
        note, field, after = self.notes[edit["noteId"]], edit.get("field"), edit.get("after")
        if edit["op"] == "delete": note.update(pitch=None, tie=False)  # leaves a rest of the same length
        elif edit["op"] == "confirm": pass
        elif field == "pitch": note["pitch"] = after  # also turns a rest into a note
        elif field == "tie":
            note["tie"] = after == "start"
            if note["tie"] and not self.is_tied(note):
                note["tie"] = False
                raise ValueError(f"ties {edit['noteId']} to nothing, because no note of the same pitch follows it directly")
        elif field == "voice":  # keeps its time, loses its ties, and leaves a rest behind
            if after not in self.singers: raise ValueError(f"names an unknown singer {after}")
            note.update(singer=after, tie=False, strike=edit["id"])
            self.touched.add((note["measure"], after))
        elif field == "duration":  # everything after it in this voice moves by the difference
            difference = Fraction(after) - note["dur"]
            struck = [n for n in self.sung(note["measure"], note["singer"]) if (n["strike"], n["start"]) == (note["strike"], note["start"])]
            for n in self.notes.values():
                if (n["measure"], n["singer"]) == (note["measure"], note["singer"]) and n["start"] > note["start"]: n["start"] += difference
            for n in struck or [note]: n["dur"] = Fraction(after)
            self.touched.add((note["measure"], note["singer"]))

    def is_tied(self, note):
        """Whether the tie that begins here holds: the singer's next note has the same sound and follows without a gap."""
        if not note["tie"] or not note["pitch"]: return False
        measure, start, order = note["measure"], end(note), list(self.lengths)
        if start >= max(end(n) for n in self.notes.values() if n["measure"] == measure):
            following = order[order.index(measure) + 1:]
            if not following: return False
            measure, start = following[0], 0
        return any(n["start"] == start and semis(n["pitch"]) == semis(note["pitch"]) for n in self.sung(measure, note["singer"]))

    def value(self, note_id, field):
        note = self.notes[note_id]
        return {"pitch": note["pitch"] or "", "voice": note["singer"], "duration": note["dur"], "tie": "start" if self.is_tied(note) else ""}.get(field)

    def follow(self, edit):
        """Apply one edit, or raise ValueError and say why it does not fit."""
        note_id, field = edit["noteId"], edit.get("field")
        if edit["op"] == "insert":
            if note_id in self.notes: raise ValueError("inserts a note that already exists")
            if "at" in edit and (edit["at"]["measureId"] not in self.lengths or edit["voice"] not in self.singers):
                raise ValueError("needs a measure and a singer that the score has")
            return self.insert(edit)
        if note_id not in self.notes: raise ValueError(f"refers to unknown note {note_id}")
        if edit["op"] == "delete" and not self.notes[note_id]["pitch"]: raise ValueError(f"deletes {note_id}, which is a rest")
        before, now = edit.get("before", ""), self.value(note_id, field)
        if field in ("pitch", "tie") and before != now or field in ("voice", "duration") and before and (Fraction(before) if field == "duration" else before) != now:
            raise ValueError(f"expects {before or NOTHING[field]} but {note_id} is {now or NOTHING[field]}")
        self.change(edit)

    def crowded(self):
        for measure, singer in sorted(self.touched):
            strikes = self.strikes(measure, singer)
            if any(a[1] > b[0] for a, b in zip(strikes, strikes[1:])): yield f"{singer} sings two notes at once in {measure}"
            if strikes and self.lengths[measure] and strikes[-1][1] > self.room[measure, singer]: yield f"{singer} has too many beats in {measure}"


NOTHING = {"pitch": "a rest", "tie": "no tie"}


def end(note): return note["start"] + note["dur"]


class Person:
    """What a person has decided. An AI can only propose something else."""

    def __init__(self): self.fields, self.silences = set(), []

    def decide(self, edit, note):
        """Take note of an edit that a person made to this note."""
        if edit["op"] == "delete": self.silences.append(dict(note))
        self.fields.update((edit["noteId"], f) for f in (("pitch", "duration", "voice") if edit["op"] in ("insert", "delete") else (matter(edit),)))

    def refuse(self, edit):
        """Take note of a proposal that a person turned down."""
        if edit["op"] == "insert" and "at" in edit:
            start = Fraction(edit["at"]["offset"])
            self.silences.append(dict(measure=edit["at"]["measureId"], singer=edit["voice"], start=start, dur=Fraction(edit["duration"])))
        elif "noteId" in edit: self.fields.add((edit["noteId"], "pitch" if edit["op"] == "delete" else matter(edit)))

    def check(self, edit):
        """Raise ValueError if an AI's edit goes against a person."""
        note_id = edit["noteId"]
        if (note_id, matter(edit)) in self.fields or edit["op"] == "delete" and any(n == note_id for n, _ in self.fields):
            raise ValueError(f"lets an AI override a person on {note_id}")
        if edit["op"] == "insert" and "at" in edit:
            start = Fraction(edit["at"]["offset"])
            if any((s["measure"], s["singer"]) == (edit["at"]["measureId"], edit["voice"]) and s["start"] < start + Fraction(edit["duration"]) and start < end(s) for s in self.silences):
                raise ValueError("lets an AI override a person who wants no note there")


def apply_edits(edits, notes, lengths, voices):
    """(problems, the notes after every applied edit). Edits with the same group count as one."""
    score, person, problems, proposals, seen = Score(notes, lengths, voices), Person(), [], {}, set()
    say = lambda who, what: problems.append(f"corrections: {who} {what}")
    for name, run in groupby(edits, key=lambda e: e.get("group") or e["id"]):
        run = list(run)
        if name in seen: say(name, "is used twice, or its edits do not stand together")
        seen.add(name)
        if len({(is_ai(e), e.get("status", "applied")) for e in run}) > 1:
            say(name, "must be one decision, with one author and one status")
            continue
        status = run[0].get("status", "applied")
        if status == "undone": continue
        for answer in {e["answers"] for e in run if "answers" in e}:
            if is_ai(run[0]) or status != "applied": say(name, "answers a proposal, which only a person can do")
            elif answer not in proposals: say(name, f"answers {answer}, which is not an earlier proposal")
            elif run[0]["op"] == "reject":
                for e in proposals[answer]: person.refuse(e)
        if status == "proposed": proposals[name] = run
        trial = score if status == "applied" else copy.deepcopy(score)
        if trial is not score: trial.touched = set()
        for e in run:
            if e["op"] == "reject" or "noteId" not in e: continue
            try:
                if status == "applied" and is_ai(e): person.check(e)
                trial.follow(e)
                if status == "applied" and not is_ai(e): person.decide(e, trial.notes[e["noteId"]])
            except ValueError as why: say(e["id"], why)
        if trial is not score:
            for why in trial.crowded(): say(name, f"does not fit: {why}")
    problems += [f"corrections: {p}" for p in score.crowded()]
    ties = {k: score.is_tied(n) for k, n in score.notes.items()}
    for k, n in score.notes.items(): n["tie"] = ties[k]
    return problems, score.notes


def named_places(edits, starts):
    """(problems, the chord names, keys and melody that hold) with each one as (field, start, stop, edit), in quarter notes from the
    start of the piece. A key has no length of its own, so it stops where it starts."""
    problems, held = [], []
    for edit in edits:
        if edit.get("field") not in NAMES or "at" not in edit or edit.get("status") == "undone": continue
        if edit["at"]["measureId"] not in starts:
            problems.append(f"corrections: {edit['id']} names a measure the score does not have")
            continue
        start = starts[edit["at"]["measureId"]] + Fraction(edit["at"]["offset"])
        stop = start + Fraction(edit.get("duration", 0))
        same_place = [h for h in held if h[0] == edit["field"] and (h[1] == start or h[1] < stop and start < h[2])]
        if is_ai(edit) and is_applied(edit) and any(not is_ai(h[3]) for h in same_place):
            problems.append(f"corrections: {edit['id']} lets an AI override a person's {edit['field']}")
        elif is_applied(edit): held.append((edit["field"], start, stop, edit))
    return problems, held


def apply_marks(edits, signs, marks):
    """(problems, signs, marks) after every applied edit of the order of singing and of the printed marks.

    `signs` and `marks` are those of performance.read_marks. An edit of a mark changes the text that stands at a place."""
    signs, marks = {m: list(s) for m, s in signs.items()}, {m: list(w) for m, w in marks.items()}
    problems, decided, proposals = [], set(), {}
    place = lambda e: (e["field"], e["at"]["measureId"], Fraction(e["at"]["offset"]))
    for e in edits:
        status = e.get("status", "applied")
        if e["op"] == "reject" and status == "applied": decided |= proposals.get(e.get("answers"), set())
        if e.get("field") not in ("signs", "mark") or status == "undone": continue
        say = lambda what: problems.append(f"corrections: {e['id']} {what}")
        _, m, at = here = place(e)
        if m not in signs:
            say("names a measure the score does not have")
            continue
        if status == "proposed": proposals.setdefault(e.get("group") or e["id"], set()).add(here)
        if e["field"] == "signs":
            try: check_signs(e["after"])
            except ValueError as why:
                say(why)
                continue
            if status == "applied" and e["before"] != signs_text(signs[m]): say(f"expects {e['before'] or 'no signs'} but {m} has {signs_text(signs[m]) or 'none'}")
        else:
            if e["after"] and not is_known(e["after"]): say(f"sets a mark that performance.json does not know: {e['after']}")
            if status == "applied" and e["before"] and not any((x[0], x[2]) == (at, e["before"]) for x in marks[m]): say(f"expects {e['before']} at {at} in {m}")
        if status != "applied": continue
        if is_ai(e) and here in decided: say("lets an AI override a person")
        if not is_ai(e): decided.add(here)
        if e["op"] == "confirm": continue
        if e["field"] == "signs": signs[m] = e["after"].split()
        else:
            old = next((x for x in marks[m] if e["before"] and (x[0], x[2]) == (at, e["before"])), None)
            if old: marks[m].remove(old)
            if e["after"]: marks[m] = sorted(marks[m] + [(at, old[1] if old else None, e["after"])], key=lambda x: x[0])
    return problems, signs, marks
