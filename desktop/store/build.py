"""Puts together the folder that becomes the Microsoft Store version. On Windows, makeappx turns it into a package.

Usage: python desktop/store/build.py <folder with the built web pages> <new folder> [--plain]
With --plain it asks for no special permission, so Windows hides the script for Synthesizer V from Synthesizer V.
NAME, PUBLISHER and PUBLISHER_NAME come from the environment. The Store gives them out; without them, it is a test copy.
"""
import os, pathlib, re, shutil, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import build  # noqa: E402

TEST = dict(NAME="QuartetWorkshop.Test", PUBLISHER="CN=Quartet Workshop Test", PUBLISHER_NAME="Quartet Workshop Test")


def store(pages, target, plain=False):
    target = pathlib.Path(target)
    target.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as work: _, parts = build.assemble(pages, target, pathlib.Path(work))
    (target / "store").mkdir()
    for picture in HERE.glob("*.png"): shutil.copy(picture, target / "store")
    text = (HERE / "AppxManifest.xml").read_text(encoding="utf-8")
    if plain:
        text = re.sub(r"\s*<!-- Synthesizer V.*?</virtualization:FileSystemWriteVirtualization>", "", text, flags=re.S)
        text = text.replace('    <rescap:Capability Name="unvirtualizedResources" />\n', "")
    # The Store wants a first number above 0 and keeps the last one for itself, so version 0.9 is 1.9.0.0 there.
    values = {name: os.environ.get(name) or default for name, default in TEST.items()} | {"VERSION": f"{int(parts[0]) + 1}.{parts[1]}.{parts[2]}.0"}
    for name, value in values.items(): text = text.replace("{" + name + "}", value)
    (target / "AppxManifest.xml").write_text(text, encoding="utf-8")


if __name__ == "__main__": store(*[a for a in sys.argv[1:] if a != "--plain"], plain="--plain" in sys.argv)
