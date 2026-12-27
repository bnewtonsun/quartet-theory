"""The music in a person's folders, for an assistant that they ask to work through them. It shows and reads only music, writes only
song files, and never replaces a file that has changed since it was read. contract/README.md has the rules."""
import hashlib, os, pathlib, tempfile

SONG = ".barbershop"
MUSIC = (".pdf", ".png", ".jpg", ".jpeg", ".musicxml", ".mxl", SONG)
MOST_FILES, MAX_BYTES = 500, 400 * 10**6
PLACES = ("Desktop", "Documents", "Downloads", "Music", "OneDrive", "Barbershop")


class Refusal(Exception): pass


def sha256(data): return hashlib.sha256(data).hexdigest()


def place(text):
    """A full path. "~" is the person's own folder, and a bare name such as Documents is looked for there."""
    text = text.strip().strip('"')
    # Windows would sign in at another computer with the person's account just to look there.
    if text.replace("/", "\\").startswith("\\\\") or "\0" in text: raise Refusal("Only folders on this computer can be used, or drives that have a letter.")
    try: path = pathlib.Path(text).expanduser()
    except RuntimeError: raise Refusal(f"There is no folder {text}.") from None
    if not path.is_absolute(): path = pathlib.Path.home() / path
    return path


def folder_at(text):
    path = place(text)
    try:
        if path.is_dir(): return path
    except OSError: pass
    raise Refusal(f"There is no folder {path}. list_folder without a folder gives places to start from.")


def listing(text):
    path = folder_at(text) if text else pathlib.Path.home()
    try: inside = sorted(path.iterdir(), key=lambda p: p.name.lower())
    except OSError: raise Refusal(f"The folder {path} can't be opened.") from None
    def is_dir(p):
        try: return p.is_dir()
        except OSError: return False
    folders = [p.name for p in inside if p.name[0] not in ".$~" and is_dir(p)]
    if not text: folders = [n for n in PLACES if n in folders]
    names = [p.name for p in inside if p.suffix.lower() in MUSIC and p.name[0] not in ".~" and not is_dir(p)]
    songs = {n for n in names if n.lower().endswith(SONG)}
    if len(names) > MOST_FILES: raise Refusal(f"The folder {path} holds {len(names)} pieces of music, which is too many for one list. Ask the person for a smaller folder.")
    return dict(path=str(path), folders=folders, files=[dict(name=n, **({"song": s} if (s := pathlib.Path(n).stem + SONG) in songs and s != n else {})) for n in names])


def read(text):
    path = place(text)
    if path.suffix.lower() not in MUSIC: raise Refusal("Only PDFs, pictures of pages, MusicXML and song files can be opened.")
    try:
        if not path.is_file(): raise Refusal(f"There is no file {path}.")
        if path.stat().st_size > MAX_BYTES: raise Refusal(f"{path.name} is too large.")
        data = path.read_bytes()
    except OSError: raise Refusal(f"{path} can't be read.") from None
    return path, data


def write(folder, name, data, replaces=""):
    """Writes a song file and gives its path. A name that is taken gets a number."""
    folder = folder_at(folder)
    stem = "".join("-" if c in '\\/:*?"<>|' or ord(c) < 32 else c for c in name.removesuffix(SONG)).strip(" .")[:120] or "Song"
    if data[:4] != b"PK\3\4": raise Refusal("This is not a song file.")
    target, temporary = folder / (stem + SONG), None
    try:
        with tempfile.NamedTemporaryFile(dir=folder, prefix="~", suffix=".tmp", delete=False) as f:
            temporary = pathlib.Path(f.name)
            f.write(data)
        if replaces and target.is_file() and sha256(target.read_bytes()) == replaces: os.replace(temporary, target)
        else:
            for n in range(1, 1000):
                target = folder / f"{stem}{f' ({n})' if n > 1 else ''}{SONG}"
                try: os.close(os.open(target, os.O_CREAT | os.O_EXCL))  # so that nothing else can take the name
                except FileExistsError: continue
                os.replace(temporary, target)
                break
            else: raise Refusal(f"There are too many files called {stem} in {folder}.")
    except OSError: raise Refusal(f"The song can't be saved in {folder}.") from None
    finally:
        if temporary: temporary.unlink(missing_ok=True)
    return dict(folder=str(folder), name=target.name, path=str(target), sha256=sha256(data))
