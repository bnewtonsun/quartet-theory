"""Splits English words into the sounds of each syllable, in Synthesizer V's spelling.

singing.json comes first: words that a barbershop singer corrected by ear, in the format of a Synthesizer V dictionary.
Your own Barbershop/dictionary.json in the user folder wins over it. carols.json has the Latin words of carols and hymns, sung as churches do, and a few names. All other words come from the CMU Pronouncing Dictionary (cmudict.dict.gz, license in cmudict.LICENSE), changed by
rules taken from those corrections."""
import gzip
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

HUMS = {"ah+" + x: x for x in ("m", "n", "ng")}  # the end of "dm": a tiny "uh", and then the consonant is held
VOWELS = set("aa ae ah ao aw ax ay eh er ey ih iy ow oy uh uw ae+iy".split()) | HUMS.keys()  # ae+iy: the end of "Saturday"
# A diphthong is written as two vowels, so that the turn between them can be placed.
# "aa uh" sounded like "naw-ooh" for "now". Of four ways tried by ear, a bright "ae" that soon opens to "aa" was best.
TURNS = {"aw": ("ae", "aa", "uh"), "ay": ("aa", "iy"), "ey": ("eh", "iy"), "ow": ("ao", "uh"), "oy": ("ao", "iy"), "ae+iy": ("ae", "iy"), **{x: ("ah", held) for x, held in HUMS.items()}}
BEATS = {letter: [sound, "ah"] for letter, sound in zip("bdgjkptvz", "b d g jh k p t v z".split())}  # one letter as a word, as in "dm dm d dm": "duh", and not its name
FILLS = {start + end: [BEATS[start][0], "ah+" + end] for start in BEATS for end in ("m", "n", "ng")}  # "dm" is "duhmmm". Whoever wants "doom" writes that
FILLS.update({w: p.split() for w, p in dict(oo="uw", aah="aa", lah="l aa", dooh="d uw", doot="d uw t", dit="d ih t", buh="b ah", tuh="t ah", guh="g ah", zum="z ah m", vum="v ah m").items()})
BEATS.update({letter: [letter] for letter in "mnl"})  # hummed
SINGABLE = {"m", "n", "ng", "l", "ll"}  # consonants that carry a pitch well enough to be held
# Groups of consonants that can begin an English syllable. Any single one except ng can too.
STARTS = {tuple(x.split()) for x in ("p l,p r,p y,b l,b r,b y,t r,t w,d r,d w,k l,k r,k w,k y,g l,g r,g w,f l,f r,f y,v y,th r,th w,sh r,hh y,m y,"
                                     "s p,s t,s k,s m,s n,s l,s w,s f,s p l,s p r,s p y,s t r,s k r,s k w,s k y").split(",")}


@lru_cache
def dictionary():
    found = {}
    with gzip.open(Path(__file__).parent / "cmudict.dict.gz", "rt", encoding="utf-8") as f:
        for line in f:
            name, *sounds = line.split("#")[0].split()
            found.setdefault(name.split("(")[0], []).append(sounds)
    for name, ways in found.items():
        # Words like "and" are listed as they sound in fast speech. A sung one has its full vowel.
        if name not in ("a", "the") and not stressed(ways[0]): ways.sort(key=lambda sounds: not stressed(sounds))
        found[name] = [sung(name, sounds) for sounds in ways]
    for name, sounds in (BEATS | FILLS).items(): found.setdefault(name, []).insert(0, sounds)
    for path in (Path(__file__).parent / "carols.json", Path(__file__).parent / "singing.json", Path.home() / "Barbershop/dictionary.json"):
        for entry in json.loads(path.read_text(encoding="utf-8"))["data"] if path.exists() else []:
            found.setdefault(entry["w"].lower(), []).insert(0, re.sub(r"\bae iy\b", "ae+iy", re.sub(r"\baa iy\b", "ay", entry["p"])).split())
    return found


def stressed(sounds): return any(s[-1] in "12" for s in sounds)


def sung(word, sounds):
    """A dictionary entry as a barbershop singer would sing it. Each rule names the words in singing.json that show it."""
    out = []
    for i, s in enumerate(sounds):
        plain, before, after = s.rstrip("012").lower(), out[-1] if out else "", sounds[i + 1] if i + 1 < len(sounds) else ""
        vowel_next = after[-1:].isdigit()
        if plain == "ao" and after != "R": plain = "aa"  # all, strong, walk
        elif plain == "uw" and after == "R": plain = "uh"  # poor
        elif plain == "l" and not vowel_next and before in VOWELS: plain = "ll"  # all, silvery
        elif plain == "t" and after.endswith("0") and before in VOWELS: plain = "dx"  # Saturday
        elif plain == "t" and after.endswith("0") and before == "r": plain = "d"  # hearted
        elif s in ("AH0", "IH0") and word.endswith("ed") and sounds[i + 1:] == ["D"]: plain = "eh"  # hatred, hearted
        elif s == "AH0": plain = "ax"
        if word.endswith("day") and not after and plain in ("ey", "iy"): plain = "ae+iy"  # Saturday
        out.append(plain)
    return out


def clean(text):
    """The plain word: no accents, quotes, commas or verse numbers."""
    text = unicodedata.normalize("NFKD", text.replace("’", "'").replace("‘", "'"))
    return re.sub(r"[^A-Za-z']", "", text).strip()


