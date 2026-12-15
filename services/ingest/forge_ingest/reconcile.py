"""Reconciler (plan AR3-05, ST3.03.02-03): two reads of one page, one verdict.

Legacy-font pages (route CONVERT): the converter's text and an OCR of the
rendered page are aligned line by line (word-level Levenshtein on normalised
text, R1 2.3: "OCR the rendered page; converter as second opinion").
  - a line where the two agree (word distance <= threshold) keeps the
    converter's characters (they are the font's own codes);
  - a line where they disagree takes the OCR words;
  - digits need agreement: every number of the chosen text must also be in
    the other read (page-level multiset, so a line split differently by OCR
    does not count as a conflict). A number only one read has is taken only
    if a SECOND read (another OCR pass or engine) agrees with it; otherwise
    the page goes to REVIEW.
Any two reads (text layer + OCR, or two OCR engines on a table region) are
checked for digits by `reconcile_digits`; table cells by
`reconcile_table_cells`. Standard library only.
"""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass

from . import digits
from .config import TriageThresholds

GAP_COST = 0.9  # cost of leaving a line unpaired (a pair always costs <= 1)


def _words(line: str) -> list:
    t = unicodedata.normalize("NFC", line or "").translate(str.maketrans("०१२३४५६७८९", "0123456789"))
    return [w for w in re.split(r"[\s|,;:()\[\]]+", t.lower()) if w]


def word_distance(a: str, b: str) -> float:
    """Word-level Levenshtein distance / the longer line's word count (0..1)."""
    wa, wb = _words(a), _words(b)
    if not wa and not wb:
        return 0.0
    if not wa or not wb:
        return 1.0
    prev = list(range(len(wb) + 1))
    for i, x in enumerate(wa, 1):
        cur = [i] + [0] * len(wb)
        for j, y in enumerate(wb, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y))
        prev = cur
    return prev[-1] / max(len(wa), len(wb))


def align_lines(a_lines: list, b_lines: list) -> list:
    """Global alignment (Needleman-Wunsch) of two line lists. Returns pairs
    (i or None, j or None, distance) in order."""
    n, m = len(a_lines), len(b_lines)
    cost = [[0.0] * (m + 1) for _ in range(n + 1)]
    back = [[""] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        cost[i][0], back[i][0] = i * GAP_COST, "a"
    for j in range(1, m + 1):
        cost[0][j], back[0][j] = j * GAP_COST, "b"
    dist = {}
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d = word_distance(a_lines[i - 1], b_lines[j - 1])
            dist[(i, j)] = d
            options = ((cost[i - 1][j - 1] + d, "d"), (cost[i - 1][j] + GAP_COST, "a"), (cost[i][j - 1] + GAP_COST, "b"))
            cost[i][j], back[i][j] = min(options)
    out, i, j = [], n, m
    while i > 0 or j > 0:
        step = back[i][j]
        if step == "d":
            out.append((i - 1, j - 1, dist[(i, j)]))
            i, j = i - 1, j - 1
        elif step == "a":
            out.append((i - 1, None, 1.0))
            i -= 1
        else:
            out.append((None, j - 1, 1.0))
            j -= 1
    return out[::-1]


@dataclass(frozen=True)
class LineChoice:
    text: str
    source: str  # converter | ocr | second_read
    distance: float


@dataclass(frozen=True)
class Reconciled:
    text: str
    lines: tuple
    disagreement_share: float
    digit_conflicts: tuple
    review: bool
    reasons: tuple


def _lines(text: str) -> list:
    return [ln for ln in (text or "").split("\n") if ln.strip()]


def _confirmed(nums: list, other: Counter) -> tuple:
    """Numbers of `nums` not covered by the `other` multiset (consumed)."""
    left = Counter(other)
    missing = []
    for x in nums:
        if left[x] > 0:
            left[x] -= 1
        else:
            missing.append(x)
    return tuple(missing)


def reconcile_convert(converter_text: str, ocr_text: str, second_read: str | None = None,
                      thresholds: TriageThresholds | None = None) -> Reconciled:
    th = thresholds or TriageThresholds()
    conv, ocr = _lines(converter_text), _lines(ocr_text)
    pairs = align_lines(conv, ocr)
    conv_nums, ocr_nums = Counter(digits.numbers(converter_text)), Counter(digits.numbers(ocr_text))
    second_nums = Counter(digits.numbers(second_read)) if second_read is not None else None
    chosen, conflicts, disagree = [], [], 0
    for i, j, d in pairs:
        c_line = conv[i] if i is not None else None
        o_line = ocr[j] if j is not None else None
        if c_line is not None and o_line is not None and d <= th.convert_disagree:
            line, src, other_line, other_nums = c_line, "converter", o_line, ocr_nums
        elif o_line is not None:
            line, src, other_line, other_nums = o_line, "ocr", c_line, conv_nums
            disagree += 1
        else:
            line, src, other_line, other_nums = c_line, "converter", None, ocr_nums
            disagree += 1
        missing = _confirmed(digits.numbers(line), other_nums)
        missing += tuple(digits.suspects(line))
        if missing and second_nums is not None:
            # A second read settles it: take whichever line it confirms.
            if not _confirmed(digits.numbers(line), second_nums) and not digits.suspects(line):
                missing = ()
            elif other_line is not None and not _confirmed(digits.numbers(other_line), second_nums) \
                    and not digits.suspects(other_line):
                line, src, missing = other_line, "second_read", ()
        conflicts.extend(missing)
        chosen.append(LineChoice(line, src, round(d, 4)))
    share = disagree / len(pairs) if pairs else 0.0
    reasons = []
    if conflicts:
        reasons.append(f"{len(conflicts)} digit(s) not confirmed by a second read")
    if share > th.convert_review_share:
        reasons.append(f"converter and OCR disagree on {share:.0%} of lines")
    return Reconciled("\n".join(c.text for c in chosen), tuple(chosen), round(share, 4), tuple(conflicts),
                      bool(reasons), tuple(reasons))


@dataclass(frozen=True)
class DigitCheck:
    diff: digits.DigitDiff
    review: bool

    @property
    def conflicts(self) -> int:
        return self.diff.conflicts


def reconcile_digits(primary_text: str, other_text: str) -> DigitCheck:
    """Two reads of the same page or region (text layer + OCR, or two OCR
    engines): any number one has and the other lacks, or any look-alike
    token, is a conflict and sends the page to REVIEW."""
    diff = digits.compare(primary_text, other_text)
    return DigitCheck(diff, diff.conflicts > 0)


@dataclass(frozen=True)
class CellCheck:
    cells: tuple  # (row, col, a, b) for each disagreeing cell
    review: bool


def reconcile_table_cells(cells_a: list, cells_b: list) -> CellCheck:
    """Two reads of one table, cell by cell: a cell whose numbers differ (or
    a shape mismatch) is a disagreement; any disagreement -> REVIEW."""
    out = []
    rows = max(len(cells_a), len(cells_b))
    for r in range(rows):
        ra = cells_a[r] if r < len(cells_a) else []
        rb = cells_b[r] if r < len(cells_b) else []
        for c in range(max(len(ra), len(rb))):
            a = str(ra[c]) if c < len(ra) and ra[c] is not None else ""
            b = str(rb[c]) if c < len(rb) and rb[c] is not None else ""
            if digits.numbers(a) != digits.numbers(b) or digits.suspects(a) or digits.suspects(b):
                out.append((r, c, a, b))
    return CellCheck(tuple(out), bool(out))
