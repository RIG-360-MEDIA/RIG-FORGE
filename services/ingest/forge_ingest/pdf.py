"""The one PDF reader and renderer: pdfium (pypdfium2, Apache/BSD), gap E1.

Docling runs on the same engine (PyPdfiumDocumentBackend), so triage, Kruti
conversion, OCR renders and layout all read one text layer, and no AGPL
library (PyMuPDF) is in the path.

Spans: pdfium text objects carry their font, position and render mode, which
is what triage (legacy font names, invisible OCR layers) and the Kruti Dev
converter need. `ShimPage` presents them in the PyMuPDF get_text("dict") shape
so the vendored krutidev.kruti_fonts / page_text run unchanged.
"""
from __future__ import annotations

import ctypes
from dataclasses import dataclass, field

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

_BUF = 512


@dataclass(frozen=True)
class Span:
    text: str
    font: str
    x0: float
    y0: float  # bottom (PDF coordinates, origin bottom-left)
    x1: float
    y1: float  # top
    invisible: bool  # render mode 3: an OCR layer someone put over a scan

    @property
    def height(self) -> float:
        return max(0.1, self.y1 - self.y0)


@dataclass
class PageData:
    index: int  # 0-based
    width: float
    height: float
    text: str  # pdfium's own reading-order text
    spans: list = field(default_factory=list)
    image_coverage: float = 0.0


def _bounds(obj) -> tuple:
    """(left, bottom, right, top); pypdfium2 5 renamed get_pos to get_bounds."""
    f = getattr(obj, "get_bounds", None) or getattr(obj, "get_pos")
    return tuple(float(v) for v in f())


def _font_name(obj_raw) -> str:
    font = pdfium_c.FPDFTextObj_GetFont(obj_raw)
    if not font:
        return ""
    buf = ctypes.create_string_buffer(_BUF)
    for fn in ("FPDFFont_GetBaseFontName", "FPDFFont_GetFamilyName", "FPDFFont_GetFontName"):
        f = getattr(pdfium_c, fn, None)
        if f is None:
            continue
        try:
            n = f(font, buf, _BUF)
        except Exception:
            continue
        if n:
            name = buf.raw[: max(0, min(n, _BUF) - 1)].decode("utf-8", "replace")
            # Subset fonts are named "ABCDEF+KrutiDev010": keep the real name.
            return name.split("+", 1)[-1]
    return ""


def _obj_text(obj_raw, textpage_raw) -> str:
    n = pdfium_c.FPDFTextObj_GetText(obj_raw, textpage_raw, None, 0)
    if n <= 2:
        return ""
    buf = ctypes.create_string_buffer(n)
    pdfium_c.FPDFTextObj_GetText(obj_raw, textpage_raw, ctypes.cast(buf, ctypes.POINTER(ctypes.c_ushort)), n)
    return buf.raw[: n - 2].decode("utf-16-le", "replace")


def _spans(page, textpage) -> list:
    out = []
    for obj in page.get_objects(filter=(pdfium_c.FPDF_PAGEOBJ_TEXT,), max_depth=3):
        # No try/except: a reader error must fail the file, not empty its spans
        # silently (that hid a pypdfium2 API change in the first pilot).
        text = _obj_text(obj.raw, textpage.raw)
        if not text.strip():
            continue
        x0, y0, x1, y1 = _bounds(obj)
        mode = pdfium_c.FPDFTextObj_GetTextRenderMode(obj.raw)
        out.append(Span(text, _font_name(obj.raw), x0, y0, x1, y1, mode == pdfium_c.FPDF_TEXTRENDERMODE_INVISIBLE))
    return out


def _image_coverage(page, width: float, height: float) -> float:
    area = width * height
    if area <= 0:
        return 0.0
    boxes = []
    for obj in page.get_objects(filter=(pdfium_c.FPDF_PAGEOBJ_IMAGE,), max_depth=3):
        x0, y0, x1, y1 = _bounds(obj)
        x0, y0, x1, y1 = max(0.0, x0), max(0.0, y0), min(width, x1), min(height, y1)
        if x1 > x0 and y1 > y0:
            boxes.append((x0, y0, x1, y1))
    return min(1.0, _union_area(boxes) / area)


def _union_area(boxes: list) -> float:
    """Area covered by axis-aligned boxes (sweep over x; overlap counted once)."""
    if not boxes:
        return 0.0
    xs = sorted({b[0] for b in boxes} | {b[2] for b in boxes})
    total = 0.0
    for a, b in zip(xs, xs[1:]):
        ys = sorted((bx[1], bx[3]) for bx in boxes if bx[0] <= a and bx[2] >= b)
        covered, cur_lo, cur_hi = 0.0, None, None
        for lo, hi in ys:
            if cur_hi is None or lo > cur_hi:
                if cur_hi is not None:
                    covered += cur_hi - cur_lo
                cur_lo, cur_hi = lo, hi
            else:
                cur_hi = max(cur_hi, hi)
        if cur_hi is not None:
            covered += cur_hi - cur_lo
        total += covered * (b - a)
    return total


