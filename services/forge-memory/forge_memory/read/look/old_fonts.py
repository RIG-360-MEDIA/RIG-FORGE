"""Pages typed in an old Hindi font: the letters in the file are keystrokes. They become real letters here, word by word, each with its place."""

from __future__ import annotations

from typing import Any

from .words import Word, of_page

AROUND = 8  # pages before and after that help to tell which fonts are old ones


def words_of(file: str, page: int, sheet: Any) -> list[Word]:
    """page: counted from 1. Nothing when no old font is found: then the letters of the file can not be trusted."""
    from forge_ingest.convert import kruti_fonts, legacy_fonts_for
    from forge_ingest.pdf import open_pdf, read_page
    from forge_ingest.vendor.krutidev import to_unicode

    doc = open_pdf(file)
    try:
        near = [read_page(doc, n) for n in range(max(0, page - 1 - AROUND), min(len(doc), page + AROUND))]
    finally:
        doc.close()
    fonts = legacy_fonts_for(near, {span.font for one in near for span in one.spans}, kruti_fonts(near))
    if not fonts:
        return []
    own = next(one for one in near if one.index == page - 1)
    spans = [(span.x0 / own.width, 1 - span.y1 / own.height, span.x1 / own.width, 1 - span.y0 / own.height) for span in own.spans if span.font in fonts]

    def old(word: Word) -> bool:
        x, y = (word.box[0] + word.box[2]) / 2, (word.box[1] + word.box[3]) / 2
        return any(a - 0.002 <= x <= c + 0.002 and b - 0.002 <= y <= d + 0.002 for a, b, c, d in spans)

    return [Word(to_unicode(word.text), word.box) if old(word) else word for word in of_page(sheet)]
