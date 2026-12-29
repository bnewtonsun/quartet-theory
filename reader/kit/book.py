"""Makes a small songbook as a PDF, with made-up songs, for trying out the search for songs. The staves hold no notes."""


def page(texts, staves=0, top=620):
    """The drawing of one page. `texts` are (words, size, left or None for the middle, height above the bottom)."""
    out = []
    for words, size, x, y in texts:
        x = 306 - len(words) * size * .27 if x is None else x
        out.append(f"BT /F1 {size} Tf {x:.1f} {y} Td ({words.translate({40: r'\(', 41: r'\)'})}) Tj ET")
    for s in range(staves):
        out += [f"50 {top - s * 70 - line * 5} m 560 {top - s * 70 - line * 5} l S" for line in range(5)]
    return "\n".join([".6 w", *out])


def pdf(pages):
    parts = ["<</Type/Catalog/Pages 2 0 R>>", f"<</Type/Pages/Count {len(pages)}/Kids[{' '.join(f'{4 + 2 * i} 0 R' for i in range(len(pages)))}]>>",
             "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    for i, drawing in enumerate(pages):
        parts += [f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents {5 + 2 * i} 0 R>>", f"<</Length {len(drawing)}>>\nstream\n{drawing}\nendstream"]
    out, places = b"%PDF-1.4\n", []
    for n, part in enumerate(parts, 1):
        places.append(len(out))
        out += f"{n} 0 obj\n{part}\nendobj\n".encode("latin-1")
    table = "".join(f"{p:010} 00000 n \n" for p in places)
    return out + f"xref\n0 {len(parts) + 1}\n0000000000 65535 f \n{table}trailer\n<</Size {len(parts) + 1}/Root 1 0 R>>\nstartxref\n{len(out)}\n%%EOF".encode()


def songbook(contents=True, headers=False):
    """Twelve pages: a cover, the contents or a foreword, and five songs. Two short ones share a page, and one ends with a page of words."""
    listed = [("River Song", 1), ("Lantern Street", 3), ("Evening, The (see The Quiet Evening)", 6), ("Quiet Evening, The", 6), ("Little Tag", 8), ("Other Tag", 8), ("Homeward (Reprise)", 9)]
    front = [(f"{t} . . . . . . {n}", 11, 80, 600 - 20 * i) for i, (t, n) in enumerate(listed)] if contents else [("This is a book of songs that nobody wrote.", 11, 80, 600)]
    start = lambda title: page([(title, 20, None, 720), ("Words and Music by NOBODY", 10, 380, 690)], 4, 620)
    more = lambda title: page([(title, 12, None, 750)] * headers + [("sung words a - bove the staff", 10, 90, 728)], 6, 700)
    return pdf([page([("A BOOK OF SONGS", 30, None, 500)]), page([("CONTENTS", 20, None, 700), *front]),
                start("RIVER SONG"), more("River Song"),
                start("LANTERN STREET"), more("Lantern Street"), page([("Performance notes", 16, None, 700), ("Sing it as you like.", 11, 80, 650)]),
                start("THE QUIET EVENING"), more("The Quiet Evening"),
                page([("LITTLE TAG", 20, None, 720), ("OTHER TAG", 20, None, 400)], 2, 620) + "\n" + page([], 2, 350),
                start("HOMEWARD"), more("Homeward")])


if __name__ == "__main__":
    import pathlib, sys
    pathlib.Path(sys.argv[1]).write_bytes(songbook())
