"""Keeps one password on this computer, locked by the system for the person who is signed in to it: with the data protection of Windows,
or in the keychain of a Mac. Elsewhere it keeps nothing, and the person signs in again after each start.

What `write` returns goes into the app's settings. On Windows that is the locked password, and on a Mac only a sign that there is one."""
import base64
import ctypes
import sys

SERVICE = "Quartet Theory: "
IN_KEYCHAIN = "keychain"


class Blob(ctypes.Structure): _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]


def windows(name, data):
    """CryptProtectData or CryptUnprotectData. None when Windows refuses, for example for another person's settings."""
    crypt, kernel = ctypes.WinDLL("crypt32"), ctypes.WinDLL("kernel32")
    call = getattr(crypt, name)
    call.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(Blob)]
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    held, out = ctypes.create_string_buffer(data, len(data)), Blob()
    if not call(Blob(len(data), ctypes.addressof(held)), None, None, None, None, 1, out): return None  # 1: never show a window
    try: return ctypes.string_at(out.data, out.size)
    finally: kernel.LocalFree(out.data)


class Keychain:
    """The keychain of a Mac. It never shows a window: what it can't do without asking counts as not there."""

    def __init__(self):
        self.lib = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
        self.core = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        text, size, any_ = ctypes.c_char_p, ctypes.c_uint32, ctypes.c_void_p
        self.lib.SecKeychainAddGenericPassword.argtypes = [any_, size, text, size, text, size, text, any_]
        self.lib.SecKeychainFindGenericPassword.argtypes = [any_, size, text, size, text, any_, any_, any_]
        self.lib.SecKeychainItemFreeContent.argtypes, self.lib.SecKeychainItemDelete.argtypes = [any_, any_], [any_]
        self.core.CFRelease.argtypes, self.core.CFRelease.restype = [any_], None
        self.lib.SecKeychainSetUserInteractionAllowed(ctypes.c_ubyte(0))

    def find(self, service, account, delete=False):
        size, data, item = ctypes.c_uint32(), ctypes.c_void_p(), ctypes.c_void_p()
        s, a = service.encode(), account.encode()
        want = (None, None) if delete else (ctypes.byref(size), ctypes.byref(data))
        if self.lib.SecKeychainFindGenericPassword(None, len(s), s, len(a), a, *want, ctypes.byref(item)): return None
        try:
            if delete: return self.lib.SecKeychainItemDelete(item) == 0
            found = ctypes.string_at(data, size.value)
            self.lib.SecKeychainItemFreeContent(None, data)
            return found
        finally: self.core.CFRelease(item)

    def add(self, service, account, secret):
        s, a = service.encode(), account.encode()
        self.find(service, account, delete=True)
        return self.lib.SecKeychainAddGenericPassword(None, len(s), s, len(a), a, len(secret), secret, None) == 0


class Keeper:
    def __init__(self):
        self.chain = None
        if sys.platform == "darwin":
            try: self.chain = Keychain()
            except (OSError, AttributeError): pass
        self.works = sys.platform == "win32" or self.chain is not None

    def write(self, address, username, password):
        """What to keep in the settings, or None when it could not be locked away."""
        try:
            if self.chain: return IN_KEYCHAIN if self.chain.add(SERVICE + address, username, password.encode()) else None
            if sys.platform == "win32" and (locked := windows("CryptProtectData", password.encode())): return base64.b64encode(locked).decode()
        except OSError: pass
        return None

    def read(self, address, username, secret):
        try:
            if self.chain: found = self.chain.find(SERVICE + address, username) if secret == IN_KEYCHAIN else None
            else: found = windows("CryptUnprotectData", base64.b64decode(secret)) if sys.platform == "win32" else None
            return found.decode() if found else None
        except (OSError, ValueError): return None

    def remove(self, address, username, secret):
        try:
            if self.chain and secret == IN_KEYCHAIN: self.chain.find(SERVICE + address, username, delete=True)
        except OSError: pass
