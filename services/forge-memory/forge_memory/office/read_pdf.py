"""PDF pages from their own text layer, fast and with their page numbers. A page without one is marked as a picture that waits to be read."""

from __future__ import annotations

import ctypes
import warnings
from itertools import islice

import pypdfium2 as pdfium
import pypdfium2.raw as raw
from forge_ingest import convert, pdf

from .readers import Budget, Page, Read, Unreadable, finish
from .words import has_no_converter, is_old_font, is_rubbish, looks_old, tidy

warnings.filterwarnings("ignore", module=r"pypdfium2")
PASSWORD = 4  # the library's number for "this file has a password"
SAMPLES = 24  # letters looked at for their font; every one of them would be slow
FEW, SOME = 20, 200  # letters: fewer than FEW is no text; fewer than SOME beside a large picture is only a stamp or a heading
LARGE = 0.5  # share of the page
OBJECTS = 1500  # a drawing may hold a million lines; the first ones tell enough


def read_pdf(data: bytes, budget: Budget) -> Read:
    try:
        doc = pdfium.PdfDocument(data)
    except pdfium.PdfiumError:
        locked = raw.FPDF_GetLastError() == PASSWORD
        raise Unreadable("locked" if locked else "damaged", "the file has a password" if locked else "the file is broken") from None
    try:
        pages: list[Page] = []
        for n in range(1, len(doc) + 1):
            if n > budget.limits.pages:
                budget.note("only the first pages of a very long file were read")
            over = n > budget.limits.pages or budget.spent()
            pages.append(Page(n, "skipped") if over else _page(doc, n, budget))
    finally:
        doc.close()
    if not pages:
        raise Unreadable("damaged", "the file has no pages")
    return finish(pages, [], budget)


def _page(doc: pdfium.PdfDocument, n: int, budget: Budget) -> Page:
    """One broken page does not cost the others."""
    try:
        page = doc[n - 1]
    except pdfium.PdfiumError:
        budget.note("some pages are broken")
        return Page(n, "skipped")
    try:
        layer = page.get_textpage()
        try:
            text, fonts = layer.get_text_range(), _fonts(layer)
        finally:
            layer.close()
        kind = "typed"
        if any(is_old_font(font) for font in fonts) or looks_old(text):
            text, kind = _from_old_font(doc, n, fonts), "fixed"
        elif _rubbish(text, fonts):
            text = ""
        text = "" if is_rubbish(text) else tidy(text)
        letters = sum(c.isalnum() for c in text)
        if letters < SOME:
            share, drawn = _picture(page)
            if letters < FEW:
                seen = share > 0.05 or drawn or fonts or (not text and pdf.has_ink(doc, n - 1))  # letters drawn as a few large shapes
                return Page(n, "picture" if seen else ("typed" if text else "empty"), budget.take(text))
            if share >= LARGE:
                kind = "picture"
        if kind == "typed" and _laid_over(page):
            kind = "layer"
        return Page(n, kind, budget.take(text))
    finally:
        page.close()


def _rubbish(text: str, fonts: set[str]) -> bool:
    return bool(fonts) and all(has_no_converter(font) for font in fonts)


def _fonts(layer: pdfium.PdfTextPage) -> set[str]:
    """Fonts of some letters spread over the page."""
    count, found = raw.FPDFText_CountChars(layer.raw), set()
    name, flags = ctypes.create_string_buffer(256), ctypes.c_int()
    for at in range(0, max(count, 0), max(1, count // SAMPLES)):
        size = raw.FPDFText_GetFontInfo(layer.raw, at, name, 256, ctypes.byref(flags))
        if size > 1:
            found.add(name.raw[: min(size, 256) - 1].decode("utf8", "replace").split("+", 1)[-1])
    return found


def _from_old_font(doc: pdfium.PdfDocument, n: int, seen: set[str]) -> str:
    """Only what stands in the old font is turned; English beside it stays. Nothing when we can not tell which part that is."""
    data = pdf.read_page(doc, n - 1)
    named = {span.font for span in data.spans if is_old_font(span.font)}
    fonts = named | convert.kruti_fonts([data])
    if not fonts and seen and all(is_old_font(font) for font in seen):  # older versions of the library do not name the font of a span
        fonts = {span.font for span in data.spans}
    return convert.page_text(data, fonts) if fonts else ""


def _picture(page: pdfium.PdfPage) -> tuple[float, bool]:
    """(share of the page that pictures cover, is much drawn on it?). Text drawn as lines is a picture for us too."""
    width, height = page.get_size()
    covered, lines = 0.0, 0
    for thing in islice(page.get_objects(max_depth=2), OBJECTS):
        if thing.type == raw.FPDF_PAGEOBJ_IMAGE:
            left, low, right, high = pdf._bounds(thing)
            covered += max(0.0, min(width, right) - max(0.0, left)) * max(0.0, min(height, high) - max(0.0, low))
        elif thing.type == raw.FPDF_PAGEOBJ_PATH:
            lines += 1
    return min(1.0, covered / max(1.0, width * height)), lines >= 50


def _laid_over(page: pdfium.PdfPage) -> bool:
    """Unseen words over a scan: another program has read the picture. Good for finding, but not typed text."""
    seen = unseen = 0
    for thing in islice(page.get_objects(filter=(raw.FPDF_PAGEOBJ_TEXT,), max_depth=2), 10):
        hidden = raw.FPDFTextObj_GetTextRenderMode(thing.raw) == raw.FPDF_TEXTRENDERMODE_INVISIBLE
        unseen, seen = unseen + hidden, seen + (not hidden)
    return unseen > seen
