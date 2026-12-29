"""Looks for the Claude app on this computer."""
import os, pathlib, sys

APP_NAME, IS_PROTOCOL = 4, 0x1000  # Windows' own numbers


def opener(protocol):
    """The name of the program that Windows opens this kind of link with, or ""."""
    import ctypes
    size, name = ctypes.c_ulong(512), ctypes.create_unicode_buffer(512)
    failed = ctypes.WinDLL("shlwapi").AssocQueryStringW(ctypes.c_ulong(IS_PROTOCOL), APP_NAME, ctypes.c_wchar_p(protocol), None, name, ctypes.byref(size))
    return "" if failed else name.value


def look_on_a_mac(folders=None):
    return "installed" if any((f / "Claude.app").is_dir() for f in folders or (pathlib.Path("/Applications"), pathlib.Path.home() / "Applications")) else "missing"


def look(opener=opener, windows=os.name == "nt"):
    """"installed", "missing", or "unknown" when this can't be told."""
    if sys.platform == "darwin" and not windows: return look_on_a_mac()
    if not windows: return "unknown"
    try: return "installed" if opener("claude").lower().startswith("claude") else "missing"
    except (OSError, AttributeError): return "unknown"
