"""Whole words of a text, in English and Hindi. In Python "\\w" does not know the vowel signs of Hindi: it breaks "सात" into "स" and "त",
so that a Hindi sentence did not even look like itself. Every step that compares words takes them from here."""

from __future__ import annotations

import re
from unicodedata import normalize

_WORD = re.compile(r"[^\W\d_](?:[^\W\d_]|[\u0900-\u0963\u0970-\u097f\u200c\u200d])*")
_HINDI = re.compile(r"[\u0900-\u097f]")
SMALL = frozenset("का के की को से में पर और या है हैं यह वह तथा एवं हो ही भी ने तो इस उस जो कि था थे थी गया अथवा जाये जाएगा जायेगा होगी होगा होगे".split())


def whole_words(text: str, least: int = 1) -> list[str]:
    """The words in small letters. least: letters an English word must have; a Hindi word says as much with one letter less, the small ones are left out."""
    found = _WORD.findall(normalize("NFC", text).lower())
    return [word for word in found if (len(word) >= least if not _HINDI.match(word) else least < 2 or len(word) >= least - 1 and word not in SMALL)]
