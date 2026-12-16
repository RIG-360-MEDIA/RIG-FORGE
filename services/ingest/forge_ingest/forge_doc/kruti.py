"""Kruti Dev / DevLys legacy-font conversion for the Forge Document builders.

Port of step0/kruti/kruti_convert.py (patched converter: 5 stray-glyph fixes on top of the repo's
vendored krutidev.py). Same behaviour; the page-text and dedup helpers live in pdfpage.py now.
KNOWN OPEN BUG: Word curly quotes inside Kruti runs (' -> sha, " -> ssha); counted per page in
quality.notes ("curly-quotes-in-legacy-runs=N"), not fixed.
"""
from __future__ import annotations

import re

from ..vendor import krutidev as K

NAMED = ("kruti", "devlys", "dev lys", "k010", "kundli")
_SPACE_BEFORE_SIGN = re.compile(r"[ \t]+(?=[\u0900-\u0903\u093a-\u094f\u0951-\u0957\u0962\u0963])")
CURLY = "\u201c\u201d\u2019\u2018"


def to_unicode(s: str) -> str:
    s = s.replace("\u00a8", "ks").replace("\u00a9", "kS")
    s = re.sub(r"(?<!b)\u00b1", "Za", s)
    s = re.sub("\u0178k?", "\u00d9k", s)
    return K.to_unicode(s).replace("\u00b5", "\u0970")


_BARE_VISARGA = re.compile(r"(?<![\u0900-\u0902\u0904-\u097f])\u0903")


def fix_signs(text: str) -> str:
    """Step-4 post-fix on top of the converter: drop spaces before vowel signs; a visarga with no letter
    before it is the Kruti ':' punctuation (e.g. ' :-'), not a sign."""
    return _SPACE_BEFORE_SIGN.sub("", _BARE_VISARGA.sub(":", text))


def text_dict(page) -> dict:
    """page.get_text('dict') WITHOUT decoding embedded images (0.9 s -> ~0.01 s per scanned page)."""
    import fitz
    return page.get_text("dict", flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)


class _P:
    def __init__(self, p):
        self.p = p

    def get_text(self, kind="text"):
        return text_dict(self.p) if kind == "dict" else self.p.get_text(kind)


class _Doc:
    def __init__(self, d):
        self.d, self.page_count = d, len(d)

    def pages(self, a, b):
        return (_P(self.d[i]) for i in range(a, b))


def detected_fonts(doc) -> set:
    """Opaque-named fonts whose words look like Kruti keystrokes (first 40 pages sampled)."""
    return set(K.kruti_fonts(_Doc(doc), 40))


def is_named(font: str) -> bool:
    return any(k in font.lower() for k in NAMED)


def page_legacy_fonts(td: dict, detected: set) -> set:
    """Legacy fonts used on one page (td = text_dict(page))."""
    on = {s["font"] for b in td["blocks"] for l in b.get("lines", []) for s in l["spans"]}
    return {f for f in on if f in detected or is_named(f)}


def looks_garbled(text: str) -> bool:
    """Unconverted legacy text layer (Kruti keystrokes or vowel signs before consonants)."""
    import unicodedata
    toks = re.findall(r"[A-Za-z]+", text)
    kw = sum(1 for w in toks if w in K._KRUTI_WORDS)
    en = sum(1 for w in toks if w.lower() in K._ENGLISH)
    if len(toks) >= 20 and kw / len(toks) >= 0.04 and kw > 2 * en:
        return True
    d = re.findall(r"[\u0900-\u097f]+", text)
    return len(d) >= 12 and sum(1 for w in d if unicodedata.category(w[0]).startswith("M") or w[0] == "\u094d") / len(d) > 0.05
