"""Rebuilds viewer/assets: the label font and the sampled sounds. The results are committed, so this rarely has to run.
Needs ffmpeg and fonttools. Usage: python make_assets.py"""
import base64, json, pathlib, re, subprocess, tempfile, urllib.request
from fontTools import subset
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ASSETS = pathlib.Path(__file__).parent.parent / "assets"
FONT = "https://raw.githubusercontent.com/google/fonts/main/ofl/{}"
SOUND = "https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/FluidR3_GM/{}-mp3.js"
NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
get = lambda url: urllib.request.urlopen(url).read()

with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    (tmp / "sans.ttf").write_bytes(get(FONT.format("sourcesans3/SourceSans3%5Bwght%5D.ttf")))
    for weight, amount in (("Regular", 400), ("Bold", 700)):
        font = instantiateVariableFont(TTFont(tmp / "sans.ttf"), {"wght": amount})
        sub = subset.Subsetter(subset.Options(layout_features=["kern", "mark", "liga", "tnum"], name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14]))
        sub.populate(unicodes=[*range(0x20, 0x180), *range(0x2010, 0x2027), 0x2032, 0x20AC, 0x2122, 0x2212])
        sub.subset(font)
        # Source Sans has no flat and no sharp. They come from Andika, made to fit the height of the capitals.
        (tmp / "signs.ttf").write_bytes(get(FONT.format(f"andika/Andika-{weight}.ttf")))
        signs = TTFont(tmp / "signs.ttf")
        size, outlines = font["OS/2"].sCapHeight / signs["OS/2"].sCapHeight, signs.getGlyphSet()
        for code, name in ((0x266D, "flat"), (0x266F, "sharp")):
            pen, old = TTGlyphPen(None), signs.getBestCmap()[code]
            outlines[old].draw(TransformPen(pen, (size, 0, 0, size, 0, 0)))
            glyph = pen.glyph()
            font.setGlyphOrder([*font.getGlyphOrder(), name])
            font["glyf"][name] = glyph
            glyph.recalcBounds(font["glyf"])
            font["hmtx"][name] = (round(outlines[old].width * size), glyph.xMin)
            for table in font["cmap"].tables:
                if table.isUnicode(): table.cmap[code] = name
        # Capitals and numbers as tall as in the font before this one, so that chord names stay as easy to read.
        font["head"].unitsPerEm = 920
        del font["STAT"]
        # The licenses reserve the original names for unchanged copies.
        for record in font["name"].names:
            text = {1: "Barbershop Sans", 2: weight, 3: f"BarbershopSans-{weight}", 4: f"Barbershop Sans {weight}", 6: f"BarbershopSans-{weight}"}.get(record.nameID)
            if text: record.string = text
            elif record.nameID == 0: record.string = f"{record.toUnicode()} Flat and sharp signs: {signs['name'].getDebugName(0)}"
        font.save(ASSETS / f"BarbershopSans-{weight}.ttf")
    own, other = (get(FONT.format(f"{name}/OFL.txt")).decode() for name in ("sourcesans3", "andika"))
    (ASSETS / "BarbershopSans-OFL.txt").write_text(f"The letters:\n{own.split('This Font Software')[0].strip()}\n\nThe flat and sharp signs:\n{other}")

    trims = {}
    for name, general in (("voices", "choir_aahs"), ("piano", "acoustic_grand_piano"), ("organ", "church_organ")):
        source = get(SOUND.format(general)).decode()
        (ASSETS / "sounds" / name).mkdir(parents=True, exist_ok=True)
        trims[name] = {}
        for midi in range(36, 85, 3):  # C2 to C6; the player shifts each sample by at most a half step
            note = f"{NAMES[midi % 12]}{midi // 12 - 1}"
            (tmp / "in.mp3").write_bytes(base64.b64decode(re.search(f'"{note}": "data:audio/mp3;base64,([^"]+)"', source).group(1)))
            level = subprocess.run(["ffmpeg", "-i", tmp / "in.mp3", "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True).stderr
            gain = -20 - float(re.search(r"mean_volume: (\S+)", level).group(1))
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp / "in.mp3", "-af", f"volume={gain}dB,alimiter=limit=0.9", "-ac", "1", "-b:a", "48k", "-map_metadata", "-1",
                            ASSETS / "sounds" / name / f"{midi}.mp3"], check=True)
            # What the player adds, in decibels, so that every note sounds equally loud. Held sounds are measured after their start.
            heard = subprocess.run(["ffmpeg", "-hide_banner", "-ss", "0" if name == "piano" else "0.9", "-i", ASSETS / "sounds" / name / f"{midi}.mp3", "-af", "ebur128", "-f", "null", "-"],
                                   capture_output=True, text=True).stderr
            trims[name][midi] = round(-18 - float(re.findall(r"I:\s+(\S+) LUFS", heard)[-1]), 1)
    (ASSETS / "sounds" / "trim.json").write_text(json.dumps(trims) + "\n")
