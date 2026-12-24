"""Makes the copy of this repository that is meant for the public, without this one's history.

Usage: python tools/public_copy.py <folder> [what changed]
A new folder becomes a repository with one commit. In a clone of the public repository, everything becomes one more commit.

It takes what is committed, not what is being edited. It publishes nothing.
"""
import pathlib, re, shutil, subprocess, sys, tarfile, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
# The plugin trial is an experiment that the app does not use. The Windows workflow tests it, and needs this repository's history.
# The Store identity belongs to the one who publishes the app there.
LEFT_OUT = ("vocals/plugin/", ".github/workflows/windows.yml", "desktop/store/identity.json")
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


def copy(target, words="Quartet Theory"):
    target = pathlib.Path(target).resolve()
    git = lambda *more, at=ROOT: subprocess.run(["git", "-C", str(at), *more], check=True, capture_output=True, text=True).stdout.strip()
    with tempfile.TemporaryDirectory() as work:
        archive, new = pathlib.Path(work) / "copy.tar", pathlib.Path(work) / "copy"
        git("archive", "--output", str(archive), "HEAD")
        with tarfile.open(archive) as tar:
            tar.extractall(new, [m for m in tar.getmembers() if not f"{m.name}/".startswith(LEFT_OUT) and not m.name.startswith(LEFT_OUT)], filter="data")
        if found := list(problems(new)): raise SystemExit("Not ready for the public:\n" + "\n".join(found))
        if not target.exists():
            target.mkdir(parents=True)
            git("init", "--quiet", "--initial-branch", "main", at=target)
        elif not (target / ".git").exists() or git("status", "--porcelain", at=target): raise SystemExit(f"{target} is not a clone without changes.")
        elif git("ls-files", at=target): git("rm", "--quiet", "-r", ".", at=target)
        shutil.copytree(new, target, dirs_exist_ok=True)
    git("add", "--all", at=target)
    if not git("status", "--porcelain", at=target): raise SystemExit("Nothing is new.")
    git("commit", "--quiet", "--message", words, at=target)
    print(f"{target}: {len(git('ls-files', at=target).splitlines())} files, last commit by {git('log', '-1', '--format=%an <%ae>', at=target)}")


if __name__ == "__main__": copy(*sys.argv[1:3])
