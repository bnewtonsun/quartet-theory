"""Turns the folder from build.py into a Store package. Works on any computer; makeappx, Microsoft's own tool, needs Windows.

Usage: python desktop/store/pack.py <folder> <new .msix file>
The package is a ZIP file with two lists: the kind of each file, and a checksum of every 64 KB. It is not signed; the Store does that.
"""
import base64, hashlib, pathlib, sys, urllib.parse, zipfile
from xml.sax.saxutils import quoteattr

BLOCK = 65536
KINDS = {".xml": "application/vnd.ms-appx.manifest+xml", ".png": "image/png", ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
         ".json": "application/json", ".txt": "text/plain", ".exe": "application/x-msdownload", ".dll": "application/x-msdownload"}
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'


def pack(folder, target):
    folder, target = pathlib.Path(folder), pathlib.Path(target)
    if target.exists(): raise SystemExit(f"{target} exists already.")
    names = sorted(f.relative_to(folder).as_posix() for f in folder.rglob("*") if f.is_file())
    names.sort(key=lambda name: name == "AppxManifest.xml")  # last, as makeappx does it
    if names[-1:] != ["AppxManifest.xml"]: raise SystemExit(f"{folder} has no AppxManifest.xml.")
    if others := [n for n in names if n.endswith(".xml") and n != "AppxManifest.xml"]: raise SystemExit(f"Give these XML files a kind of their own: {others}")
    blocks, kinds, single = [], {}, []
    with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as package:
        def add(name, data):
            entry = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            package.writestr(entry, data)
            return len(entry.FileHeader())
        for name in names:
            data = (folder / name).read_bytes()
            inside = urllib.parse.quote(name, safe="/!$&'(),;=@-._~")  # with + as %2B, or makeappx rejects the package
            header = add(inside, data)
            sums = "".join(f'<Block Hash="{base64.b64encode(hashlib.sha256(data[i:i + BLOCK]).digest()).decode()}"/>' for i in range(0, len(data), BLOCK))
            blocks.append(f'<File Name={quoteattr(name.replace("/", chr(92)))} Size="{len(data)}" LfhSize="{header}">{sums}</File>')
            ending = pathlib.PurePosixPath(name).suffix.lower()
            if ending: kinds[ending] = KINDS.get(ending, "application/octet-stream")
            else: single.append(f'<Override PartName={quoteattr("/" + inside)} ContentType="application/octet-stream"/>')
        add("AppxBlockMap.xml", HEAD + '<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">' + "".join(blocks) + "</BlockMap>")
        single.append('<Override PartName="/AppxBlockMap.xml" ContentType="application/vnd.ms-appx.blockmap+xml"/>')
        add("[Content_Types].xml", HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            + "".join(f'<Default Extension="{e[1:]}" ContentType="{kind}"/>' for e, kind in sorted(kinds.items())) + "".join(single) + "</Types>")
    print(f"{target}: {len(names)} files, {target.stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__": pack(*sys.argv[1:3])
