"""Reads and writes the project inside the state that an audio host saves for the plugin of Synthesizer V Studio 2.

The host wraps the plugin's data in a small XML file. The data is plain JSON that holds the project as a text, and a fixed
end. Everything around the project is kept as it is, and a state of another form is refused.
"""
import json
import re
import struct

ALPHABET = ".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+"
MAGIC = 0x21324356


class UnknownState(Exception):
    pass


def _decode(text):
    size, _, letters = text.partition(".")
    values = [ALPHABET.index(letter) for letter in letters] + [0] * 3
    out = bytearray()
    for i in range(0, len(values) - 3, 4):
        a, b, c, d = values[i:i + 4]
        out += (a | b << 6 | c << 12 | d << 18).to_bytes(3, "little")
    return bytes(out[:int(size)])


def _encode(data):
    out = []
    for i in range(0, len(data), 3):
        value = int.from_bytes(data[i:i + 3], "little")
        out += [ALPHABET[value >> shift & 63] for shift in (0, 6, 12, 18)]
    return f"{len(data)}." + "".join(out[:(len(data) * 8 + 5) // 6])


def unwrap(state):
    """What the plugin itself saved, out of the host's wrapper."""
    found = re.search(rb"<IComponent>([^<]*)</IComponent>", state)
    if len(state) < 8 or struct.unpack("<I", state[:4])[0] != MAGIC or not found: raise UnknownState("the audio host saved the plugin in an unknown form")
    return _decode(found[1].decode())


def wrap(state, inner):
    xml = re.sub(rb"<IComponent>[^<]*</IComponent>", lambda _: b"<IComponent>" + _encode(inner).encode() + b"</IComponent>", state[8:].rstrip(b"\0"))
    return struct.pack("<II", MAGIC, len(xml)) + xml + b"\0"


def _open(inner):
    """(the object around the project, the project, where the object ends)"""
    try:
        text = inner.decode("utf-8", "surrogateescape")
        outer, end = json.JSONDecoder().raw_decode(text)
        project = json.loads(outer["projectContent"])
        if "tracks" in project and "time" in project: return outer, project, len(text[:end].encode("utf-8", "surrogateescape"))
    except (ValueError, KeyError, TypeError): pass
    raise UnknownState("this version of the plugin saves songs in a form that the app does not know")


def read(state): return _open(unwrap(state))[1]


def replace(state, project):
    """The same state with another project in it."""
    inner = unwrap(state)
    outer, _, end = _open(inner)
    outer.update(projectPath="", projectContent=json.dumps(project, ensure_ascii=False))
    return wrap(state, json.dumps(outer, ensure_ascii=False).encode("utf-8", "surrogateescape") + inner[end:])