def open_pdf(path: str):
    return pdfium.PdfDocument(path)


def read_page(pdf, index: int) -> PageData:
    page = pdf[index]
    try:
        width, height = page.get_size()
        textpage = page.get_textpage()
        try:
            text = textpage.get_text_range()
            spans = _spans(page, textpage)
        finally:
            textpage.close()
        cov = _image_coverage(page, width, height)
        return PageData(index, width, height, text.replace("\r\n", "\n"), spans, cov)
    finally:
        page.close()


def render_gray(pdf, index: int, dpi: int, max_pixels: int = 16_000_000):
    """The page as a grayscale PIL image, capped near 16 MP (large drawing
    sheets crashed other systems with a decompression-bomb error)."""
    page = pdf[index]
    try:
        w, h = page.get_size()
        scale = dpi / 72
        if w * h * scale * scale > max_pixels:
            scale = (max_pixels / (w * h)) ** 0.5
        return page.render(scale=scale, grayscale=True).to_pil()
    finally:
        page.close()


INK, DARK, LOOK_DPI, EDGE = 0.0008, 140, 60, 0.04  # a page is blank when less than this share of it is darker than DARK; seen small, without its edges


def has_ink(pdf, index: int) -> bool:
    """Is there anything to see on the page? Some papers draw their letters as shapes, or hold a scan
    whose size is not told: they have no words and no picture, and are not blank."""
    page = pdf[index]
    try:
        wide, high = page.get_size()
        seen = page.render(scale=min(LOOK_DPI / 72, 2000 / max(wide, high)), grayscale=True)
        width, height, stride, data = seen.width, seen.height, seen.stride, bytes(seen.buffer)
    finally:
        page.close()
    left, right = int(width * EDGE), int(width * (1 - EDGE)) or 1
    rows = range(int(height * EDGE), int(height * (1 - EDGE)) or 1)
    looked = b"".join(data[row * stride + left:row * stride + right] for row in rows)
    return len(looked) - len(looked.translate(None, bytes(range(DARK)))) >= INK * len(looked)


# ── PyMuPDF-shaped view of the spans, for the vendored krutidev module ────────

def lines_of(spans: list) -> list:
    """Spans grouped into lines in CONTENT order (the order they were typed).

    Kruti Dev text depends on keystroke order (the \u093f key comes before its
    consonant, the reph after its syllable), and its vowel signs are drawn as
    separate glyphs above or below the line: sorting by position put them on
    lines of their own in the first pilot (15% of words started with a vowel
    sign). A new line starts only at a carriage return (lower and back to the
    left) or a jump of more than 1.5 line heights."""
    lines: list = []
    for s in spans:
        if lines:
            line = lines[-1]
            ref, prev = line[0], line[-1]
            h = ref.height
            dy = (s.y0 + s.y1) / 2 - (ref.y0 + ref.y1) / 2
            carriage_return = dy < -0.9 * h or (dy < -0.6 * h and s.x0 < prev.x1 - h)
            if not carriage_return and abs(dy) <= 1.5 * h:
                line.append(s)
                continue
        lines.append([s])
    return lines


def _shim_dict(spans: list) -> dict:
    blocks_lines = []
    for line in lines_of(spans):
        # Spaces come from positions only: pdfium appends a space to a lone
        # vowel-sign glyph ("s " in Kruti), which split words ("ऐ से"). The gap
        # is measured from the right edge of everything so far on the line
        # (vowel signs sit over their consonant), against the line's tallest glyph.
        out, right, h = [], None, 0.0
        for s in line:
            text = s.text.strip()
            if not text:
                continue
            h = max(h, s.height)
            if right is not None and s.x0 - right > 0.25 * h:
                text = " " + text
            right = s.x1 if right is None else max(right, s.x1)
            # Some PDFs draw one glyph per text object: merge a font's run on a
            # line into one span, so the Kruti detector sees words.
            if out and out[-1]["font"] == s.font:
                out[-1]["text"] += text
            else:
                out.append({"font": s.font, "text": text})
        blocks_lines.append({"spans": out})
    return {"blocks": [{"type": 0, "lines": blocks_lines}]}


class ShimPage:
    def __init__(self, spans: list):
        self._spans = spans

    def get_text(self, kind: str = "text"):
        d = _shim_dict(self._spans)
        if kind == "dict":
            return d
        return "\n".join("".join(sp["text"] for sp in ln["spans"]) for b in d["blocks"] for ln in b["lines"]) + "\n"


class ShimDoc:
    def __init__(self, pages: list):
        self._pages = [ShimPage(p.spans) for p in pages]
        self.page_count = len(self._pages)

    def pages(self, start: int = 0, stop: int | None = None):
        return iter(self._pages[start:stop])
