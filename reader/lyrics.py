"""Matches printed words to singers and notes, and sorts the rest of the page's text into title, arranger and so on."""
import pathlib, re
from dataclasses import replace
from functools import cache
from statistics import median

import cv2
import numpy as np

from score import Text
from words import Word

ROLES = [("copyright", r"©|\(c\)|copyright|all rights|reserved|permission|\bcopying\b|reproduc|prosecution"),
         ("performance-note", r"\bnote:|contest|motto|sung|intention"), ("arranger", r"\barr(\.|angement|anged|anger)?\b"),
         ("lyricist", r"\b(words|lyrics?|lyricist)\b"), ("composer", r"\b(music|composed|composer|traditional|trad\.)"),
         ("tempo", r"^(freely|moderato|moderately|slowly|allegro|a tempo|rit)")]


NUMBER = re.compile(r"([1-9])\.")  # what a verse's number looks like at the start of its row


def spell(text):
    """Undo what text recognition often does to a syllable: digits for the letters l and o, and a speck read as a period in front."""
    text = re.sub(r"^0(?=[.,;:!?]*$)", "o", re.sub(r"^0(?=[a-z])", "O", text))
    text = re.sub(r"(?<=[A-Za-z])1(?=[a-z])", "l", re.sub(r"(?<=[A-Za-z])0(?=[a-z]|$)", "o", text))
    return re.sub(r"(?<!\.)\.\.$", ".", re.sub(r"^\.+(?=[a-z])", "", text))


def split(word):
    """Cut 'a-cross' into its syllables with a share of the width each. Returns [(text, x0, x1, hyphen after)]"""
    text = spell(word.text)
    out, n, pos = [], max(1, len(text)), 0
    for piece in re.findall(r"[^-–—_]+|[-–—_]+", text):
        a, b = (word.x0 + (word.x1 - word.x0) * k / n for k in (pos, pos + len(piece)))
        pos += len(piece)
        if piece[0] in "-–—":
            if out: out[-1][3] = True
            else: out.append(["-", a, b, True])
        elif piece[0] != "_": out.append([re.sub(r"^\d+\.(?=.)", "", piece), a, b, False])  # without the verse number
    return out


def edges(staff, x):
    """Top and bottom of a staff at x, allowing for tilt."""
    p = min(staff, key=lambda p: abs(p[0] - x))
    return p[1], p[2]


def rows(words, gap):
    """Group words into text rows, top to bottom, following a tilted line from neighbor to neighbor."""
    out = []
    for w in sorted(words, key=lambda w: w.x0):
        near = [r for r in out if abs(r[-1].yc - w.yc) < gap * .55]
        if near: min(near, key=lambda r: abs(r[-1].yc - w.yc)).append(w)
        else: out.append([w])
    return sorted(out, key=lambda r: median(w.yc for w in r))


SECTIONS = "Verse|Chorus|Refrain|Intro|Introduction|Bridge|Tag|Coda|Interlude|Ending|Patter"
LABEL = re.compile(rf"({SECTIONS}|{SECTIONS.upper()})\b[\s\d,.:&-]*$")


def is_lyric(w):
    return not LABEL.match(w.text) and re.search(r"[A-Za-zÀ-ÿ]", spell(w.text)) and w.conf > .5


def specks(words):
    """Parts of notes and slurs that text recognition took for letters: a line without a vowel that is no "dm", "hmm" or "d'",
    or with one letter that is no word."""
    lines, out = {}, set()
    for w in words: lines.setdefault(w.line, []).append(w)
    for line in lines.values():
        text = "".join(spell(w.text) for w in line)
        letters = re.sub(r"[^A-Za-zÀ-ÿ]", "", text)
        if len(letters) == 1 and (letters not in "aioAIO" or letters == "O" and line[0].conf < .8) and "'" not in text and "’" not in text \
                or letters and not re.search(r"[aeiouymà-ÿ'’]|sh|zz", text, re.I): out.update(map(id, line))
    return out


def on_noteheads(words, notes):
    """Noteheads that text recognition took for the letter "o". `notes` are the (x, y) of all noteheads."""
    round_ones = [w for w in words if re.fullmatch(r"[oO0]{1,2}\W?", w.text)]
    return {id(w) for w in round_ones if any(w.x0 < x < w.x1 and w.y0 < y < w.y1 for x, y in notes)}


