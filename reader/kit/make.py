"""Build test pages. Usage: python -m kit.make <folder> [songs per engraver] [first seed]"""
import sys
from concurrent.futures import ThreadPoolExecutor

from .engrave import engrave
from .songs import make_song


def main(folder, count=10, first=1):
    jobs = [(e, s) for e in ("lilypond", "musescore") for s in range(first, first + count)]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda j: engrave(make_song(j[1]), j[0], f"{folder}/{j[0]}-{j[1]:03d}", j[1]), jobs))
    print(f"{len(jobs)} songs in {folder}")


if __name__ == "__main__":
    main(sys.argv[1], *map(int, sys.argv[2:]))
