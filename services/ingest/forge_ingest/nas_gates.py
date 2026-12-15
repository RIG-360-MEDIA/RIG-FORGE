"""K05 quality gates for NAS files (plan P6 ST6.04.03).

Per file, three checks; any failure sends the file to REVIEW (100%), with
counts per check for the stage report:
  short_text_on_image   a page mostly image with little text: an unread scan
  digit_disagreement    text layer and OCR disagree on a number (reconcile.py)
  table_rows_missing    a table collapsed to far fewer rows than the ruled
                        text lines in its box (tables.validate, the bylaws rule)
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field

from . import reconcile, tables

IMAGE_PAGE_SHARE = 0.5
MIN_IMAGE_PAGE_CHARS = 300


def page_text_vs_image(chars: int, image_share: float) -> str | None:
    if image_share >= IMAGE_PAGE_SHARE and chars < MIN_IMAGE_PAGE_CHARS:
        return f"only {chars} characters on a page {image_share:.0%} image"
    return None


def digits_reconciled(text_layer: str | None, ocr_text: str | None) -> str | None:
    if not text_layer or not ocr_text:
        return None
    d = reconcile.reconcile_digits(text_layer, ocr_text)
    if d.review:
        return f"{d.conflicts} digit conflict(s) between text layer and OCR"
    return None


def table_cells_vs_lines(table, text_lines: int) -> str | None:
    issues = [i for i in tables.validate(table, text_lines) if i.startswith("rows_missing")]
    return issues[0] if issues else None


@dataclass
class FileGate:
    review: bool = False
    reasons: list = field(default_factory=list)  # (page, reason)
    counts: dict = field(default_factory=dict)


def check_file(pages: list, tables: list) -> FileGate:
    """pages: [{page, chars, image_share, text_layer, ocr_text}];
    tables: [(page, Table, text_lines)]."""
    reasons, counts = [], Counter()
    for p in pages:
        why = page_text_vs_image(p.get("chars", 0), p.get("image_share", 0.0))
        if why:
            reasons.append((p["page"], why))
            counts["short_text_on_image"] += 1
        why = digits_reconciled(p.get("text_layer"), p.get("ocr_text"))
        if why:
            reasons.append((p["page"], why))
            counts["digit_disagreement"] += 1
    for page, table, lines in tables:
        why = table_cells_vs_lines(table, lines)
        if why:
            reasons.append((page, why))
            counts["table_rows_missing"] += 1
    return FileGate(bool(reasons), reasons, dict(counts))
