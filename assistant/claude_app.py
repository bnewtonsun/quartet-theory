"""Looks for the Claude app on this PC, and opens the extension in it."""
import os, shutil
from pathlib import Path

EXTENSION = Path(__file__).resolve().parent.parent / "app/dist/quartet-theory.mcpb"
NAME, APP_NAME, IS_PROTOCOL = "Quartet Theory for Claude.mcpb", 4, 0x1000  # the last two are Windows' own numbers


def opener(what, flags=0):
    """The name of the program that Windows opens this kind of file or link with, or ""."""
    import ctypes
    size, name = ctypes.c_ulong(512), ctypes.create_unicode_buffer(512)
    failed = ctypes.WinDLL("shlwapi").AssocQueryStringW(ctypes.c_ulong(flags), APP_NAME, ctypes.c_wchar_p(what), None, name, ctypes.byref(size))
    return "" if failed else name.value


def look(opener=opener, windows=os.name == "nt"):
    """"opens" when a double click on an extension goes to the Claude app, "installed" when only the app itself was found,
    "missing", or "unknown" when this can't be told."""
    if not windows: return "unknown"
    is_claude = lambda name: name.lower().startswith("claude")
    try:
        if is_claude(opener(".mcpb")): return "opens"
        return "installed" if is_claude(opener("claude", IS_PROTOCOL)) else "missing"
    except (OSError, AttributeError): return "unknown"


def hand_over(folder=None, open_file=None):
    """Puts the extension into the person's own folder, because the Claude app may not see into the one of an app from the
    Microsoft Store, and opens it there. The Claude app then asks the person whether to install it."""
    folder = folder or Path.home() / "Barbershop"
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(EXTENSION, folder / NAME)
    (open_file or os.startfile)(folder / NAME)
