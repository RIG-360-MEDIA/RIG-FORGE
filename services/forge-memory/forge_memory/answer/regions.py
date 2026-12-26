"""Land measures that are not the same size everywhere. Turned into square metres only where the state has one fixed size for them; elsewhere the person is asked.

Sizes: Punjab, Haryana, Himachal, Jammu and Kashmir, Ladakh and Chandigarh: 1 kanal = 20 marla = 1/8 acre. Assam: 1 bigha = 5 katha = 14,400 sq ft.
West Bengal: 1 bigha = 20 cottah = 14,400 sq ft. A cent or decimal is 1/100 acre and a guntha 1/40 acre everywhere; a ground (Tamil Nadu) is 2,400 sq ft."""

from __future__ import annotations

import re
from dataclasses import dataclass
from fractions import Fraction

from .digits import in_digits
from .measures import PLAIN, facts_of
from .place import Place

ACRE, SQ_FT = Fraction("4046.8564224"), Fraction("0.09290304")
KANAL_STATES = ("punjab", "haryana", "himachal pradesh", "jammu and kashmir", "jammu & kashmir", "ladakh", "chandigarh")
NAMES = {
    "kanal": r"kanals?|कनाल", "marla": r"marlas?|मरला|मरले", "bigha": r"bighas?|beegha|बीघा|बीघे", "katha": r"kath?t?has?|cott?ahs?|कट्ठा|कट्ठे|कठ्ठा",
    "biswa": r"biswas?|बिस्वा|बिस्वे", "cent": r"cents?|सेंट", "decimal": r"decimals?|dismils?|डिसमिल|डेसिमल", "guntha": r"gunt?h?as?|guntas?|गुंठा|गुंठे", "ground": r"grounds?",
}
WORDS = {"ek": "1", "one": "1", "a": "1", "do": "2", "two": "2", "teen": "3", "three": "3", "char": "4", "chaar": "4", "four": "4", "paanch": "5", "panch": "5", "five": "5", "chhe": "6", "six": "6",
         "saat": "7", "seven": "7", "aath": "8", "eight": "8", "nau": "9", "nine": "9", "das": "10", "ten": "10", "aadha": "0.5", "half": "0.5", "dedh": "1.5", "dhai": "2.5",
         "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पाँच": "5", "पांच": "5", "छह": "6", "सात": "7", "आठ": "8", "नौ": "9", "दस": "10", "आधा": "0.5", "डेढ़": "1.5", "ढाई": "2.5"}
LAND = re.compile(rf"(?<![\w.])(\d[\d,]*(?:\.\d+)?|{'|'.join(sorted(WORDS, key=len, reverse=True))})[\s-]*({'|'.join(NAMES.values())})(?![^\W\d_])(?!\s*(?:floor|storey|coverage|cover|level|\+))", re.I)
SMALLER = {"kanal": "marla", "bigha": "katha"}  # "1 kanal 5 marla" is one plot


@dataclass(frozen=True)
class Land:
    """said: the measure in the person's words. square_metres: None where its size is not fixed."""

    said: str
    square_metres: float | None


def size_of(unit: str, state: str) -> Fraction | None:
    """One of this unit in square metres in this state."""
    state = state.strip().lower()
    if unit in ("cent", "decimal"):
        return ACRE / 100
    if unit == "guntha":
        return ACRE / 40
    if unit in ("kanal", "marla") and state in KANAL_STATES:
        return ACRE / 8 / (1 if unit == "kanal" else 20)
    if unit in ("bigha", "katha") and state in ("assam", "west bengal"):
        return 14400 * SQ_FT / (1 if unit == "bigha" else 5 if state == "assam" else 20)
    return 2400 * SQ_FT if unit == "ground" and state == "tamil nadu" else None


def land_said(said: str, place: Place | None) -> Land | None:
    """The one plot that the person named in such a measure. None when there is none, several, or when the size in square metres was said as well."""
    if "plot" in facts_of(said):
        return None
    text = in_digits(said).translate(PLAIN)
    found = [(m, next(unit for unit, names in NAMES.items() if re.fullmatch(names, m[2], re.I))) for m in LAND.finditer(text)]
    if not found:
        return None
    first, unit = found[0]
    pair = len(found) > 1 and SMALLER.get(unit) == found[1][1] and re.fullmatch(r"[\s,&+]*(?:and|aur|और)?\s*", text[first.end():found[1][0].start()]) is not None
    if len({(m[1], name) for m, name in found}) > (2 if pair else 1):
        return None
    if unit in ("cent", "ground") and (place is None or size_of(unit, place.state or place.name) is None):
        return None  # "5 cents", "2 grounds for refusal": too common as plain words
    state = (place.state or place.name) if place else ""
    total: Fraction | None = Fraction(0)
    for m, name in found[:2 if pair else 1]:
        one = size_of(name, state)
        total = None if one is None or total is None else total + Fraction(WORDS.get(m[1].lower(), m[1]).replace(",", "")) * one
    return Land(text[first.start():(found[1][0] if pair else first).end()], None if total is None else round(float(total), 2))