def headings(words, left, size):
    """Lines above the staff that are no lyrics: they start above the clef, or with the name of a section."""
    lines = {}
    for w in words: lines.setdefault(w.line, []).append(w)
    out = set()
    for line in lines.values():
        first = min(line, key=lambda w: w.x0)
        if first.x0 < left + size or LABEL.match(first.text) and (first.text.isupper() or ":" in first.text): out.update(map(id, line))
    return out


def look_closer(image, staves, words, recognize):
    """Read the words between the two staves of each system again, from that strip alone. On a whole page, text recognition
    misses short syllables and verse numbers. `recognize` turns a picture into words. Words that only the page gave are kept."""
    line = max((w.line for w in words), default=0) + 1
    for top, low in zip(staves[::2], staves[1::2]):
        y0, y1 = max(0, int(min(p[2] for p in top))), int(max(p[1] for p in low)) + 1
        if y1 - y0 < 10: continue
        found = [Word(w.text, w.x0, w.y0 + y0, w.x1, w.y1 + y0, w.conf, w.line + line) for w in recognize(image[y0:y1])]
        line = max((w.line for w in found), default=line) + 1
        # A strip can cut through what belongs to the staves, so only the words clear of them count.
        found = [w for w in found if edges(top, w.xc)[1] < w.yc < edges(low, w.xc)[0]]
        same = lambda a, b: min(a.x1, b.x1) - max(a.x0, b.x0) > .3 * min(a.x1 - a.x0, b.x1 - b.x0) and abs(a.yc - b.yc) < .5 * max(a.y1 - a.y0, b.y1 - b.y0)
        # Stems between the staves can look like "d" or "P". They are taller than the words, and the page did not give them.
        tall = 1.3 * median([w.y1 - w.y0 for w in found]) if found else 0
        found = [f for f in found if f.y1 - f.y0 < tall or any(same(w, f) for w in words)]
        found = [f for f in found if not any(same(w, f) and w.conf > f.conf + .1 for w in words)]
        words = [w for w in words if not any(same(w, f) for f in found)] + found
    return words


def fold_between(rows):
    """Put words that stand at a height between two rows, and beside both, with the upper one. Several verses share them."""
    out = list(rows)
    for a, r, b in zip(rows, rows[1:], rows[2:]):
        if a in out and r in out and not any(min(w.x1, o.x1) > max(w.x0, o.x0) for w in r for o in a + b if o is not w):
            out.remove(r)
            out[out.index(a)] = a + r
    return out


def numbered(rows, reach):
    """The verse number printed on each row of words, or None. It does not have to come first: the end of a line that all verses share can.
    `reach` is how far from its number a verse can begin."""
    out = []
    for row in rows:
        row = sorted(row, key=lambda w: w.x0)
        got = [int(m[1]) for w, after in zip(row, row[1:] + [None]) if (m := NUMBER.match(w.text))
               and (re.match(r"[1-9]\.['’\"“]?[A-Za-z]", w.text) or w.text == m[0] and after and re.search("[A-Za-z]", after.text) and after.x0 - w.x1 < reach)]
        out.append(got[0] if got else None)
    return out


def shared_words(group):
    """Which words of the rows of several verses belong to all of them: they stand alone, at a height between the rows.

    `group` holds the rows of one singer, each a list of tokens (text, x0, x1, hyphen, word). Returns the ids of the words."""
    beside = lambda t, row: [o for o in row if min(o[2], t[2]) > max(o[1], t[1])]
    pairs = [[(t, o[0]) for t in row if (o := beside(t, other))] for row, other in ((group[0], group[-1]), (group[-1], group[0]))]
    if not all(pairs): return set()
    gap = median(abs(t[4].yc - o[4].yc) for t, o in pairs[0]) / (len(group) - 1)
    out = set()
    for row, mine in zip((group[0], group[-1]), pairs):
        for t in row:
            if any(beside(t, other) for other in group if other is not row): continue
            near = min(mine, key=lambda p: abs(p[0][1] - t[1]))[0][4]
            if .25 * gap < abs(t[4].yc - near.yc) < .8 * gap * (len(group) - 1): out.add(id(t[4]))
    return out


FIT = 4  # how much standing at the notes counts against the distance from the staff, when words stand between two systems


