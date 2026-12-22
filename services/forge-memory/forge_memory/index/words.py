"""Exact words for the search index, in English and Hindi, as a sparse vector. Only numbers leave this module."""

from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import Counter

DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
# Letters and marks of any script, or a number with its dots, commas and slashes (3.5, 10,000, 12/2020).
TOKEN = re.compile(r"\d+(?:[.,/]\d+)*|[^\W\d_](?:[^\W\d_]|[\u0900-\u097F\u200c\u200d])*")
ZERO_WIDTH = re.compile("[\u200b-\u200f\ufeff]")
NUKTA = "\u093c"

STOP_WORDS = frozenset(
    "a an and are as at be by for from has have in is it of on or shall such that the their this to was which will with "
    "का के की को से में पर और या है हैं यह वह तथा एवं हो ही भी ने तो इस उस जो कि था थे थी गया".split()
)

# Endings that change with grammar only. Short on purpose: a wrong cut hurts more than a missed one.
HINDI_ENDINGS = ("ियों", "ाओं", "ुओं", "ाएं", "ाएँ", "ियाँ", "ियां", "ों", "ें", "ीं")
ENGLISH_ENDINGS = (("ies", "y"), ("sses", "ss"), ("ings", ""), ("ing", ""), ("s", ""))


def tidy(text: str) -> str:
    text = unicodedata.normalize("NFC", text).translate(DIGITS)
    text = ZERO_WIDTH.sub("", text)
    # Printed papers mix ड़ and ड, ज़ and ज: search must not care.
    decomposed = unicodedata.normalize("NFD", text).replace(NUKTA, "")
    return unicodedata.normalize("NFC", decomposed).lower()


def stem(word: str) -> str:
    if word[0].isdigit():
        return word.replace(",", "").rstrip(".")
    if "\u0900" <= word[0] <= "\u097f":
        for ending in HINDI_ENDINGS:
            if word.endswith(ending) and len(word) - len(ending) >= 2:
                return word[: -len(ending)]
        return word
    if len(word) <= 4 or word.endswith("ss"):
        return word
    for ending, instead in ENGLISH_ENDINGS:
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            return word[: -len(ending)] + instead
    return word


def tokens(text: str) -> list[str]:
    return [stem(word) for word in TOKEN.findall(tidy(text)) if word not in STOP_WORDS]


def number_of(token: str) -> int:
    """A stable number for a word, the same on every computer."""
    return int.from_bytes(hashlib.blake2b(token.encode("utf8"), digest_size=4).digest(), "big")


def sparse_passage(text: str, *, usual_length: float = 120.0, k1: float = 1.2, b: float = 0.75) -> dict[int, float]:
    """BM25 weight of each word in a passage. Rarity is added by the search engine itself."""
    counts = Counter(number_of(token) for token in tokens(text))
    length = sum(counts.values()) or 1
    norm = k1 * (1 - b + b * length / usual_length)
    return {token: count * (k1 + 1) / (count + norm) for token, count in counts.items()}


def sparse_question(text: str) -> dict[int, float]:
    return {number_of(token): 1.0 for token in tokens(text)}
