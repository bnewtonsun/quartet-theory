"""Puts together the folder that becomes the Microsoft Store version. pack.py turns it into a package.

Usage: python desktop/store/build.py <folder with the built web pages> <new folder>
identity.json holds the name and publisher that the Store gave this app. A copy of the code without that file makes a test version.
"""
import json, pathlib, re, shutil, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import build  # noqa: E402

IDENTITY = HERE / "identity.json"
TEST = dict(NAME="QuartetTheory.Test", PUBLISHER="CN=Quartet Theory Test", PUBLISHER_NAME="Quartet Theory Test")


def refusals(text, names):
    """What Partner Center refuses although Windows installs it. Each line is a refusal we met or one of Microsoft's written rules:
    https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements"""
    found = []
    if re.search(r'AppListEntry\s*=\s*"none"', text): found.append("an entry that is hidden from the Start menu, a \"headless app\"")
    if text.count('Category="windows.appExecutionAlias"') > text.count("<Application "): found.append("more than one name for the command line in an entry")
    if 'Subsystem="console"' in text and 'SupportsMultipleInstances="true"' not in text: found.append("a console command in an entry that does not say that it can run several times")
    first, *_, last = re.search(r'<Identity [^>]*Version="([\d.]+)"', text)[1].split(".")
    if first == "0" or last != "0": found.append("a version that begins with 0 or does not end with 0")
    if odd := [n for n in names if not n.isascii()]: found.append(f"names of files with special letters: {odd[:5]}")
    if wanted := set(re.findall(r"<rescap:Capability Name=\"(\w+)\"", text)) - {"runFullTrust"}: found.append(f"permissions we have not explained to the Store: {wanted}")
    return found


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
    if found := refusals(text, [f.relative_to(target).as_posix() for f in target.rglob("*")]): raise SystemExit("The Store would refuse this package: " + "; ".join(found))


if __name__ == "__main__": store(*sys.argv[1:3])
