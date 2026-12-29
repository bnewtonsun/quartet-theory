"""Tests that reading several things at once changes nothing. They need homr installed, but not its models."""
import pathlib, sys, threading, time

import numpy as np
import pytest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
pytest.importorskip("homr")

import homr_page, read
from homr import staff_dewarping


def one_by_one(mesh, points):
    """homr's own way: the first triangle that holds the point."""
    return [next((k for k, t in enumerate(mesh.simplices) if mesh._point_in_triangle(p, mesh.points[t])), -1) for p in points]


def test_the_quick_search_finds_the_triangles_that_homr_finds():
    rng = np.random.default_rng(1)
    corners = np.array([(x, y + rng.integers(-3, 4)) for y in range(0, 301, 60) for x in range(0, 1201, 80)], np.float32)
    mesh = staff_dewarping.DelaunayTriangulation(corners)
    points = np.vstack([rng.uniform((-20, -20), (1220, 320), (400, 2)).astype(np.float32), corners, (corners[1:] + corners[:-1]) / 2])  # also on corners and sides
    found = mesh.find_simplex(points)
    assert list(found) == one_by_one(mesh, points)
    assert -1 in found and len(set(found)) > 50


def test_staves_read_together_come_back_in_order(monkeypatch):
    def plain(names): return [homr_page.staff_parsing.parse_staff_image(name) for name in names]

    def slow(name):
        time.sleep(.05 if name == "a" else 0)
        return [name.upper()]

    monkeypatch.setattr(homr_page, "plain_staffs", plain)
    monkeypatch.setattr(homr_page, "plain_staff", slow)
    assert homr_page.parse_staffs(["a", "b", "c"]) == [["A"], ["B"], ["C"]]


def fake_pages(count): return ((np.full((4, 4, 3), i, np.uint8), None, None, True) for i in range(1, count + 1))


def test_pages_come_in_order_and_hand_on_their_meters(monkeypatch, tmp_path):
    lock, seen = threading.Lock(), []

    def read_page(file, times):
        assert file.exists()
        with lock: seen.append((file.name, times))
        return file.name, (times or 0) + 1

    monkeypatch.setattr(read, "read_page", read_page)
    got = [(page[0][0, 0, 0], both) for page, both in read.read_ahead(fake_pages(3), tmp_path)]
    assert got == [(i, [f"page{i}-0.png", f"page{i}-1.png"]) for i in (1, 2, 3)]
    assert sorted(seen, key=str) == sorted(((f"page{i}-{k}.png", i - 1 or None) for i in (1, 2, 3) for k in (0, 1)), key=str)


def test_a_failure_in_a_reading_is_not_hidden(monkeypatch, tmp_path):
    def read_page(file, times): raise ValueError(file.name)

    monkeypatch.setattr(read, "read_page", read_page)
    with pytest.raises(ValueError): list(read.read_ahead(fake_pages(2), tmp_path))
