"""Remembers which source the library in this folder was built from.

`check.py` fails when Host.cpp or CMakeLists.txt changed since then. After putting a new singing_host.dll here, from the
Windows workflow, run `check.py new`.
"""
import hashlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NOTE = HERE / "singing_host.txt"


def source(): return hashlib.sha256(b"".join((HERE / f).read_bytes().replace(b"\r\n", b"\n") for f in ("Host.cpp", "CMakeLists.txt"))).hexdigest()


def library(): return hashlib.sha256((HERE / "singing_host.dll").read_bytes()).hexdigest()


if __name__ == "__main__":
    now = f"source {source()}\nlibrary {library()}\n"
    if sys.argv[1:] == ["new"]: NOTE.write_text(now, newline="\n")
    elif NOTE.read_text() != now: sys.exit("singing_host.dll was not built from this source. Take the new one from the Windows workflow and run `check.py new`.")
