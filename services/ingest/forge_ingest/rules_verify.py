"""Check rule candidates against the page itself (gap D1).

The table parser (Docling) builds a cell grid; this check reads the PDF's own
text layer (pdfium spans) and rebuilds the printed lines by position. A
candidate passes only when, on one of its table's pages, a window of at most
four consecutive printed lines holds:
  - every number of the row, in the row's order, with no other number between
    them (so a value cannot come from a neighbouring row, and a dropped or
    duplicated cell fails), and
  - the first word of the row's own label, when the row has one.
A page with no text layer (a scan read by OCR) cannot be checked this way:
the candidate stays unverified (OCR text would be checking itself).
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .rules_extract import Candidate, numbers_in, norm, strip_marker

VERIFIER_VERSION = "rules-verify v1 (pdfium lines, contiguous row numbers)"
MAX_WINDOW = 4


@dataclass(frozen=True)
class Verdict:
    ok: bool
    reason: str
    page: int | None = None
    lines: str = ""


def printed_lines(page) -> list:
    """The page's spans grouped into printed lines (top to bottom), each line
    left to right."""
    spans = [s for s in page.spans if s.text.strip() and not s.invisible]
    spans.sort(key=lambda s: (-(s.y0 + s.y1) / 2, s.x0))
    lines: list = []
    for s in spans:
        mid = (s.y0 + s.y1) / 2
        if lines:
            ref = lines[-1]
            ref_mid = sum((x.y0 + x.y1) / 2 for x in ref) / len(ref)
            h = min(x.height for x in ref + [s])
            if abs(mid - ref_mid) <= 0.5 * h:
                ref.append(s)
                continue
        lines.append([s])
    out = []
    for line in lines:
        line.sort(key=lambda s: s.x0)
        out.append(norm(" ".join(s.text for s in line)))
    return out


def row_numbers(c: Candidate) -> list:
    """Numbers in the row's cells, list markers ("iii)", "(1)", "1.") left out."""
    nums: list = []
    for cell in c.row_cells:
        nums.extend(numbers_in(strip_marker(cell)))
    return nums


def _contains_run(hay: list, needle: list) -> bool:
    if not needle:
        return False
    n = len(needle)
    for k in range(len(hay) - n + 1):
        if all(abs(hay[k + j] - needle[j]) < 1e-9 for j in range(n)):
            return True
    return False


def _label_word(c: Candidate) -> str | None:
    own = " ".join(strip_marker(x) for x in c.row_cells if re.search(r"[^\W\d_]{3,}", x or "") and not numbers_in(x))
    words = [w for w in re.findall(r"[^\W\d_]{4,}", own.lower())]
    return words[0] if words else None


def verify(c: Candidate, pages: dict) -> Verdict:
    """pages: {page number (1-based): pdf.PageData}."""
    nums = row_numbers(c)
    if not any(abs(x - c.value) < 1e-9 for x in nums):
        return Verdict(False, "value_not_in_row")
    word = _label_word(c)
    any_text = False
    for pg in range(c.page_start, c.page_end + 1):
        page = pages.get(pg)
        if page is None:
            continue
        lines = printed_lines(page)
        if not lines:
            continue
        any_text = True
        for a in range(len(lines)):
            for b in range(a + 1, min(a + MAX_WINDOW, len(lines)) + 1):
                window = " ".join(lines[a:b])
                if not _contains_run(numbers_in(window), nums):
                    continue
                if word and word not in window.lower():
                    continue
                return Verdict(True, "row_on_page", pg, window[:500])
    return Verdict(False, "row_not_on_page" if any_text else "no_text_layer")
