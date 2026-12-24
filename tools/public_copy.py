"""Makes the copy of this repository that is meant for the public, as a new repository with one commit and no history.

Usage: python tools/public_copy.py <new folder>

It takes what is committed, not what is being edited. It publishes nothing.
"""
import pathlib, re, subprocess, sys, tarfile, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
# The plugin trial is an experiment that the app does not use. The Windows workflow tests it, and needs this repository's history.
LEFT_OUT = ("vocals/plugin/", ".github/workflows/windows.yml")
PRIVATE = {
    "a key": r"sk-ant-(?!secret-1234|stand-in-1234)[\w-]{8,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY",
    "a private link": r"claude\.ai/(artifact|code|project|chat)",
    "an email address": r"[\w.+-]+@[\w-]+(\.[\w-]+)*\.(com|net|org|edu|gov|io|uk|de)\b",
}
# License texts name their authors, and package lists hold names such as a@1.2.
THIRD_PARTY = ("LICENSE", "COPYRIGHT.txt", "OFL.txt", "package-lock.json", "app/licenses/")


def problems(folder):
    for file in sorted(f for f in folder.rglob("*") if f.is_file()):
        name = file.relative_to(folder).as_posix()
        if name == "tools/public_copy.py": continue
        text = file.read_bytes().decode("utf-8", "replace")
        for what, pattern in PRIVATE.items():
            if what == "an email address" and (any(part in name for part in THIRD_PARTY) or "\0" in text): continue
            if found := re.search(pattern, text): yield f"{name} holds {what}: {found[0]}"


def copy(target):
    target = pathlib.Path(target).resolve()
    if target.exists(): raise SystemExit(f"{target} exists already.")
    git = lambda *more, at=ROOT: subprocess.run(["git", "-C", str(at), *more], check=True, capture_output=True, text=True).stdout.strip()
    target.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as work:
        archive = pathlib.Path(work) / "copy.tar"
        git("archive", "--output", str(archive), "HEAD")
        with tarfile.open(archive) as tar:
            tar.extractall(target, [m for m in tar.getmembers() if not f"{m.name}/".startswith(LEFT_OUT) and not m.name.startswith(LEFT_OUT)], filter="data")
    if found := list(problems(target)): raise SystemExit("Not ready for the public:\n" + "\n".join(found))
    git("init", "--quiet", "--initial-branch", "main", at=target)
    git("add", "--all", at=target)
    git("commit", "--quiet", "--message", "Quartet Workshop", at=target)
    print(f"{target}: {len(git('ls-files', at=target).splitlines())} files, one commit by {git('log', '-1', '--format=%an <%ae>', at=target)}")


if __name__ == "__main__": copy(sys.argv[1])