def match(tokens, notes, reach):
    """Pair syllables with notes in order, at the smallest total distance. Returns {token index: note index}"""
    INF = 1e9
    n, m = len(tokens), len(notes)
    def cost(t, x):
        lo, hi = t[1], t[2]
        off = max(lo - x, 0, x - hi) + .35 * min(abs((lo + hi) / 2 - x), abs(lo - x))
        return off / reach if off < reach else INF
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        best[i][0] = float(i)
        for j in range(1, m + 1):
            best[i][j] = min(best[i][j-1], best[i-1][j] + 1, best[i-1][j-1] + cost(tokens[i-1], notes[j-1][0]))
    out, i, j = {}, n, m
    while i and j:
        if best[i][j] == best[i][j-1]: j -= 1
        elif best[i][j] == best[i-1][j] + 1: i -= 1
        else: i, j = i - 1, j - 1; out[i] = j
    return out, best[n][m] / max(1, n)


@cache
def english():
    """(the common words, all words) of a list of English words."""
    read = lambda name: frozenset((pathlib.Path(__file__).parent / "wordlist" / name).read_text(encoding="utf-8").split())
    common = read("common.txt") | {"a", "i", "o", "gonna", "gotta", "wanna", "cause", "till", "honey", "darling", "baby", "yeah"}
    return common, common | read("more.txt")


def is_word(text, common=False):
    """Whether this is an English word, also one such as "there's", "won't", "meetin'" and "'neath"."""
    text, words = text.lower().replace("’", "'"), english()[not common]
    if text in words or text in ("o'er", "ne'er", "e'er", "ev'ry", "can't", "won't", "ain't", "y'all", "o'clock", "ma'am"): return True
    if text.endswith("in'"): return text[:-1] + "g" in words
    if text.startswith("'"): return text in ("'cause", "'round", "'til", "'neath", "'bout", "'twas", "'tis", "'em")
    base = re.fullmatch(r"([a-z]+)('s|'d|'ll|'ve|'re|n't|'m)", text)
    return bool(base and base[1] in words and (base[2] != "'m" or base[1] == "i"))


def unjoin(tokens, notes, reach):
    """Cut words that text recognition ran together, such as "theplains". `notes` are the x of the singer's notes.

    Only a token that is no English word, that lies over more than one note and that falls into words is cut.
    Before or after a hyphen, a piece can be a part of a word instead: "clo-verclear", "beena-round"."""
    out = []
    for i, t in enumerate(tokens):
        text, x0, x1, hyphen, word = t
        core = re.fullmatch(r"([^\w'’]*)([A-Za-z'’]{4,})(\W*)", text)
        # the notes above it, without those that its neighbors stand at
        right = tokens[i + 1][1] if i + 1 < len(tokens) else float("inf")
        over = [x for x in notes if x0 - .15 * reach < x < min(x1 + .1 * reach, right - .1 * reach)]
        after = bool(i and tokens[i - 1][3])
        if not core or len(over) < 2 or is_word(core[2]): out.append(t); continue
        inner, best = core[2], None
        for k in range(1, len(inner)):
            a, b = inner[:k], inner[k:]
            known = [is_word(a, True), is_word(b, True)]
            # one of them is a common word, and the other is any longer word or, beside a hyphen, a syllable
            syllable = lambda part: len(part) > 1 and re.search("[aeiouy]", part, re.I)
            fits = [known[0] or len(a) > 3 and is_word(a) or after and len(b) > 3 and syllable(a), known[1] or len(b) > 3 and is_word(b) or hyphen and len(a) > 2 and syllable(b)]
            if not (any(known) and all(fits)): continue
            x = x0 + (x1 - x0) * (len(core[1]) + k) / len(text)
            score = sum(known) + min(len(a), len(b)) / 10 - min(abs(x - o) for o in over[1:]) / reach
            if best is None or score > best[0]: best = score, k, x
        if not best: out.append(t); continue
        _, k, x = best
        out += [[core[1] + inner[:k], x0, x, False, word], [inner[k:] + core[3], x, x1, hyphen, word]]
    return out


