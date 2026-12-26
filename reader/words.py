"""Finds the printed words on a page: from the PDF's own text when it has any, otherwise by text recognition."""
from dataclasses import dataclass


@dataclass
class Word:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    conf: float
    line: int  # words recognized as one line share a number

    @property
    def xc(self): return (self.x0 + self.x1) / 2

    @property
    def yc(self): return (self.y0 + self.y1) / 2


_engine = None


def from_image(image):
    """Words in a page image (a numpy array), in its pixels."""
    global _engine
    if _engine is None:
        from rapidocr import RapidOCR
        _engine = RapidOCR(params={"Global.log_level": "error"})
    r = _engine(image, return_word_box=True)
    out = []
    for i, words in enumerate(r.word_results or []):
        if not words or not isinstance(words[0], (tuple, list)): continue  # RapidOCR's sign for a line in which it read nothing
        for text, conf, box in words:
            xs, ys = [p[0] for p in box], [p[1] for p in box]
            out.append(Word(text, min(xs), min(ys), max(xs), max(ys), float(conf), i))
    return out


def from_pdf(page, scale):
    """Words in a pypdfium2 page's own text, scaled to image pixels. Music symbols are skipped."""
    text, height = page.get_textpage(), page.get_height()
    out, word, box, line = [], "", None, 0
    def flush():
        nonlocal word, box
        if word: out.append(Word(word, box[0] * scale, (height - box[3]) * scale, box[2] * scale, (height - box[1]) * scale, .99, line))
        word, box = "", None
    for i in range(text.count_chars()):
        c = text.get_text_range(i, 1)
        if not c.strip() or not c.isprintable() or 0xE000 <= ord(c[0]) <= 0xF8FF or ord(c[0]) < 32: flush(); continue
        b = text.get_charbox(i, loose=True)
        size = b[3] - b[1]
        if box:
            if abs(b[1] - box[1]) > .3 * size: flush(); line += 1
            elif not -.3 * size < b[0] - box[2] < .12 * size: flush()
        word += c
        box = (min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3])) if box else b
    flush()
    return out
