"""Rebuilds viewer/assets: the label font and the sampled sounds. The results are committed, so this rarely has to run.
Needs ffmpeg and fonttools. Usage: python make_assets.py"""
import base64, json, pathlib, re, subprocess, tempfile, urllib.request
from fontTools import subset
from fontTools.ttLib import TTFont

ASSETS = pathlib.Path(__file__).parent.parent / "assets"
FONT = "https://raw.githubusercontent.com/google/fonts/main/ofl/andika/{}"
SOUND = "https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/FluidR3_GM/{}-mp3.js"
NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
get = lambda url: urllib.request.urlopen(url).read()

with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    for weight in ("Regular", "Bold"):
        (tmp / "in.ttf").write_bytes(get(FONT.format(f"Andika-{weight}.ttf")))
        font = TTFont(tmp / "in.ttf")
        sub = subset.Subsetter(subset.Options(layout_features=["kern", "mark", "liga"], name_IDs=["*"]))
        sub.populate(unicodes=[*range(0x20, 0x180), *range(0x2010, 0x2027), 0x2032, 0x20AC, 0x2122, 0x266D, 0x266F])
        sub.subset(font)
        for record in font["name"].names:  # the license reserves the original name for unchanged copies
            if record.nameID in (1, 3, 4, 6, 16): record.string = record.toUnicode().replace("Andika", "BarbershopSans" if record.nameID == 6 else "Barbershop Sans")
        font.save(ASSETS / f"BarbershopSans-{weight}.ttf")
    (ASSETS / "BarbershopSans-OFL.txt").write_bytes(get(FONT.format("OFL.txt")))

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
