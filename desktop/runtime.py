"""Puts together the Python that comes inside the desktop version, with everything the app needs: nothing is downloaded or installed
on the computer of the person who uses it. Works on Linux, Windows and macOS, with Python 3.13 and pip.

Usage: python desktop/runtime.py <new folder> [windows | arm64 | x86_64]
The last two are Macs, with an Apple chip and with an Intel one.

Python for Windows is the official build, signed by the Python Software Foundation, from its package on nuget.org. The one for the Mac is
from the python-build-standalone project, because the official one works only from its own place on the disk. The libraries are those
in reader/windows/requirements.lock. Every file that is fetched has to match a hash that is written down here or there.
Downloads are kept in the folder in RUNTIME_CACHE, if that is set.
"""
import compileall, hashlib, http.client, io, os, pathlib, re, shutil, subprocess, sys, tarfile, tempfile, time, urllib.request, zipfile

HERE = pathlib.Path(__file__).resolve().parent
LOCK = HERE.parent / "reader/windows/requirements.lock"
PYTHON = ("https://api.nuget.org/v3-flatcontainer/python/3.13.14/python.3.13.14.nupkg", "9ac15cfa6cab1115c83d48f2af55c554efa4d1bb044bbc4ab1c9d17ad426e16c")
FOR_MACS = "https://github.com/astral-sh/python-build-standalone/releases/download/20260718/cpython-3.13.14%2B20260718-{}-apple-darwin-install_only_stripped.tar.gz"
PYTHON_FOR_MAC = {"arm64": (FOR_MACS.format("aarch64"), "06469835e1b0f73bcdb6c498a1d60ce579cc43a980754490a6f1e30062f43850"), "x86_64": (FOR_MACS.format("x86_64"), "93ec3863e3265ed87382a9216d2e973b47ab7ef330b496c0249bfc2bfc164cee")}
FITS = {"windows": "win_amd64", "arm64": "macosx_14_0_arm64", "x86_64": "macosx_14_0_x86_64"}  # macOS 14 or later. pip also takes what is made for earlier ones
# The versions in the lock file are not made for every Mac. These are the last ones that are: name, version and hash. Both read the same as the newer ones.
OPENCV = "opencv-python-headless"  # from 5.1 on for macOS 15 only
INSTEAD = {"arm64": {OPENCV: ("5.0.0.93", "030ca5e0837a2963ab36ef896baa9767eb8d2b83353fb28af5a521e40dd8756f")},
           "x86_64": {OPENCV: ("5.0.0.93", "1e55af3abfb462eeeabe5c775f12bdb36216d8a93a3583d69e6bd6e1d6ba7d00"),
                      "onnxruntime": ("1.23.2", "162f4ca894ec3de1a6fd53589e511e06ecdc3ff646849b62a9da7489dee9ce95")}}
MODELS = "https://github.com/liebharc/homr/releases/download/onnx_checkpoints/"
# As homr's download_weights fetches them for a PC without a graphics card: file, its folder in homr, hash.
NEEDED = (
    ("segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f", "segmentation", "1d4277354a8397a6830ef1279232e6d989c2d254b7451525e53ff3d3754b1f70"),
    ("encoder_pytorch_model_617-b37c78a93962ecd3b4d64c17c1e4e9452e695497", "transformer", "788a5a12836a4ec650ce1003f804ca9bcedfef748a2731bae403fd7be950cf89"),
    ("decoder_pytorch_model_617-b37c78a93962ecd3b4d64c17c1e4e9452e695497", "transformer", "92de68e9e5c83164e23c65b8e07f6ace3cc8df86eac26635bceeed7e6a33c978"),
    ("staff_relations_pdmx2-cc40992a36690003f7ed2bebe197016f19242fa6", "staff_relations", "d661c4c5b01d59e5a7a62d5d2f6e85ca59f511f752803fccbb71ec1fdc637034"),
    ("staff_pieces_h1-165e413e0edb2d8d2486e2bface8f345e6641ec9", "staff_relations", "fab3364f98cb161ca7bbbd4ad71f0770b038b92a319a9fdd4604c3c745e34eb3"),
    ("numbers_v1", "number_recognition", "9e110413494360be33db1653a403df90085f2cf3e73e6b34cfa7519fdd027473"),
)
# Only the reader's own measuring tools use scipy. The type descriptions are for people who write code.
LEFT_OUT = ("scipy", "types-pillow")
ONLY_WINDOWS = ("sys_platform == 'win32'",)  # conditions in the lock file that hold on Windows and not on a Mac
# Parts of Python and the libraries that nothing in the app uses: other installers, windows, videos and tests.
UNUSED = ("Lib/ensurepip", "Lib/idlelib", "Lib/tkinter", "Lib/turtledemo", "Lib/venv", "Lib/test", "Lib/site-packages/pip*", "Lib/site-packages/bin", "Lib/site-packages/Scripts", "Lib/site-packages/cv2/opencv_videoio_ffmpeg*.dll",
          "Lib/site-packages/onnxruntime/transformers", "Lib/site-packages/onnxruntime/tools", "Lib/site-packages/onnxruntime/quantization", "Lib/site-packages/numpy/**/tests",
          "Lib/site-packages/**/*.h", "Lib/site-packages/**/*.lib", "Lib/site-packages/**/*.pyi", "Lib/site-packages/**/*.pxd", "Lib/site-packages/**/*.pxi", "Lib/site-packages/**/*.pyx",  # for people who write code
          "DLLs/_tkinter.pyd", "DLLs/tcl*.dll", "DLLs/tk*.dll", "DLLs/_test*.pyd", "pythonw.exe")