def dash_between(gray, a, b):
    """Whether a hyphen is printed between two neighboring syllables. Text recognition misses most that stand alone."""
    (_, _, left, _, w), (_, right, _, _, v) = a, b
    y0, y1 = (w.y0 + v.y0) / 2, (w.y1 + v.y1) / 2
    h = y1 - y0
    part = gray[max(0, int(y0)):int(y1) + 1, max(0, int(left - .15 * h)):int(right + .15 * h) + 1]
    if min(part.shape) < 3: return False
    _, _, boxes, _ = cv2.connectedComponentsWithStats((part < 150).astype(np.uint8), connectivity=8)
    return any(.15 * h < bw < .75 * h and bh < .22 * h and bw > 1.6 * bh and .4 * h < y + bh / 2 < .66 * h and x > 0 and x + bw < part.shape[1]
               for x, y, bw, bh, _ in boxes[1:])


def syllables(row):
    """[[text, x0, x1, hyphen after, word]] of a row of words. A hyphen standing alone belongs to the syllable before it."""
    out = []
    for w in row:
        for s in split(w):
            if s[0] == "-":
                if s[3] and out: out[-1][3] = True
            elif re.search(r"[A-Za-zÀ-ÿ]", s[0]): out.append([*s, w])
    return out


def missed(tokens, notes, reach, image, recognize):
    """Words that text recognition left out between two neighbors, as in "ver-[y] clear": there is a note without a syllable
    between theirs, and something printed. A picture of just that place is read again, and counts only when it gives both neighbors too."""
    found, _ = match(tokens, notes, reach)
    out, letters = [], lambda text: re.sub(r"[\W\d_]", "", text).lower()
    for i, (a, b) in enumerate(zip(tokens, tokens[1:])):
        if i not in found or i + 1 not in found or found[i + 1] - found[i] < 2: continue
        w, v = a[4], b[4]
        high = w.y1 - w.y0
        x0, x1, y0, y1 = a[2], b[1], int(min(w.y0, v.y0)), int(max(w.y1, v.y1)) + 1
        if not .4 * high < x1 - x0 < 60 * high: continue
        between = image[max(0, y0):y1, int(x0 + .05 * high):int(x1 - .05 * high)]
        if min(between.shape[:2]) < 3: continue
        gray = cv2.cvtColor(between, cv2.COLOR_BGR2GRAY) if between.ndim == 3 else between
        if not any(.3 * high < h < high and .1 * high < wide < 2 * high for _, _, wide, h, _ in cv2.connectedComponentsWithStats((gray < 150).astype(np.uint8), connectivity=8)[2][1:]): continue
        left, top = max(0, int(a[1]) - 2), max(0, y0 - int(.3 * high))
        part = cv2.resize(image[top:y1 + int(.3 * high), left:int(b[2]) + 2], None, fx=2, fy=2)
        got = [Word(r.text.replace("í", "i"), (r.x0 - 20) / 2 + left, (r.y0 - 20) / 2 + top, (r.x1 - 20) / 2 + left, (r.y1 - 20) / 2 + top, r.conf, w.line)
               for r in recognize(cv2.copyMakeBorder(part, 20, 20, 20, 20, cv2.BORDER_REPLICATE))]
        if not {letters(a[0]), letters(b[0])} <= {letters(r.text) for r in got}: continue
        out += [r for r in got if x0 - .1 * high < r.xc < x1 + .1 * high and r.conf >= .85 and abs(r.yc - (y0 + y1) / 2) < .5 * high
                and re.fullmatch(r"[A-Za-zÀ-ÿ'’]+[-.,;:!?]*", spell(r.text)) and re.search("[aeiouyà-ÿ]", r.text, re.I)]
    return out