SHORT = {"o'er": "ao r", "e'er": "eh r", "ne'er": "n eh r", "o'": "ax", "th'": "dh ax", "i'": "ih"}  # not said as their letters suggest


def shortened(word):
    """The ways to say a word in which an apostrophe stands for something left out, such as "heav'n", "whene'er" or "'neath"."""
    known = dictionary()
    if word in SHORT: return [SHORT[word].split()]
    if word.startswith("o'er"): return [["ao", "r"] + s for s in known.get(word[4:], [])]
    if word.endswith("soe'er"): return [s + ["s", "ow", "eh", "r"] for s in known.get(word[:-6], [])]
    if word.endswith("e'er"):  # where'er, whene'er, whate'er
        return [s + ["eh", "r"] for stem in (word[:-4], word[:-3]) for s in known.get(stem, [])]
    if word.startswith("'tw"): return [["t"] + s for s in known.get(word[2:], [])]  # 'twill, 'twere
    if word.startswith("'"):  # 'neath, 'mid, 'gainst, 'pon, 'tween: the first syllable is gone
        return [sum(divide(s)[1:], []) for start in ("be", "a", "u", "un", "re", "i") for s in known.get(start + word[1:], []) if len(divide(s)) > 1]
    if word.count("'") != 1 or word.endswith("'"): return []
    ways, place = [], word.index("'") / (len(word) - 1)
    for letter in "eoiau":
        for sounds in known.get(word.replace("'", letter), []):
            weak = [i for i, s in enumerate(sounds) if i and s in ("ax", "er", "ih", "iy" if letter == "i" else "ih")]
            if not weak or sum(s in VOWELS for s in sounds) < 2: continue
            i = min(weak, key=lambda i: abs(i / (len(sounds) - 1) - place))
            ways.append(sounds[:i] + (["r"] if sounds[i] == "er" and sounds[i + 1:i + 2] != ["r"] else []) + sounds[i + 1:])
    return ways + [s for letter in "eoiau" for s in known.get(word.replace("'", letter), [])]  # some are short already, such as "evening"


def look_up(word):
    """Every known way to say the word, as lists of sounds."""
    word, known = word.lower(), dictionary()
    if word in SHORT: return shortened(word)
    for form in (word, word.strip("'"), "'" + word.strip("'"), word.replace("'", "")):
        if form in known: return known[form]
    if held := re.fullmatch(r"([^aeiouy']*?)([mnl])\2+|(.+?)([a-z])\4\4+", word):  # "dmm" is a longer "dm", and "doooo" a longer "doo"
        start, letter = held[1] or held[3] or "", held[2] or held[4]
        for form in (start + letter * 2, start + letter):
            if form in known: return known[form]
    if word.endswith("in'") and word[:-1] + "g" in known: return [s[:-1] + ["n"] for s in known[word[:-1] + "g"]]
    if word.endswith("'s") and look_up(word[:-2]):
        return [s + (["ax", "z"] if s[-1] in ("s", "z", "sh", "zh", "ch", "jh") else ["s"] if s[-1] in ("p", "t", "k", "f", "th") else ["z"]) for s in look_up(word[:-2])]
    return shortened(word)


def divide(sounds):
    """Cut a list of sounds into syllables. A consonant goes to the later syllable when English allows it."""
    at = [i for i, s in enumerate(sounds) if s in VOWELS]
    cuts = [0]
    for a, b in zip(at, at[1:]):
        cut = b
        while cut - 1 > a and (tuple(sounds[cut - 1:b]) in STARTS or cut == b and sounds[b - 1] != "ng"): cut -= 1
        cuts.append(cut)
    return [sounds[a:b] for a, b in zip(cuts, cuts[1:] + [len(sounds)])]


def syllables(word, count):
    """The sounds of each syllable of a word that is printed on `count` syllables. None when that is not known."""
    ways = look_up(word)
    if count == 1 and ways and not set(ways[0]) & VOWELS: return [ways[0]]  # hummed
    for sounds in ways:
        parts = divide(sounds)
        if len(parts) == count and all(set(p) & VOWELS for p in parts): return parts
    return [ways[0]] if ways and count == 1 else None


def spelled(words):
    """Which of these words, in the order they are sung, are letters that spell something, as in "L O V E" or "T is for"."""
    out, letters, i = [False] * len(words), [w.strip("'").lower() for w in words], 0
    while i < len(letters):
        end = i
        while end < len(letters) and len(letters[end]) == 1: end += 1
        for k in range(i, end): out[k] = len(set(letters[i:end])) > 2 or letters[k + 1:k + 2] in (["is"], ["stands"])
        i = end + 1
    return out


def begins_with_vowel(word, sounds):
    """Whether a word begins with a vowel sound: "hour" does and "union" doesn't. The spelling decides for an unknown word."""
    return sounds[0] in VOWELS if sounds else word.strip("'")[:1].lower() in tuple("aeiou")


def shape(sounds):
    """(sounds before the vowel, the vowel, what follows it) with a diphthong opened up into its two vowels. In "hm" and "sh", a consonant is held like a vowel."""
    i = next((i for kind in (VOWELS, SINGABLE, sounds[-1:]) for i, s in enumerate(sounds) if s in kind))
    vowel, *turn = TURNS.get(sounds[i], (sounds[i],))
    after = [x for s in sounds[i + 1:] for x in TURNS.get(s, (s,))]
    return sounds[:i], vowel, turn + after
