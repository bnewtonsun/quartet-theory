"""Finding the songs in a book, on made-up books."""
import json, pathlib, subprocess, sys

import pypdfium2 as pdfium
import pytest

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE))

import songbook
from kit import book

SONGS = [("River Song", 3, 4), ("Lantern Street", 5, 6), ("The Quiet Evening", 8, 9), ("Little Tag", 10, 10), ("Other Tag", 10, 10), ("Homeward (Reprise)", 11, 12)]


def find(data): return songbook.find_songs(pdfium.PdfDocument(data))


def test_the_contents_give_the_names_and_the_titles_give_the_pages():
    assert find(book.songbook()) == SONGS


@pytest.mark.parametrize("headers", [False, True])
def test_without_contents_the_titles_are_enough(headers):
    """A title that is repeated at the top of every page starts no new song. Of two songs on one page, only the first is seen."""
    assert find(book.songbook(contents=False, headers=headers)) == [s if s[0] != "Homeward (Reprise)" else ("Homeward", 11, 12) for s in SONGS if s[0] != "Other Tag"]


def test_a_scanned_book_is_read_from_its_pictures():
    source = pdfium.PdfDocument(book.songbook())
    scanned = pdfium.PdfDocument.new()
    for page in source:
        image = pdfium.PdfImage.new(scanned)
        image.set_bitmap(page.render(scale=2))
        image.set_matrix(pdfium.PdfMatrix().scale(612, 792))
        new = scanned.new_page(612, 792)
        new.insert_obj(image)
        new.gen_content()
    assert [(songbook.plain(t), a, b) for t, a, b in songbook.find_songs(scanned)] == [(songbook.plain(t), a, b) for t, a, b in SONGS]


def test_contents_that_do_not_fit_the_pages_are_left_out_of_account():
    pages = [book.page([(f"Wrong {w} . . . . {n}", 11, 80, 600 - 20 * n) for n, w in enumerate(("Apple", "Pear", "Plum", "Cherry"), 1)])]
    pages += [book.page([(title, 20, None, 720)], 4) for title in ("FIRST SONG", "SECOND TUNE", "THIRD AIR")]
    assert find(book.pdf(pages)) == [("First Song", 2, 2), ("Second Tune", 3, 3), ("Third Air", 4, 4)]


def test_a_song_that_ends_on_the_page_where_the_next_one_begins():
    pages = [book.page([(f"{t} . . . . {n}", 11, 80, 600 - 20 * i) for i, (t, n) in enumerate((("River Song", 1), ("Lantern Street", 2), ("Homeward", 3)))])]
    pages += [book.page([("RIVER SONG", 20, None, 720)], 4), book.page([("LANTERN STREET", 20, None, 420)], 4, 750), book.page([("HOMEWARD", 20, None, 720)], 4)]
    assert find(book.pdf(pages)) == [("River Song", 2, 3), ("Lantern Street", 3, 3), ("Homeward", 4, 4)]


def test_a_book_without_music_has_no_songs():
    assert find(book.pdf([book.page([("ONLY WORDS", 20, None, 700)])] * 3)) == []


def test_as_a_program_for_the_service(tmp_path):
    (tmp_path / "book.pdf").write_bytes(book.songbook())
    done = subprocess.run([sys.executable, str(HERE / "songbook.py"), "--json", "--name=x", str(tmp_path / "book.pdf"), str(tmp_path)], capture_output=True, text=True, check=True)
    said = [json.loads(line) for line in done.stdout.splitlines()]
    parts = [s["search"]["done"] for s in said]
    assert parts == sorted(parts) and list(dict.fromkeys(s["search"]["step"] for s in said)) == ["music", "contents", "match"]
    assert said[-1]["search"]["songs"] == 6 and said[-1]["search"]["scanned"] is False
    found = json.loads((tmp_path / "songs.json").read_text(encoding="utf-8"))
    sys.path.insert(0, str(HERE.parent / "contract"))
    from validate import schema_problems
    assert [p for s in said for p in schema_problems("job", dict(contractVersion="0.26", id="x" * 22, fileName="", state="reading", **s))] == []
    assert schema_problems("songs", found) == [] and found["pageCount"] == 12 and len(found["songs"]) == 6
    (tmp_path / "bad.pdf").write_bytes(b"%PDF-1.4 nothing")
    failed = subprocess.run([sys.executable, str(HERE / "songbook.py"), "--json", str(tmp_path / "bad.pdf"), str(tmp_path)], capture_output=True, text=True)
    assert json.loads(failed.stdout)["problem"]["code"] == "damaged"