# The same on a Mac, where the libraries of Python are in lib/python3.13.
UNUSED_ON_MAC = tuple(name.replace("Lib/", "lib/python3.13/") for name in UNUSED if name.startswith("Lib/")) + (
    "bin/idle*", "bin/pip*", "bin/pydoc*", "bin/*-config", "include", "share", "lib/pkgconfig", "lib/itcl*", "lib/tcl*", "lib/tk*", "lib/thread*", "lib/libtcl*", "lib/python3.13/config-*",
    "lib/python3.13/lib-dynload/_tkinter*", "lib/python3.13/lib-dynload/_test*")


def fetch(address, wanted):
    cache = pathlib.Path(os.environ["RUNTIME_CACHE"]) if os.environ.get("RUNTIME_CACHE") else None
    kept = cache and cache / wanted
    if kept and kept.is_file(): data = kept.read_bytes()
    else:
        for wait in (5, 20, 60, None):  # a server that does not answer once should not end a whole build
            try:
                with urllib.request.urlopen(address, timeout=120) as answer: data = answer.read()
                break
            except (OSError, http.client.HTTPException):
                if wait is None: raise
                time.sleep(wait)
    if hashlib.sha256(data).hexdigest() != wanted: raise SystemExit(f"{address} is not the expected file.")
    if kept and not kept.is_file():
        cache.mkdir(parents=True, exist_ok=True)
        kept.write_bytes(data)
    return data


def needed_libraries(system="windows"):
    """The lock file without what is left out. Its entries start at the beginning of a line. pip would compare "only on Windows" and
    the like with the computer that this runs on, so those conditions are settled here."""
    keep = []
    for entry in re.split(r"\n(?=[a-z0-9])", LOCK.read_text(encoding="utf-8")):
        condition = re.search(r" ; (.+?) \\\n", entry)
        name = entry.split("==")[0]
        if name in LEFT_OUT: continue
        if other := INSTEAD.get(system, {}).get(name): entry = f"{name}=={other[0]} \\\n    --hash=sha256:{other[1]}"
        if condition:
            if condition[1] not in ONLY_WINDOWS: raise SystemExit(f"Is this for Windows? {condition[1]}. Add it to ONLY_WINDOWS or LEFT_OUT.")
            if system != "windows": continue
            entry = entry.replace(condition[0], " \\\n")
        keep.append(entry)
    return "\n".join(keep) + "\n"


def build(target, system="windows"):
    target = pathlib.Path(target)
    if target.exists(): raise SystemExit(f"{target} exists already.")
    mac = system in PYTHON_FOR_MAC
    if not mac and system != "windows": raise SystemExit(f"There is no version for {system}.")
    if mac:
        with tempfile.TemporaryDirectory() as work, tarfile.open(fileobj=io.BytesIO(fetch(*PYTHON_FOR_MAC[system]))) as t:
            t.extractall(work, filter="data")
            shutil.copytree(pathlib.Path(work) / "python", target, symlinks=True)
    else: unpack_for_windows(target)
    library = target / ("lib/python3.13" if mac else "Lib")
    packages = library / "site-packages"
    with tempfile.TemporaryDirectory() as work:
        wanted = pathlib.Path(work) / "wanted.txt"
        wanted.write_text(needed_libraries(system), encoding="utf-8")
        libraries = pathlib.Path(work) / "libraries"
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-deps", "--no-compile", "--require-hashes", "--only-binary", ":all:",
                        "--platform", FITS[system], "--implementation", "cp", "--python-version", "3.13", "--target", str(libraries), "-r", str(wanted)], check=True)
        if not mac: place_visual_c(libraries, target)
        shutil.copytree(libraries, packages, dirs_exist_ok=True)
    for name, folder, wanted in NEEDED:
        (packages / "homr" / folder).mkdir(exist_ok=True)
        with zipfile.ZipFile(io.BytesIO(fetch(f"{MODELS}{name}.zip", wanted))) as z: (packages / "homr" / folder / f"{name}.onnx").write_bytes(z.read(f"{name}.onnx"))
    for pattern in UNUSED_ON_MAC if mac else UNUSED:
        for found in list(target.glob(pattern)): shutil.rmtree(found) if found.is_dir() and not found.is_symlink() else found.unlink()
    # The app says this to the Python it starts itself, but Claude and others can start it too.
    if mac: (packages / "sitecustomize.py").write_text("import sys\nsys.dont_write_bytecode = True  # a file more inside the app would break its signature\n")
    # The Store version cannot write beside its files, and a file more would break the signature on a Mac, so what Python would keep there after the first start is made now.
    if sys.version_info[:2] == (3, 13): compileall.compile_dir(library, quiet=2, workers=0, stripdir=str(target), invalidation_mode=compileall.py_compile.PycInvalidationMode.UNCHECKED_HASH)
    else: raise SystemExit("This needs Python 3.13, the version that goes into the app.")


def unpack_for_windows(target):
    with zipfile.ZipFile(io.BytesIO(fetch(*PYTHON))) as z:
        for name in z.namelist():
            if name.startswith("tools/") and not name.startswith(("tools/include/", "tools/libs/")) and not name.endswith("/"):
                file = target / name.removeprefix("tools/")
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(z.read(name))


def place_visual_c(libraries, target):
    """Windows looks for the Visual C++ files beside the Python program itself. Python brings two of them already."""
    for folder in (libraries, *(f for f in libraries.iterdir() if f.name.lower() in ("bin", "scripts"))):
        for file in list(folder.glob("*140*.dll")):
            if not (target / file.name).exists(): shutil.copy(file, target)
            file.unlink()
    if not (target / "msvcp140.dll").exists(): raise SystemExit("The Visual C++ files are missing.")


if __name__ == "__main__": build(*sys.argv[1:3])
