"""Scanned pages: the words are read from the picture, then put back behind it, so tables can be found as on a typed page.

Two different readers look at every page. English pages: the picture reader leads. Pages with Hindi: Tesseract leads, because
the picture reader knows no Hindi letters. The other one checks the numbers."""

from __future__ import annotations

import ctypes
import io
import os
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
import pypdfium2.raw as raw
from forge_ingest import ocr, pdf, triage

from .numbers import Line, PictureReader, inside, is_hindi, numbers, settle

DPI = 300
FONT = Path(os.environ.get("FORGE_FONT", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"))
INVISIBLE = 3
ENGLISH = "eng"


@dataclass(frozen=True)
class ScanPage:
    index: int  # 0-based page of the real paper
    text: str
    score: float
    behind: bytes  # one-page PDF: the picture with its words behind it
    second: tuple[Line, ...]  # what the other reader saw
    hindi: bool
    turned: int = 0  # degrees the picture was turned, against the clock, before it could be read


def _standing(lines: Sequence[Line], size: tuple[int, int]) -> tuple[float, bool]:
    """How many real words stand upright, and whether the page looks wrong: letters without words, or lines that run up or down."""
    long = [line for line in lines if len(line.text.strip()) >= 4]
    upright = [line for line in long if (line.box[2] - line.box[0]) * size[0] >= (line.box[3] - line.box[1]) * size[1]]
    found = triage.text_stats("\n".join(line.text for line in upright))
    lying = len(long) >= 4 and len(upright) < 0.6 * len(long)
    return found["dict_hit"] * found["words"], lying or (sum(len(line.text) for line in long) >= 40 and found["dict_hit"] < 0.35)


def _upright(image: Any, first: tuple, languages: str, program: str) -> tuple[int, Any, tuple]:
    """A page that gives letters but no words may lie on its side or on its head. Turned only if it then reads clearly better."""
    best = (0, image, first)
    most, wrong = _standing(first[2], image.size)
    if not wrong:
        return best
    for turn in (180, 90, 270):
        other = image.rotate(turn, expand=True)
        found = _by_language(other, languages, program)
        words, still_wrong = _standing(found[2], other.size)
        if words > max(8.0, 1.5 * most):
            best, most = (turn, other, found), words
            if not still_wrong:
                break
    return best


def _by_language(image: Any, languages: str, program: str) -> tuple[ocr.OcrResult, bytes, tuple[Line, ...]]:
    """Asked for two languages at once, the reader loses digits on English pages: 139 of 145 numbers confirmed with English
    alone, about half with both. So a page without Hindi is read again in English only."""
    first = _tesseract(image, languages, program)
    if languages == ENGLISH or is_hindi(first[0].text) and not first[0].catastrophic:
        return first
    second = _tesseract(image, ENGLISH, program)  # an unclear English page can look like Hindi: then the Hindi words are without sense
    return second if not is_hindi(first[0].text) or second[0].confidence > first[0].confidence and _is_english(second[2]) else first


def _tesseract(image: Any, languages: str, program: str) -> tuple[ocr.OcrResult, bytes, tuple[Line, ...]]:
    import pytesseract

    # Without the sharpness (dpi) the reader guesses it, and then leaves whole tables out.
    pytesseract.pytesseract.tesseract_cmd = program
    settings = f"{ocr.OCR_CONFIG} --dpi {DPI}"
    found = pytesseract.image_to_data(image, lang=languages, config=settings, nice=15, output_type=pytesseract.Output.DICT)
    lines: dict[tuple[int, int, int], list[int]] = {}
    for n, word in enumerate(found["text"]):
        if word.strip():
            lines.setdefault((found["block_num"][n], found["par_num"][n], found["line_num"][n]), []).append(n)
    width, height = image.size
    out, sure = [], []
    for places in lines.values():
        left, top = min(found["left"][n] for n in places), min(found["top"][n] for n in places)
        right = max(found["left"][n] + found["width"][n] for n in places)
        bottom = max(found["top"][n] + found["height"][n] for n in places)
        out.append(Line(" ".join(found["text"][n] for n in places), (left / width, top / height, right / width, bottom / height)))
        sure += [float(found["conf"][n]) for n in places if float(found["conf"][n]) >= 0]
    text = "\n".join(line.text for line in out)
    result = ocr.OcrResult(text=text, confidence=round(sum(sure) / len(sure), 1) if sure else 0.0, variant="plain", repeats_cut=0, digits_fixed=0)
    behind = pytesseract.image_to_pdf_or_hocr(image, lang=languages, config=settings, nice=15, extension="pdf") if is_hindi(text) else b""
    return result, behind, tuple(out)


def scan_program() -> str | None:
    return os.environ.get("FORGE_TESSERACT")


def read_scans(doc: Any, pages: Sequence[int], languages: str, workers: int, problems: list[str]) -> dict[int, ScanPage]:
    if not pages:
        return {}
    program = scan_program()
    if not program:
        problems.append(f"{len(pages)} scanned pages not read: no scan reader is set")
        return {}
    found: dict[int, ScanPage] = {}
    reader = PictureReader()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(pages), workers * 2):  # the page pictures are drawn here, one at a time
            images = {i: pdf.render_gray(doc, i, DPI) for i in pages[start:start + workers * 2]}
            one = {i: pool.submit(_by_language, image, languages, program) for i, image in images.items()}
            two = {i: pool.submit(reader.lines, image) for i, image in images.items()}
            straight = {i: pool.submit(_upright, image, one[i].result(), languages, program) for i, image in images.items()}
            for i in images:
                turn, image, first = straight[i].result()
                page = _choose(i, image, first, tuple(reader.lines(image) if turn else two[i].result()))
                page = replace(page, turned=turn) if page else None
                if page is None:
                    problems.append(f"page {i + 1}: the scan could not be read, or it is empty")
                else:
                    found[i] = page
    return found


def _choose(index: int, image: Any, first: tuple[ocr.OcrResult, bytes, tuple[Line, ...]], picture: tuple[Line, ...]) -> ScanPage | None:
    result, behind, lines = first
    if is_hindi(result.text) and not (result.catastrophic and _is_english(picture)):
        return None if result.catastrophic else ScanPage(index, _words(behind), round(result.confidence / 100, 3), behind, picture, True)
    if not picture:
        return None
    made = put_behind(image, picture)
    letters = sum(len(line.text) for line in picture)
    score = sum(line.score * len(line.text) for line in picture) / max(1, letters)
    return ScanPage(index, _words(made), round(score, 3), made, lines, False)


def _is_english(picture: Sequence[Line]) -> bool:
    """Tesseract can take an unclear English page for Hindi and give letters without sense. The picture reader knows no Hindi: what it reads as real words is English."""
    found = triage.text_stats("\n".join(line.text for line in picture))
    return found["letters"] >= 40 and found["dict_hit"] >= 0.5


def put_behind(image: Any, lines: Sequence[Line]) -> bytes:
    """The page picture as a PDF page with the read words, unseen, exactly where they stand."""
    picture = io.BytesIO()
    image.save(picture, "PDF", resolution=DPI)
    doc = pdfium.PdfDocument(picture.getvalue())
    font_file = FONT.read_bytes()
    buffer = (ctypes.c_uint8 * len(font_file)).from_buffer_copy(font_file)
    font = raw.FPDFText_LoadFont(doc.raw, buffer, len(font_file), raw.FPDF_FONT_TRUETYPE, 1)
    page = doc[0]
    try:
        width, height = page.get_size()
        for line in lines:
            for word, box in line.words or ((line.text, line.box),):
                _put_word(doc, page, font, word + " ", (box[0] * width, (1 - box[3]) * height, box[2] * width, (1 - box[1]) * height))
        page.gen_content()
        out = io.BytesIO()
        doc.save(out)
        return out.getvalue()
    finally:
        raw.FPDFFont_Close(font)
        page.close()
        doc.close()


def _put_word(doc: Any, page: Any, font: Any, word: str, box: tuple[float, float, float, float]) -> None:
    left, low, right, high = box
    size = max(2.0, (high - low) * 0.75)
    piece = raw.FPDFPageObj_CreateTextObj(doc.raw, font, size)
    letters = (word + "\0").encode("utf-16-le")
    raw.FPDFText_SetText(piece, ctypes.cast(ctypes.create_string_buffer(letters), ctypes.POINTER(ctypes.c_ushort)))
    raw.FPDFTextObj_SetTextRenderMode(piece, INVISIBLE)
    edges = [ctypes.c_float() for _ in range(4)]
    raw.FPDFPageObj_GetBounds(piece, *edges)
    natural = max(0.1, edges[2].value - edges[0].value)
    raw.FPDFPageObj_Transform(piece, min(4.0, max(0.2, (right - left) / natural)), 0, 0, 1, left, low + (high - low) * 0.22)
    raw.FPDFPage_InsertObject(page.raw, piece)


def _words(behind: bytes) -> str:
    """The words exactly as the layout reader will see them, so anything it drops is noticed."""
    doc = pdfium.PdfDocument(behind)
    try:
        return pdf.read_page(doc, 0).text
    finally:
        doc.close()


class CellCheck:
    """Looks again at every table cell that holds a number: the other reader first, then, if they differ, the leader closer up."""

    def __init__(self, doc: Any, languages: str) -> None:
        self.doc, self.languages, self.reader = doc, languages, PictureReader()
        self._page: tuple[int, Any] | None = None

    def __call__(self, scan: ScanPage, box: tuple[float, float, float, float], text: str) -> str:
        """box: share of the page from the top left."""
        if not (text.strip() and (numbers(text) or len(text.strip()) <= 4)):
            return text
        if numbers(text) and numbers(inside(scan.second, box, slack=0.004)) == numbers(text):
            return text  # the other reader already saw the same on the whole page
        if self._page is None or self._page[0] != scan.index:
            image = pdf.render_gray(self.doc, scan.index, DPI)
            self._page = (scan.index, image.rotate(scan.turned, expand=True) if scan.turned else image)
        image = self._page[1]
        width, height = image.size
        left, top, right, bottom = box[0] * width, box[1] * height, box[2] * width, box[3] * height
        crop = _framed(image.crop((max(0, int(left) - 6), max(0, int(top) - 6), min(width, int(right) + 6), min(height, int(bottom) + 6))))
        if scan.hindi:
            return settle(text, self.reader.cell(crop), lambda: self._close_up(crop, self.languages))
        return settle(text, self._close_up(crop, ENGLISH), lambda: self.reader.cell(crop))

    def _close_up(self, crop: Any, languages: str) -> str:
        import pytesseract

        pytesseract.pytesseract.tesseract_cmd = scan_program()
        big = crop.resize((crop.width * 2, crop.height * 2))
        return " ".join(pytesseract.image_to_string(big, lang=languages, config="--oem 1 --psm 6", nice=15).split())


def _framed(crop: Any, edge: int = 24) -> Any:
    from PIL import Image

    framed = Image.new("L", (crop.width + 2 * edge, crop.height + 2 * edge), 255)
    framed.paste(crop, (edge, edge))
    return framed


def join(pages: Sequence[ScanPage], target: Path) -> list[tuple[float, float]]:
    """All read scans in one file, in the given order. Returns each page's size in points."""
    whole = pdfium.PdfDocument.new()
    try:
        for page in pages:
            part = pdfium.PdfDocument(page.behind)
            whole.import_pages(part)
            part.close()
        sizes = [whole.get_page_size(n) for n in range(len(whole))]
        whole.save(str(target))
    finally:
        whole.close()
    return sizes