def between_systems(words, pairs, notes, held, height):
    """Words between two systems belong to the bass above or to the tenor below. Mostly the nearer staff is right. But notes that need many ledger
    lines push the tenor's words up, so whose notes the words stand at counts more. `held` are notes that a tie leads to: a word at one of them
    may still belong there, because the tie can be misread. Returns {id of a word: "B" or "T"} where the nearer staff is wrong."""
    out = {}
    for (top, low), (after, last) in zip(pairs, pairs[1:]):
        t0, t1 = edges(top, top[len(top) // 2][0])
        size, left = t1 - t0, min(p[0] for p in low)
        under, over = (lambda w: (w.yc - edges(low, w.xc)[1]) / size), (lambda w: (edges(after, w.xc)[0] - w.yc) / size)
        there = [w for w in words if w.x1 > left and .15 < under(w) < 2.8 and .15 < over(w) < 2.8]
        at = lambda found, v: sorted((x for x in found if in_system(x, *{"B": (top, low), "T": (after, last)}[v], size)), key=lambda x: x[0])
        near = {v: at(notes.get(v, []), v) for v in "BT"}
        every = {v: at(notes.get(v, []) + held.get(v, []), v) for v in "BT"}
        if not near["B"] or not near["T"]: continue
        for row in rows(there, height):
            groups = []
            for w in sorted(row, key=lambda w: w.x0):
                if not groups or w.x0 - groups[-1][-1].x1 > 4 * size: groups.append([])
                groups[-1].append(w)
            for group in groups:
                real = syllables(group)
                if not real: continue
                down, up = median(map(under, group)), median(map(over, group))
                nearer, other = "TB" if down > up else "BT"
                better = match(real, every[nearer], size * .9)[1] - match(real, near[other], size * .9)[1]
                # one short word is often a little beside its own note, so it needs a clear difference
                if FIT * better > abs(up - down) and better * min(len(real), 4) > .5: out.update((id(w), other) for w in group)
    return out


def attach(words, staves, bars, page, state, image=None, recognize=None):
    """Give lyrics to the notes of one page. Returns the words that were not lyrics.

    `state` remembers from system to system whether the lead is singing numbered verses.
    With the page image, hyphens that the words lack are looked for on the page, and with `recognize`, which turns a picture
    into words, also short syllables.
    """
    gray = None if image is None else cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    used = set()
    pairs = list(zip(staves[::2], staves[1::2]))
    notes, held, tied = {}, {}, {}
    for bar in bars:
        for v in "TLRB":
            for n in bar.line(v):
                if n.pitch and n.x is not None: (held if tied.get(v) else notes).setdefault(v, []).append((n.x, n.y, n))
                tied[v] = bool(n.pitch) and n.tie
    speck = specks(words) | on_noteheads(words, [x[:2] for found in (notes, held) for line in found.values() for x in line])
    lyr = [w for w in words if is_lyric(w) and id(w) not in speck]
    digits = [w for w in words if NUMBER.fullmatch(w.text)]
    moved = between_systems(lyr, pairs, notes, held, median([w.y1 - w.y0 for w in lyr])) if lyr else {}
    for k, (top, low) in enumerate(pairs):
        t0, t1 = edges(top, top[len(top) // 2][0])
        size = t1 - t0
        left = min(p[0] for p in top)
        above_limit = edges(pairs[k-1][1], left)[1] if k else t0 - 2.2 * size
        below_limit = edges(pairs[k+1][0], left)[0] if k + 1 < len(pairs) else edges(low, left)[1] + 2.2 * size
        line = {"T": [], "mid": [], "B": []}
        above = [w for w in words if edges(top, w.xc)[0] - 2.8 * size < w.yc < edges(top, w.xc)[0] - .15 * size]
        heads = headings(above, left, size)
        if any(LABEL.match(w.text) and w.x0 < left + 4 * size for w in above): state["verses"] = 1  # a new section
        far = {"T": [], "B": []}  # the second verse of words above or below the staves is further away
        for w in lyr + digits:
            if w.x1 < left or id(w) in heads: continue
            a0, a1 = edges(top, w.xc)
            b0, b1 = edges(low, w.xc)
            if a1 + .1 * size < w.yc < b0 - .1 * size: line["mid"].append(w)
            elif id(w) in moved:
                if moved[id(w)] == "T" and 0 < a0 - w.yc < 2.8 * size: line["T"].append(w)
                elif moved[id(w)] == "B" and 0 < w.yc - b1 < 2.8 * size: line["B"].append(w)
            elif max(above_limit + (0 if not k else (a0 - above_limit) * .5), a0 - 2.8 * size) < w.yc < a0 - .15 * size: (line if w.yc > a0 - 1.9 * size else far)["T"].append(w)
            elif b1 + .15 * size < w.yc < min(b1 + (below_limit - b1) * .5 if k + 1 < len(pairs) else below_limit, b1 + 2.8 * size): (line if w.yc < b1 + 1.9 * size else far)["B"].append(w)
        height = median([w.y1 - w.y0 for w in lyr]) if lyr else size
        for place, ws in far.items():  # a row that begins or goes on a little further away is still one row
            level = {id(w) for row in rows(line[place] + ws, height) if any(o is w for o in row for w in line[place]) for w in row}
            line[place] += [w for w in ws if id(w) in level]
            far[place] = [w for w in ws if id(w) not in level]
        if state.get("verses", 1) > 1:
            for place, ws in far.items(): line[place] += [w for w in ws if any(abs(w.yc - o.yc) < 1.6 * height and w.x0 - 4 * height < o.xc < w.x1 + 4 * height for o in line[place])]
        for place, ws in line.items():
            # The small 8 below a clef can pass for an "o". A row that ends before the first note is no row of words.
            first = min((x[0] for found in (notes, held) for v in found.values() for x in v if in_system(x, top, low, size)), default=left)
            found_rows = [r for r in rows(ws, height) if any(is_lyric(w) and w.x1 > first - .9 * size for w in r)]
            verse, taken, numbers = {}, {}, numbered(found_rows, float("inf") if place == "mid" else 2 * height)  # above the staff, endings have numbers too
            if any(n and n > 1 for n in numbers) or state.get("verses", 1) > 1:
                found_rows = fold_between(found_rows)
                numbers = numbered(found_rows, float("inf") if place == "mid" else 2 * height)
            lead_rows = len(found_rows)
            if place == "mid":
                if max(filter(None, numbers), default=1) > 1: state["verses"] = max(filter(None, numbers))
                elif len(found_rows) < 2: state["verses"] = 1
                verses = state.get("verses", 1)
                # with two rows, the lower one is the baritone's unless verses are running; with four, each part has two
                if len(found_rows) > 1: lead_rows = verses if verses > 1 else max(1, len(found_rows) // 2)
            everyone = {}  # the words that several verses share, and how many verses that is
            cut = lambda row: [[*s, w] for w in sorted(row, key=lambda w: w.x0) for s in split(w) if re.search(r"[A-Za-zÀ-ÿ]", s[0])]
            for part in (found_rows[:lead_rows], found_rows[lead_rows:]) if any(n and n > 1 for n in numbers) or place == "mid" and state.get("verses", 1) > 1 else ():
                if len(part) > 1: everyone.update(dict.fromkeys(shared_words([cut(row) for row in part]), len(part)))
            for r, row in enumerate(found_rows):
                voice = place if place != "mid" else "L" if r < lead_rows else "R"
                near = [x for x in notes.get(voice, []) if in_system(x, top, low, size)]
                if place == "mid" and voice == "L" and not near: near = [x for x in notes.get("T", []) if in_system(x, top, low, size)]
                near.sort(key=lambda x: x[0])
                real = syllables(row)
                if not real or not near: continue
                if recognize is not None and (more := missed(real, near, size * .9, image, recognize)):
                    row = sorted(row + more, key=lambda w: w.x0)
                    real = syllables(row)
                if gray is not None:
                    for a, b in zip(real, real[1:]): a[3] = a[3] or a[4] is not b[4] and dash_between(gray, a, b)
                for t in real: t[3] = t[3] and t[0][-1] not in ".,;:!?)"  # a word that has ended; the dash is a held-note line
                real = unjoin(real, [x[0] for x in near], size)
                found, poor = match(real, near, size * .9)
                if place != "mid" and (poor > .45 or any(re.search(p, " ".join(w.text for w in row), re.I) for _, p in ROLES)): continue
                rows_before = taken.setdefault(voice, [])
                if state.get("verses", 1) > 1 or any(numbers) or any(min(t[2], o[2]) > max(t[1], o[1]) for t in real for o in rows_before):
                    verse[voice] = max(verse.get(voice, 0) + 1, numbers[r] or 1)
                else: verse[voice] = verse.get(voice, 1)  # the same words going on at another height
                rows_before += real
                before = False
                for i, t in enumerate(real):
                    text, _, _, hyphen, w = t
                    used.add(id(w))
                    if i in found:
                        n = near[found[i]][2]
                        sung = text, {(0, 0): "single", (0, 1): "begin", (1, 1): "middle", (1, 0): "end"}[before, hyphen]
                        for k in range(1, everyone[id(w)] + 1) if id(w) in everyone else [verse[voice]]:
                            while len(n.lyrics) < k: n.lyrics.append(("", "single"))
                            if not n.lyrics[k-1][0]: n.lyrics[k-1] = sung
                        n.lyric_conf = min(n.lyric_conf or 1, w.conf, .99)
                    before = hyphen
    return [w for w in words if id(w) not in used]


def in_system(x, top, low, size):
    return edges(top, x[0])[0] - 1.5 * size < x[1] < edges(low, x[0])[1] + 1.5 * size


PLAY = (r"(poco|molto|slightly|slight|a little|much|gradually|very)?\s*(rit(\b|ard|en)|rall|allarg|slow|hold(ing)? back|broaden|accel|stringendo|speed|faster|quicker|a ?tempo|in tempo|tempo\b|strict|freely|ad lib|rubato|"
        r"colla voce|out of tempo|adagio|largo|ballad|andante|gently|relaxed|moderat|march|allegr|bright|lively|vivace|with spirit|fast|meno mosso|pi[u\u00f9] mosso|swing|shuffle|straight|even eighths|"
        r"cresc|decresc|dim\b|dimin|get(ting)? (louder|softer)|fad(e|ing)\b)|\W{0,3}\w?\W{0,3}= ?\d{2,3}\b")
MARK = re.compile(rf"(({SECTIONS})\b[\s\d,.:&-]*$|(?-i:[A-Z]+:$)|{PLAY})", re.I)
HEADED = re.compile(rf"(({SECTIONS})\b[\s\d,.&-]*:)\s*(\S.*)", re.I)  # such as "INTRO: freely"


def marks(words, staves, bars, page):
    """Put printed words about tempo and loudness, and section names, on the note below them. Returns the words that nobody sings."""
    lines, spoken = {}, []
    for w in words: lines.setdefault(w.line, []).append(w)
    for line in lines.values(): line.sort(key=lambda w: w.x0)
    marking = {number for number, line in lines.items() if MARK.match(" ".join(w.text for w in line))}
    for line in lines.values():
        text = " ".join(w.text for w in line)
        headed = HEADED.match(text)
        texts = [headed[1], headed[3]] if headed and re.match(PLAY, headed[3], re.I) else [text] if MARK.match(text) else []
        if not texts or len(text) > 40: continue
        for top, low in zip(staves[::2], staves[1::2]):
            y0, y1 = edges(top, line[0].x0)
            if not y0 - 2.5 * (y1 - y0) < line[0].yc < y0: continue
            inside = lambda b: [n for n in b.notes if n.x is not None and n.pitch and in_system((n.x, n.y), top, low, y1 - y0)]
            first = sorted(((min(n.x for n in ns), b) for b in bars if b.page == page and (ns := inside(b))), key=lambda f: f[0])
            if not first: continue
            before = [b for x, b in first if x < line[0].x0 + (y1 - y0)]
            bar = before[-1] if before else first[0][1]
            high = line[0].y1 - line[0].y0
            # Not part of a row of the tenor's words. Another marking at the same height, such as "Chorus", is no such row.
            if not any(abs(w.yc - line[0].yc) < .7 * high and re.search("[a-z]{2}", w.text) and w.line != line[0].line and w.line not in marking for w in words): spoken += line
            place = min(inside(bar), key=lambda n: abs(n.x - line[0].x0 - .12 * (y1 - y0))).start  # words begin at the left edge of their note
            bar.marks += [(place, "P1", re.sub(r"^\W{0,3}\w?\W{0,3}(?== ?\d)", "", t)) for t in texts]
            break
    return spoken


NOTATION = re.compile(r"[^\w\d]*[œŒÓ˙∑‰ƒ∏ıJj#b≈¿☎Ïä][^A-Za-z\d]*|[^A-Za-zÀ-ÿ\d]+")  # how notes, rests and signs of older music fonts look as text


DATE = re.compile(r"\b\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b|^\W*(1[6-9]|20)\d\d\W*$")  # arrangers write one at the end of the music


def printed_lines(words):
    """The words of a PDF's own text, numbered by the line that they are printed on. The PDF can hold them in any order,
    and `words.from_pdf` numbers them only roughly. Two columns beside each other are two lines, and signs of a music font are left out."""
    if not words: return []
    usual = median(w.y1 - w.y0 for w in words)
    # A sign of a music font is one letter with far more room above and below it than words have.
    words = [w for w in words if not (len(w.text) < 3 and w.y1 - w.y0 > 2.2 * usual)]
    lines = []
    for w in sorted(words, key=lambda w: w.x0):
        high = w.y1 - w.y0
        def fits(line):
            last = line[-1]
            its = last.y1 - last.y0
            return abs(last.yc - w.yc) < .3 * min(high, its) and max(high, its) < 1.5 * min(high, its) and w.x0 - last.x1 < 1.6 * min(high, its)
        near = [line for line in lines if fits(line)]
        if near: min(near, key=lambda line: abs(line[-1].yc - w.yc)).append(w)
        else: lines.append([w])
    out = []
    for i, line in enumerate(sorted(lines, key=lambda line: (line[0].y0, line[0].x0))):
        if all(NOTATION.fullmatch(w.text) or len(w.text) == 1 for w in line) and not any(DATE.search(w.text) for w in line): continue
        out += [replace(w, line=i) for w in line]
    return out


def signatures(words):
    """The names printed below "Arranged by" and the like, in the PDF's own text. Close to the music they could pass for sung words."""
    lines = {}
    for w in printed_lines(words): lines.setdefault(w.line, []).append(w)
    out = set()
    for line in lines.values():
        if len(line) < 2 or not re.fullmatch(r"by:?", line[-1].text, re.I): continue
        x0, x1, y0, high = line[0].x0, line[-1].x1, line[0].y0, line[0].y1 - line[0].y0
        below = [o for o in lines.values() if y0 + .4 * high < o[0].y0 < y0 + 2 * high and o[0].x0 < x1 and o[-1].x1 > x0]
        if below: out |= {(w.x0, w.y0) for w in min(below, key=lambda o: o[0].y0)}
    return [w for w in words if (w.x0, w.y0) in out]


def page_text(words, staves, page, size, own=False):
    """Everything printed outside the music, with its role. `own` says that the words are the PDF's own text, not recognized."""
    if own: words = printed_lines(words)
    if staves:
        first = min(p[1] for p in staves[0])
        last = max(p[2] for p in staves[-1])
        gap = staves[0][0][2] - staves[0][0][1]
        inside = lambda w: first - .3 * gap < w.yc < last + .3 * gap
    else: inside = lambda w: False
    groups = {}
    for w in words:
        if not inside(w): groups.setdefault(w.line, []).append(w)
    out = []
    lines = [(g, " ".join(w.text for w in sorted(g, key=lambda w: w.x0))) for g in groups.values()]
    lines = [(g, t) for g, t in lines if len(re.sub(r"\W|\d", "", t)) > 1 or DATE.search(t)]
    tall = max((median(w.y1 - w.y0 for w in g) for g, _ in lines), default=0)
    lines.sort(key=lambda x: x[0][0].y0)
    for g, text in list(lines):  # "Words and music by" above a name, or a credit above "by" and a name
        open_end = re.search(r"\bby:?$", text, re.I)
        x0, x1, high = min(w.x0 for w in g), max(w.x1 for w in g), g[0].y1 - g[0].y0
        for other in lines:
            h, name = other
            if (open_end or re.match(r"by\b", name, re.I)) and 0 < h[0].yc - g[0].yc < 2.5 * high and min(w.x0 for w in h) < x1 and max(w.x1 for w in h) > x0:
                lines[lines.index((g, text))] = (g + h, f"{text} {name}")
                lines.remove(other)
                break
    for g, text in lines:
        role = next((r for r, p in ROLES if re.search(p, text, re.I)), "other")
        top = not staves or g[0].yc < first
        if page == 1 and top and role in ("other", "performance-note") and re.search(r"[^\W\d]{2}", text) and median(w.y1 - w.y0 for w in g) > .8 * tall: role = "title"
        high = median(w.y1 - w.y0 for w in g)
        # A title can hold words such as "Music". It is larger than the credits.
        if page == 1 and top and role in ("composer", "lyricist", "arranger") and not re.search(r"\bby\b|^arr", text, re.I) and high > .8 * tall and high > 1.3 * median(median(w.y1 - w.y0 for w in o) for o, _ in lines): role = "title"
        if role == "title" and text[0] == "(" and text[-1] == ")" and len([g for g, _ in lines if median(w.y1 - w.y0 for w in g) > .8 * tall]) > 1: role = "subtitle"
        x0, y0, x1, y1 = min(w.x0 for w in g), min(w.y0 for w in g), max(w.x1 for w in g), max(w.y1 for w in g)
        out.append(Text(role, text, min(w.conf for w in g), page, (x0 / size[0], y0 / size[1], (x1 - x0) / size[0], (y1 - y0) / size[1])))
    return out
