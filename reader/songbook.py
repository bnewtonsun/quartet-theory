"""Lists the songs in a book of sheet music, so that a person can open one of them. It only looks for staves and titles and reads no notes.

Usage: python songbook.py <PDF> <output folder>. This writes songs.json.

Two things say where a song starts: a title in large type above the first staff of a page, and the table of contents. The numbers in the
contents are those printed on the pages, so the titles are used to find out which page of the file each one means."""
import argparse, collections, difflib, functools, json, pathlib, re, sys, unicodedata

import cv2
import numpy as np

import words
from read import CannotRead, draw, open_pdf

VERSION = "0.25"  # of the contract, when it last changed songs.json
FRONT = 16  # the contents are among the first pages
SMALL = 850  # pixels across, enough to see staves
ROOM = .09  # part of the page height above the first staff, the least that a title needs
ENOUGH = 6  # titles that show which page of the file a number in the contents means


def staves(gray):
    """Top and bottom of every staff, as parts of the page height. Only long level lines count, five at the same distance."""
    h, w = gray.shape
    dark = (gray < min(170, np.median(gray) - 40)).astype(np.uint8)
    found = []
    # A scan can be a little crooked, so the lines are looked for in narrow strips of the page.
    for x in range(2, 8):
        strip = dark[:, x * w // 10:(x + 1) * w // 10]
        rows = strip.mean(1) > .75
        edges = np.flatnonzero(np.diff(np.r_[0, rows.astype(np.int8), 0]))
        lines = [(a + b - 1) / 2 for a, b in zip(edges[::2], edges[1::2]) if b - a <= max(4, h // 250)]
        for five in zip(*(lines[i:] for i in range(5))):
            gaps = np.diff(five)
            if h / 300 < gaps.mean() < h / 60 and np.ptp(gaps) <= max(2, .3 * gaps.mean()): found.append((five[0], five[4]))
    found.sort()
    groups = []
    for a, b in found:
        if groups and a < groups[-1][-1][1]: groups[-1].append((a, b))
        else: groups.append([(a, b)])
    return [(min(a for a, _ in g) / h, max(b for _, b in g) / h) for g in groups if len(g) >= 2]


def lines_of(found):
    """Words put together to printed lines: (text, left, top, bottom, right, height of the type)."""
    rows = []
    for w in sorted(found, key=lambda w: w.yc):
        row = next((r for r in rows[-6:] if abs(r[0].yc - w.yc) < .4 * min(r[0].y1 - r[0].y0, w.y1 - w.y0)), None)
        if row: row.append(w)
        else: rows.append([w])
    out = []
    for row in rows:
        row.sort(key=lambda w: w.x0)
        out.append((" ".join(w.text for w in row), row[0].x0, min(w.y0 for w in row), max(w.y1 for w in row), max(w.x1 for w in row), float(np.median([w.y1 - w.y0 for w in row]))))
    return out


def plain(text):
    """For comparing titles: letters and digits only."""
    text = unicodedata.normalize("NFKD", re.sub(r"\(.*?\)", "", text) or text)
    return "".join(c for c in text.lower() if c.isalnum())


def alike(a, b):
    a, b = plain(a), plain(b)
    if min(len(a), len(b)) < 3: return a == b
    return difflib.SequenceMatcher(None, a, b).ratio() > .75 or min(len(a), len(b)) > 5 and (a in b or b in a)


class Page:
    def __init__(self, pdf, number):
        self.pdf, self.number = pdf, number
        page = pdf[number]
        image = page.render(scale=SMALL / page.get_width(), grayscale=True).to_numpy()
        self.staves = staves(image.reshape(image.shape[:2]))
        self.top = self.staves[0][0] if self.staves else 1

    def lines(self, down_to=1):
        """The printed lines that end above a place on the page."""
        img, found, _, _ = draw(self.pdf[self.number])
        end = round(img.shape[0] * down_to)
        return [l for l in lines_of(found or words.from_image(img[:end])) if l[3] <= end], img.shape

    @functools.cached_property
    def title(self):
        """The line in the largest type above the first staff, when it can be a title. Looking for it takes a second on a scanned page."""
        if not self.staves or self.top < ROOM: return None
        lines, (height, width, _) = self.lines(self.top)
        # Music fonts use letters such as œ for their notes.
        lines = [l for l in lines if sum(c.isalpha() and c not in "œŒ" for c in l[0]) > 2]
        if not lines: return None
        size = max(l[5] for l in lines)
        if size < .0135 * height: return None
        large = [l for l in lines if l[5] > .85 * size]
        first = large[0]
        if abs((first[1] + first[4]) / 2 - width / 2) > .15 * width: return None
        title, last = first[0], first
        for l in large[1:]:
            if l[2] - last[2] > 2.2 * size: break
            title, last = f"{title} {l[0]}", l
        return None if title[0].islower() else title  # sung words above the staff


def contents(page):
    """(title, printed page number) of each song in a table of contents on this page."""
    out = []
    for text, *_ in page.lines()[0]:
        m = re.fullmatch(r"(.*?[^\W\d_].*?)[\s.·…_•-]*?[\s.·…_•-](\d{1,3})", text.strip())
        if m and not re.search(r"\(see\b", m[1], re.I): out.append((re.sub(r"[\s.·…_•]+$", "", m[1]), int(m[2])))
    return out if len(out) > 2 else []


def tidy(title):
    title = " ".join(title.split())
    if title.isupper(): title = re.sub(r"[^\W\d_]+(['’][^\W\d_]+)?", lambda m: m[0].capitalize(), title)
    m = re.fullmatch(r"(.+), (the|an?)", title, re.I)
    return f"{m[2].capitalize()} {m[1]}" if m else title


def by_contents(pages, first, progress):
    """[(title, page)] from the table of contents, or nothing when there is none that fits the titles on the pages."""
    listed = []
    front = pages[:min(first, FRONT)]
    for i, p in enumerate(front):
        progress(.6 * i / len(front), "contents", at=i + 1, of=len(front))
        more = contents(p)
        if listed and not more: break
        listed += more
    if not listed: return []
    # A page with much room at the top most likely starts a song. A few from all over the book are enough.
    likely = sorted((p for p in pages if p.staves), key=lambda p: -p.top)[:len(listed)]
    likely.sort(key=lambda p: p.number)
    votes, looked = collections.Counter(), 0
    likely = likely[::max(1, len(likely) // (2 * ENOUGH))]
    for i, p in enumerate(likely):
        progress(.6 + .4 * i / len(likely), "match", at=i + 1, of=len(likely), songs=len(listed))
        if not p.title: continue
        looked += 1
        votes.update({p.number - n for title, n in listed if alike(title, p.title)})
        if votes and votes.most_common(1)[0][1] >= ENOUGH: break
    if not votes: return []
    shift, sure = votes.most_common(1)[0]
    if sure < 2 or sure < .6 * looked: return []
    # A page with a title of its own that the contents leave out is most likely a part of the song before it, such as in a medley.
    return sorted(((title, n + shift) for title, n in listed if 0 <= n + shift < len(pages) and pages[n + shift].staves), key=lambda s: s[1])


def by_titles(pages, progress):
    """[(title, page)] from the pages alone. Many songs repeat their title on every page, which starts nothing new."""
    starts = []
    for i, p in enumerate(pages):
        progress(i / len(pages), "titles", at=i + 1, of=len(pages))
        if p.title and not (starts and alike(p.title, starts[-1][0])): starts.append((p.title, p.number))
    return starts


def find_songs(pdf, progress=lambda done, step, **more: None):
    """[(title, first page, last page)], with pages counted from 1. `progress` hears which part of the work is done and what comes now,
    as in `search` of contract/schemas/job.schema.json."""
    count, pages = len(pdf), []
    for i in range(count):
        progress(.3 * i / count, "music", at=i + 1, of=count)
        pages.append(Page(pdf, i))
    music = [p.number for p in pages if p.staves]
    if not music: return []
    # The person hears this, because reading words from pictures takes much longer. The middle of a book says more than its cover.
    scanned = draw(pdf[music[len(music) // 2]])[3]
    within = lambda start, share: lambda part, step, **more: progress(start + share * part, step, scanned=scanned, **more)
    first = music[0]
    starts = by_contents(pages, first, within(.3, .3)) or by_titles(pages, within(.6, .4))
    songs = []
    for k, (title, at) in enumerate(starts):
        after = next((n for _, n in starts[k:] if n > at), count)
        # When the next song has no title at the top of its page, this one may end there.
        end = after if after < count and pages[after].top < 2 * ROOM and not pages[after].title else after - 1
        while end > at and not pages[end].staves: end -= 1
        songs.append((tidy(title), at + 1, end + 1))
    return songs


def main():
    ask = argparse.ArgumentParser(description="Lists the songs in a book of sheet music.")
    ask.add_argument("file")
    ask.add_argument("folder", help="where to write songs.json")
    ask.add_argument("--name", help="not used; every reading job gets it")
    ask.add_argument("--json", action="store_true", help="report progress and problems as lines of JSON, for service.py")
    a = ask.parse_args()
    tell = lambda **line: print(json.dumps(line), flush=True) if a.json else None
    try:
        pdf = open_pdf(a.file)
        songs = find_songs(pdf, lambda done, step, **more: tell(search=dict(step=step, done=round(done, 3), **more), pageCount=len(pdf)))
    except CannotRead as e:
        if not a.json: sys.exit(str(e))
        tell(problem=dict(code=e.code, message=str(e)))
        sys.exit(1)
    found = dict(contractVersion=VERSION, pageCount=len(pdf), songs=[dict(title=t, first=f, last=l) for t, f, l in songs])
    (pathlib.Path(a.folder) / "songs.json").write_text(json.dumps(found, ensure_ascii=False, indent=1), encoding="utf-8")
    if not a.json: print("\n".join(f"{f:4}-{l:<4} {t}" for t, f, l in songs) or "No songs were found.")


if __name__ == "__main__": main()
