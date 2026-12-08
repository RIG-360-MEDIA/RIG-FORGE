"""Word-level script and language tags (gaps C2, C8; plan ST2.3.1).

Script comes from Unicode blocks and is exact. Language is harder:
- A non-Latin, non-Devanagari Indian script names its language (Gujarati
  script -> gu, Tamil -> ta, ...).
- Devanagari is Hindi unless Marathi marker words are present (आहे, काय, ...).
- Latin words are English or romanised Hindi. IndicLID gets about 80% on
  romanised text and is worst on short inputs (R01 2.2), so this uses a
  lexicon of common romanised Hindi words (function words, question words and
  bylaw vocabulary) plus spelling cues; the retrieval stage runs every variant
  anyway when unsure (R01 2.2 recommendation), so a wrong guess costs recall
  of one variant, not the search.

The learned word-level tagger (muril-hinglish-lid) is a later upgrade; this
is the rule layer it would sit behind.
"""
from __future__ import annotations

from .textnorm import normalize, split_tokens

# Unicode blocks -> script name
_BLOCKS = [
    (0x0900, 0x097F, "Deva"), (0x0980, 0x09FF, "Beng"), (0x0A00, 0x0A7F, "Guru"),
    (0x0A80, 0x0AFF, "Gujr"), (0x0B00, 0x0B7F, "Orya"), (0x0B80, 0x0BFF, "Taml"),
    (0x0C00, 0x0C7F, "Telu"), (0x0C80, 0x0CFF, "Knda"), (0x0D00, 0x0D7F, "Mlym"),
    (0x0600, 0x06FF, "Arab"), (0x0750, 0x077F, "Arab"), (0x1C50, 0x1C7F, "Olck"),
    (0xABC0, 0xABFF, "Mtei"),
]
_SCRIPT_LANG = {"Beng": "bn", "Guru": "pa", "Gujr": "gu", "Orya": "or", "Taml": "ta", "Telu": "te",
                "Knda": "kn", "Mlym": "ml", "Arab": "ur", "Olck": "sat", "Mtei": "mni"}

MARATHI_MARKERS = frozenset(normalize(w) for w in """
आहे आहेत नाही काय किती कोणते कोणती साठी मध्ये आणि होते करावे असावे असेल पाहिजे
""".split())

# Common romanised Hindi words: grammar, question words, and bylaw vocabulary.
ROMAN_HINDI = frozenset("""
hai hain ka ki ke ko se me mein mai par pe tak aur ya kya kitna kitni kitne kaun kaunsa kaise kahan
kyun kab chahiye hota hoti hote hoga hogi karna karne kare kar sakta sakti sakte liye lie wala wali
wale nahi nahin bhi sirf sabse jyada zyada kam adhik adhiktam nyuntam nyunatam bhumi bhukhand bhookhand
plot ka kshetra kshetrafal chhetrafal varg vargmeter meter mitar gaj bigha aawasiya awasiya avasiya
aavasiya vyavsayik vyavasayik vanijyik audyogik bhawan bhavan imarat makan sadak chaudai unchai unchaai
manzil manjil mazil setback chhod khula sthan anupat tal aachhadan bhu nirman niyam upniyam vikas
pradhikaran nagar nigam shahar mein ki liye mera meri hamara apna dehradun lucknow
""".split()) - {"plot", "setback", "meter", "dehradun", "lucknow"}  # also English or names: not evidence

_ROMAN_CUES = ("aa", "ee", "oo", "kh", "gh", "chh", "bh", "dh", "jh", "th", "sh")


def script_of(token: str) -> str:
    for ch in token:
        cp = ord(ch)
        if ch.isascii():
            if ch.isdigit():
                return "Zyyy"
            if ch.isalpha():
                return "Latn"
            continue
        for lo, hi, name in _BLOCKS:
            if lo <= cp <= hi:
                return name
        return "Zzzz"
    return "Zyyy"


def _latin_lang(tok: str) -> str:
    if tok in ROMAN_HINDI:
        return "hi-Latn"
    return "en"


def tag(text: str) -> dict:
    """Per-token {text, script, lang}, plus the query's overall picture."""
    tokens = split_tokens(normalize(text))
    deva_words = [t for t in tokens if script_of(t) == "Deva"]
    deva_lang = "mr" if any(t in MARATHI_MARKERS for t in deva_words) else "hi"
    tagged = []
    for t in tokens:
        s = script_of(t)
        if s == "Latn":
            lang = _latin_lang(t)
        elif s == "Deva":
            lang = deva_lang
        elif s == "Zyyy":
            lang = "num"
        else:
            lang = _SCRIPT_LANG.get(s, "und")
        tagged.append({"text": t, "script": s, "lang": lang})
    return {"tokens": tagged, **summarize(tagged)}


def summarize(tagged: list[dict]) -> dict:
    words = [t for t in tagged if t["lang"] != "num"]
    scripts: dict[str, int] = {}
    langs: dict[str, int] = {}
    for t in words:
        scripts[t["script"]] = scripts.get(t["script"], 0) + 1
        langs[t["lang"]] = langs.get(t["lang"], 0) + 1
    latin = [t for t in words if t["script"] == "Latn"]
    roman_hi = sum(1 for t in latin if t["lang"] == "hi-Latn")
    deva = scripts.get("Deva", 0)
    # A Latin-script question is romanised Hindi when at least two of its words
    # (or a quarter of them) are known Hindi words.
    romanised_hindi = bool(latin) and (roman_hi >= 2 or roman_hi / max(len(latin), 1) >= 0.25)
    if not words:
        query_lang = "und"
    elif deva and latin:
        query_lang = "hinglish"  # Devanagari and Latin words mixed
    elif deva:
        query_lang = "mr" if langs.get("mr") else "hi"
    elif latin and len(latin) == len(words):
        query_lang = "hi-Latn" if romanised_hindi else "en"
    else:
        main = max(scripts, key=scripts.get)
        query_lang = _SCRIPT_LANG.get(main, "und")
    return {"scripts": scripts, "languages": langs, "romanisedHindi": romanised_hindi, "queryLang": query_lang}
