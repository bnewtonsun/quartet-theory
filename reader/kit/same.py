"""Reads files with two versions of the reader and says whether the results are the same, to the letter.

For changes that should only save time. No answer key is needed, so any sheet music will do.
Usage: python -m kit.same <old reader folder> <new reader folder> <file>..."""
import pathlib, subprocess, sys, tempfile, time

RESULTS = "score.musicxml", "reading.json"


def read(reader, file, out):
    """(seconds, {result: its bytes}). A file that cannot be read gives the reader's message instead."""
    began = time.monotonic()
    r = subprocess.run([sys.executable, str(pathlib.Path(reader) / "read.py"), str(file), str(out), "--json", "--name=file"], capture_output=True, text=True, encoding="utf-8", errors="replace")
    took = time.monotonic() - began
    if not r.returncode: return took, {name: (pathlib.Path(out) / name).read_bytes() for name in RESULTS}
    problems = [line for line in r.stdout.splitlines() if '"problem"' in line]
    if not problems: raise RuntimeError(f"{reader} failed on {file}: {r.stderr[-800:]}")
    return took, {"problem": problems[-1]}


def main(old, new, *files):
    different, seconds = 0, [0, 0]
    for file in files:
        with tempfile.TemporaryDirectory() as tmp: a, b = [read(reader, file, pathlib.Path(tmp) / str(k)) for k, reader in enumerate((old, new))]
        same = a[1] == b[1]
        different += not same
        seconds = [seconds[0] + a[0], seconds[1] + b[0]]
        print(f"{'same     ' if same else 'DIFFERENT'} {a[0]:6.1f} s {b[0]:6.1f} s  {file}", flush=True)
    print(f"{len(files) - different} of {len(files)} files the same, {seconds[0]:.0f} s before, {seconds[1]:.0f} s now")
    return different


if __name__ == "__main__": sys.exit(bool(main(*sys.argv[1:])))
