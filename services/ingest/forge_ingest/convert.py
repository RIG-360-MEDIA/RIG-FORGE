"""Legacy-font conversion (route CONVERT) with the connector's Kruti Dev
converter (vendor/krutidev.py, unchanged), fed pdfium spans through a shim.

Only spans in a Kruti Dev font are converted, so English typed in another
font is untouched. Docling's item and table-cell text on a CONVERT page is
rebuilt from the spans inside the item's box, converted the same way.
"""
from __future__ import annotations

import re

from .pdf import ShimDoc, ShimPage
from .vendor import krutidev


def kruti_fonts(pages: list, sample_pages: int = 40) -> set:
    """Fonts that hold Kruti Dev text in this document (vendored detector:
    common Hindi words as typed in Kruti Dev, rarely English ones)."""
    return krutidev.kruti_fonts(ShimDoc(pages), sample_pages)


def legacy_fonts_for(pages: list, triage_fonts: set, detected: set) -> set:
    """Fonts to convert: detected by words, or named like Kruti Dev / DevLys
    (the same keyboard map). Chanakya, Walkman and Shree have other maps: they
    are not converted here, those pages fail the re-check and go to OCR."""
    named = {f for f in triage_fonts if any(k in f.lower() for k in ("kruti", "devlys", "dev lys", "dev-lys", "k010"))}
    return set(detected) | named


# A Hindi word never starts with a vowel sign, anusvara, visarga, nukta or
# virama: a space before one is a PDF artefact (Kruti/DevLys text often has
# pdfium-made spaces before the "q" and "a" keys: "हेत \u0941", "अपेक्षाए \u0902").
_SPACE_BEFORE_SIGN = re.compile(r"[ \t]+(?=[\u0900-\u0903\u093a-\u094f\u0951-\u0957\u0962\u0963])")


def _tidy(text: str) -> str:
    return _SPACE_BEFORE_SIGN.sub("", text)


def page_text(page, fonts: set) -> str:
    """The page's text with Kruti Dev runs converted to Unicode."""
    return _tidy(krutidev.page_text(ShimPage(page.spans), fonts))


def text_in_box(page, fonts: set, box: tuple) -> str:
    """Text of the spans whose centre lies in box = (x0, y0, x1, y1), PDF
    coordinates with a bottom-left origin, Kruti runs converted."""
    x0, y0, x1, y1 = box
    inside = [s for s in page.spans if x0 - 1 <= (s.x0 + s.x1) / 2 <= x1 + 1 and y0 - 1 <= (s.y0 + s.y1) / 2 <= y1 + 1]
    if not inside:
        return ""
    return _tidy(krutidev.page_text(ShimPage(inside), fonts)).strip()
