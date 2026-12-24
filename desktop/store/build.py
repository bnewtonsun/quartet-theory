"""Puts together the folder that becomes the Microsoft Store version. On Windows, makeappx turns it into a package.

Usage: python desktop/store/build.py <folder with the built web pages> <new folder>
identity.json holds the name and publisher that the Store gave this app. A copy of the code without that file makes a test version.
"""
import json, pathlib, shutil, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import build  # noqa: E402

IDENTITY = HERE / "identity.json"
TEST = dict(NAME="QuartetTheory.Test", PUBLISHER="CN=Quartet Theory Test", PUBLISHER_NAME="Quartet Theory Test")


def store(pages, target):
    target = pathlib.Path(target)
    target.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as work: _, parts = build.assemble(pages, target, pathlib.Path(work))
    (target / "store").mkdir()
    for picture in HERE.glob("*.png"): shutil.copy(picture, target / "store")
    text = (HERE / "AppxManifest.xml").read_text(encoding="utf-8")
    # The Store wants a first number above 0 and keeps the last one for itself, so version 0.9 is 1.9.0.0 there.
    values = (json.loads(IDENTITY.read_text(encoding="utf-8")) if IDENTITY.exists() else TEST) | {"VERSION": f"{int(parts[0]) + 1}.{parts[1]}.{parts[2]}.0"}
    for name, value in values.items(): text = text.replace("{" + name + "}", value)
    (target / "AppxManifest.xml").write_text(text, encoding="utf-8")


if __name__ == "__main__": store(*sys.argv[1:3])
