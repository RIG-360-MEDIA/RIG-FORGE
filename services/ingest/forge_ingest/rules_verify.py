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

VERIFIER_VERSION = "rules-verify v2 (pdfium lines, contiguous row numbers; merged labels: nearest label)"
MAX_WINDOW = 4
MERGED_REACH = 6
MERGED_MARGIN = 3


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


_SERIAL_CELL = re.compile(r"^\(?\d{1,3}\)?\s*(?:\(?[a-z]{1,4}\))?$|^\(?[ivxlc]{1,6}\)$", re.I)


def _key_numbers(c: Candidate) -> list:
    """The row's numbers from its key and value cells only: no serial, no
    label (a merged cell prints those once for several rows)."""
    nums: list = []
    for cell in c.row_cells:
        cell = norm(cell)
        if not cell or _SERIAL_CELL.match(cell) or re.search(r"[^\W\d_]{4,}", cell.lower().replace("unrestricted", "")):
            continue
        nums.extend(numbers_in(cell))
    return nums


def _label_rx(label: str):
    """A label's words in order; a merged cell wraps them over lines with other
    cells' text between ("Group Housing" ... "2(a) after ensuring" ... "(Built up )")."""
    words = re.findall(r"[^\W\d_]+", label.lower())[:6]
    if not words:
        return None
    gap = r"(?:[\W\d_]+|[\W\d_]+.{0,60}?[\W\d_]+)"
    return re.compile(r"(?<![^\W\d_])" + gap.join(map(re.escape, words)) + r"(?![^\W\d_])", re.S)


def _label_lines(lines: list, rx) -> list:
    """Line numbers where a label starts (it may wrap over the next four lines)."""
    out = []
    for k in range(len(lines)):
        if rx.search("\n".join(lines[k:k + 5]).lower()) and not rx.search("\n".join(lines[k + 1:k + 5]).lower()):
            out.append(k)
    return out


def _joined_decimals(text: str) -> str:
    """The text layer splits some decimals ("2. 5"): join them for counting."""
    return re.sub(r"(?<![\d.])(\d+)\.\s+(\d)(?![\d.])", r"\1.\2", text)


def verify_merged(c: Candidate, pages: dict, labels: list) -> Verdict:
    """For rows whose serial and label sit in a merged cell printed once
    (UP 2025): the key and value numbers must form one run on one or two
    lines, and of every label in the table, the nearest one printed (at most
    MERGED_REACH lines away) must be this row's own label (so a row cannot
    take a sibling's label: "Group Housing (Built up)" vs "(Non-Built up)")."""
    nums = _key_numbers(c)
    own = c.sub_use or ""
    if len(nums) < 2 or not any(abs(x - c.value) < 1e-9 for x in nums) or not _label_rx(own):
        return Verdict(False, "row_not_on_page")
    others = [l for l in set(labels) if l and l != own and _label_rx(l)]
    for pg in range(c.page_start, c.page_end + 1):
        page = pages.get(pg)
        lines = printed_lines(page) if page is not None else []
        if not lines:
            continue
        mine = _label_lines(lines, _label_rx(own))
        theirs = [k for l in others for k in _label_lines(lines, _label_rx(l))]
        for a in range(len(lines)):
            window = " ".join(lines[a:a + 2])
            if not _contains_run(numbers_in(_joined_decimals(window)), nums):
                continue
            d_mine = min((abs(k - a) for k in mine), default=None)
            d_theirs = min((abs(k - a) for k in theirs), default=None)
            # Clearly nearest: a row at a block's edge stays unverified.
            if d_mine is not None and d_mine <= MERGED_REACH and (d_theirs is None or d_theirs - d_mine >= MERGED_MARGIN):
                return Verdict(True, "row_on_page_merged_label", pg, window[:500])
    return Verdict(False, "row_not_on_page")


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
