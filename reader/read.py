"""Reads a barbershop PDF or page image. Usage: python read.py <file> <output folder>"""
import argparse, json, pathlib, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
import pypdfium2 as pdfium

import agree, handover, locate, lyrics, scan, signs, slurs, timing, verses, words
from homr_page import download_models, read_page
from score import Score, finish, write

WIDTH = 1700  # pixels; about 200 dots per inch on letter paper
BLUR = 1.6  # pixels
NAME, VERSION = "barbershop reader (homr 1.0.0)", "0.10"


class CannotRead(Exception):
    """The file as a whole can't be read. `code` is one of the problem codes in contract/schemas/job.schema.json."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def open_pdf(path):
    try:
        pdf = pdfium.PdfDocument(str(path))
        if len(pdf): return pdf
    except pdfium.PdfiumError as e:
        if e.err_code == pdfium.raw.FPDF_ERR_PASSWORD:
            raise CannotRead("locked", "This PDF needs a password. Save a copy without one and open that.") from e
    raise CannotRead("damaged", "This PDF is damaged and cannot be opened.")


def pages_of(path):
    """(number of pages, pages one at a time). Each page is (image, its words and curves when the PDF holds them as such, scanned)."""
    if pathlib.Path(path).suffix.lower() != ".pdf":
        img = cv2.imread(str(path))
        if img is None: raise CannotRead("damaged", "This picture is damaged and cannot be opened.")
        return 1, iter([(cv2.resize(img, (WIDTH, round(img.shape[0] * WIDTH / img.shape[1])), interpolation=cv2.INTER_AREA), None, None, True)])
    pdf = open_pdf(path)
    return len(pdf), (draw(page) for page in pdf)


def draw(page):
    scale = WIDTH / page.get_width()
    img = page.render(scale=scale).to_numpy()
    img = np.ascontiguousarray(img[:, :, :3]) if img.ndim == 3 and img.shape[2] >= 3 else cv2.cvtColor(img.reshape(img.shape[:2]), cv2.COLOR_GRAY2BGR)
    area = 0
    for o in page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_IMAGE], max_depth=3):
        a, b, c, d = o.get_bounds()
        area += (c - a) * (d - b)
    scanned = area > .4 * page.get_width() * page.get_height()
    if scanned: return img, None, None, True
    return img, words.from_pdf(page, scale), slurs.from_pdf(page, scale), False


def page_bars(xmls, number, size, before, issues):
    """(staves, bars) of one page from its readings."""
    readings, layouts, spots = [], [], []
    for xml in filter(None, xmls):
        bars = scan.bars_from_homr(xml, number, before)
        staves, heads, systems = scan.layout_of(xml)
        locate.locate(bars, staves, heads, size, systems)
        readings.append(bars)
        layouts.append(staves)
        spots.append((heads, systems))
    if not readings: return [], []
    agree.settle_meter(readings, before)
    for bars, staves, (heads, systems) in zip(readings, layouts, spots): timing.repair(bars, staves, heads, systems)
    if len(readings) == 1: return layouts[0], readings[0]
    return layouts[0], agree.combine(*readings, issues)


def read_ahead(pages, folder):
    """The same pages, each with its two readings. The page after is read already while the caller works on this one."""
    times = [None, None]  # the meters in force, for each of the two readings

    def one(number, k, picture):
        file = pathlib.Path(folder) / f"page{number}-{k}.png"
        cv2.imwrite(str(file), picture, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        xml, times[k] = read_page(file, times[k])
        file.unlink()
        return xml

    lines = [ThreadPoolExecutor(1), ThreadPoolExecutor(1)]  # a reading needs the meters of the page before, so each kind goes in order

    def start(number, page):
        img = page[0]
        return page, [lines[0].submit(one, number, 0, img), lines[1].submit(lambda: one(number, 1, cv2.GaussianBlur(img, (0, 0), BLUR)))]

    try:
        waiting = None
        for number, page in enumerate(pages, 1):
            now, waiting = waiting, start(number, page)
            if now: yield now[0], [f.result() for f in now[1]]
        if waiting: yield waiting[0], [f.result() for f in waiting[1]]
    finally:
        for line in lines: line.shutdown(cancel_futures=True)


def read(path, progress=lambda page, count: None):
    """Returns (score, kind of source, number of pages). Calls `progress` as each page starts."""
    count, pages = pages_of(path)
    bars, texts, issues, state, open_curves, lines, any_scan = [], [], [], {}, {}, [], False
    download_models()
    with tempfile.TemporaryDirectory() as tmp:
        progress(1, count)
        for i, ((img, found, curves, scanned), both) in enumerate(read_ahead(pages, tmp), 1):
            any_scan |= scanned
            size = img.shape[1], img.shape[0]
            own, found = bool(found), found or words.from_image(img)
            staves, mine = page_bars(both, i, size, bars[-1] if bars else None, issues)
            if mine:
                scan.join_ties(mine)
                if not own: found = lyrics.look_closer(img, staves, found, words.from_image)
                shapes = signs.find(img, staves, found)
                found, jumps = signs.take_words(found, staves)
                signs.place(shapes, jumps, staves, mine, i)
                signs.hairpins(img, staves, mine, i)
                signs.slides(img, mine, staves)
                signs.breaths(img, mine, staves)
                slurs.join(curves, img, found, mine, staves, open_curves)
                lines += handover.on_page(img, mine, staves)
                spoken = lyrics.marks(found, staves, mine, i)
                if own: spoken += [w for w in lyrics.signatures(found) if w not in spoken]
                found = lyrics.attach([w for w in found if w not in spoken], staves, mine, i, state, img, None if own else words.from_image) + spoken
                bars += mine
            else: issues.append(("unreadable", [], f"No music was found on page {i}. That is right for a cover or a page of text.", None))
            texts += lyrics.page_text(found, staves, i, size, own)
            if i < count: progress(i + 1, count)
    if not bars: raise CannotRead("no-music", "No music was found in this file.")
    bars = scan.join_split(bars)
    scan.join_ties(bars)
    scan.close_gaps(bars)
    scan.repair_lengths(bars, issues)
    signs.settle(bars, issues)
    verses.settle(bars, issues)
    return finish(Score(bars, texts, issues, handover.settle(lines))), "scanned-pdf" if any_scan else "engraved-pdf", count


def main():
    ask = argparse.ArgumentParser(description="Reads a barbershop PDF or page image.")
    ask.add_argument("file")
    ask.add_argument("folder", help="where to write score.musicxml and reading.json")
    ask.add_argument("--name", help="the name to record for the file, if not its own")
    ask.add_argument("--json", action="store_true", help="report progress and problems as lines of JSON, for service.py")
    a = ask.parse_args()
    tell = lambda **line: print(json.dumps(line), flush=True)
    try: score, kind, count = read(a.file, (lambda page, count: tell(page=page, pageCount=count)) if a.json else lambda page, count: None)
    except CannotRead as e:
        if not a.json: sys.exit(str(e))
        tell(problem=dict(code=e.code, message=str(e)))
        sys.exit(1)
    write(score, a.folder, a.name or pathlib.Path(a.file).name, kind, count, NAME, VERSION)
    notes = [n for b in score.bars for n in b.notes if n.pitch]
    if not a.json: print(f"{len(score.bars)} measures, {len(notes)} notes, {len(score.issues)} things to check, written to {a.folder}")


if __name__ == "__main__": main()
