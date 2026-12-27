"""Packs the plugin that a person adds in the Claude app."""
import io, json, os, pathlib, re, sys, zipfile

HERE = pathlib.Path(__file__).resolve().parent
BUILD, TOOLS = HERE.parent / "app/build.txt", HERE.parent / "contract/assistant-tools.json"
ALIAS = "quartet-theory-claude.exe"  # desktop/store/AppxManifest.xml
SOURCE = "https://github.com/bnewtonsun/quartet-theory"
ABOUT = """# Quartet Theory for Claude

Lets Claude work on the barbershop song that is open in Quartet Theory on this PC: explain its chords, correct notes and words, make a
rewritten version, or go through a folder of sheet music. Quartet Theory has to be open. Every small change can be undone there.

## Data

When you ask, Claude gets the notes, words and chords it needs, and pictures of the printed page. In a folder that you name, it also gets
the names of the music files. The plugin talks only to Quartet Theory on this PC and stores nothing.

## If you move Quartet Theory

The plugin starts a part of Quartet Theory by its place on this PC. On another PC, or after installing the app in another place, make the
plugin again with Connect Claude in the app's menu.
"""


def python(program=sys.executable, local=os.environ.get("LOCALAPPDATA", "")):
    """The Python that runs the app, so that nothing else has to be installed. The Store puts every version of the app into another
    folder, and Windows gives its Python a second name that stays."""
    if "WindowsApps" not in pathlib.PureWindowsPath(program).parts: return program
    return str(pathlib.PureWindowsPath(local) / "Microsoft/WindowsApps" / ALIAS)


def version():
    number = re.match(r"\d+(\.\d+)*", BUILD.read_text(encoding="utf-8")) if BUILD.is_file() else None
    return ".".join(((number[0] if number else "0").split(".") + ["0", "0"])[:3])


def pack(program=None):
    """The ZIP. Its form is described at https://claude.com/docs/plugins/build"""
    manifest = dict(name="quartet-theory", displayName="Quartet Theory", version=version(), license="AGPL-3.0-or-later", homepage=SOURCE, author=dict(name="Quartet Theory", url=SOURCE),
                    description="Lets Claude read, correct and rewrite the barbershop song that is open in Quartet Theory on this PC.")
    # -I: nothing from the folder in which Claude happens to start it gets loaded.
    server = dict(command=program or python(), args=["-I", "${CLAUDE_PLUGIN_ROOT}/server/server.py"])
    files = {".claude-plugin/plugin.json": json.dumps(manifest, indent=1), ".mcp.json": json.dumps(dict(mcpServers={"quartet-theory": server}), indent=1), "README.md": ABOUT,
             "server/server.py": (HERE / "server.py").read_text(encoding="utf-8"), "server/tools.json": TOOLS.read_text(encoding="utf-8"), "server/version.txt": version()}
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files.items(): z.writestr(name, text)
    return packed.getvalue()
