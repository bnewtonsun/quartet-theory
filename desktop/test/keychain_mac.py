"""An update of the app has a new signature, so to the keychain of a Mac it is another program. Its password may then be asked for again, but
nothing may hang, and the new password has to be kept.
    python desktop/test/keychain_mac.py <the Python of one version> <the Python of another>"""
import os, pathlib, subprocess, sys

VOCALS = pathlib.Path(__file__).resolve().parents[2] / "vocals"
ADDRESS = "https://update.example.org"


def run(python, code):
    start = f"from keeper import Keeper, IN_KEYCHAIN as K\nk = Keeper(); a = ({ADDRESS!r}, 'sam')\nassert k.chain\n"
    done = subprocess.run([python, "-c", start + code], env=os.environ | {"PYTHONPATH": str(VOCALS), "PYTHONDONTWRITEBYTECODE": "1"}, capture_output=True, text=True, timeout=60)
    if done.returncode: sys.exit(f"{python} failed: {done.stderr}")
    return done.stdout.strip()


old, new = sys.argv[1:]
print("the old version keeps it:", run(old, "print(k.write(*a, 'one'))"))
assert run(old, "print(k.read(*a, K))") == "one"
print("the new version reads:", run(new, "print(k.read(*a, K))"))
print("the new version keeps another:", kept := run(new, "print(k.write(*a, 'two'))"))
assert kept == "keychain", "after an update the password could not be kept"
assert run(new, "print(k.read(*a, K))") == "two"
run(new, "k.remove(*a, K)")
assert run(new, "print(k.read(*a, K))") == "None"
print("The keychain works across versions.")
