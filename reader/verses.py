"""Compares the words with the repeats, once the whole song is read."""
import re

from score import VOICES


def sung_again(bars):
    """[(first, last)] of the measures that a repeat sign, D.C. or D.S. sends the singers back to."""
    out, begin = [], 0
    for i, bar in enumerate(bars):
        if any(s[:2] == ("repeat", "forward") for s in bar.left): begin = i
        if any(s[:2] == ("repeat", "backward") for s in bar.right):
            out.append((begin, i))
            begin = i + 1
        if "da-capo" in bar.order: out.append((0, i))
        if "dal-segno" in bar.order: out.append((next(k for k, b in enumerate(bars) if "segno" in b.order), i))
    return out


def syllables(bar, voice): return {n.start: n for n in bar.line(voice) if n.pitch and n.lyrics}


def plain(note): return re.sub(r"\W", "", note.lyrics[0][0].lower())


def join_rows(bars, again, issues):
    """Two rows of words without numbers can be two verses, or the lead's words above the baritone's. In a part that is sung
    again, they are verses when both rows run together, syllable by syllable, with different words."""
    inside = {i for a, b in again for i in range(a, b + 1)}
    runs = []
    for i, bar in enumerate(bars):
        if i not in inside or not syllables(bar, "R"): continue
        if runs and runs[-1][-1] == i - 1: runs[-1].append(i)
        else: runs.append([i])
    for run in runs:
        pairs, alone = [], 0
        for i in run:
            lead, bari = syllables(bars[i], "L"), syllables(bars[i], "R")
            pairs += [(lead[t], bari[t]) for t in lead.keys() & bari.keys()]
            alone += len(lead.keys() ^ bari.keys())
        if len(pairs) < 8 or alone > .2 * len(pairs) or any(len(n.lyrics) > 1 for p in pairs for n in p): continue
        if sum(plain(a) == plain(b) for a, b in pairs) > .4 * len(pairs): continue
        moved = []
        for i in run:
            lead = {n.start: n for n in bars[i].line("L") if n.pitch}
            for start, n in syllables(bars[i], "R").items():
                if start not in lead: continue
                to = lead[start]
                to.lyrics = (to.lyrics or [("", "single")]) + n.lyrics
                to.lyric_conf = min(to.lyric_conf or 1, n.lyric_conf or 1)
                n.lyrics, n.lyric_conf = [], None
                moved.append(to)
        issues.append(("other", [], "Two rows of words are printed here without verse numbers, in a part that is repeated. The lower row was taken as the second verse. "
                       "If it belongs to the baritone, the words need correcting.", bars[run[0]]))


def settle(bars, issues):
    """Find the verses, and make every verse get its turn."""
    again = sung_again(bars)
    join_rows(bars, again, issues)
    count = [max((len(n.lyrics) for v in VOICES for n in bar.line(v)), default=0) for bar in bars]
    for a, b in again:
        verses = max(count[a:b + 1])
        # Numbered endings say themselves how often the part is sung.
        if verses > 2 and not any(s[0] == "ending" for bar in bars[a:b + 1] for s in bar.left + bar.right):
            bars[b].right = [("repeat", "backward", verses) if s[:2] == ("repeat", "backward") else s for s in bars[b].right]
    lost = next((i for i, n in enumerate(count) if n > 1 and not any(a <= i <= b for a, b in again)), None)
    if lost is not None:
        issues.append(("other", [], "Words for more than one verse begin here, but the reader found no repeat sign or D.C. that leads back to them. Only the first verse will be sung.", bars[lost]))
