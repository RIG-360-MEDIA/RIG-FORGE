"""Cross-page table stitching and table validators (gap E7, R04 2.1).

Docling has no cross-page merge (docling issue 2976). Rule (Microsoft's
heuristic plus R04): two table pieces are one table when they sit on
consecutive pages with nothing but page headers/footers between them, have
the same column count, and the second either has no header row or repeats the
first one's header (the repeat is dropped).

Validators, each a reason a table goes to human review:
  rows_missing   far fewer rows than text lines inside the table (silent
                 parser failure: 2 cells out of 120 in R05)
  empty_rows     more than 10% of body rows empty
  duplicate_rows the same body row twice in a row (TableFormer V2 issue 3553)
  label_column_lost  a continuation piece lost its row-label column (issue 3401)
  band_gap / band_overlap  range bands in a key column ("up to 150",
                 ">150 to 300", "1200 and above") not contiguous
"""
from __future__ import annotations

import math
import re

from .layout import TABLE, Table


def _norm_row(row: list) -> tuple:
    return tuple(re.sub(r"\W+", "", c).lower() for c in row)


def stitch(blocks: list) -> tuple:
    """Merge cross-page continuations. Returns (blocks, merges made)."""
    out: list = []
    merges = 0
    for b in blocks:
        prev = out[-1] if out else None
        if (
            b.kind == TABLE and prev is not None and prev.kind == TABLE
            and b.page == prev.table.page_end + 1 and b.table.ncols == prev.table.ncols and b.table.ncols > 0
        ):
            p, t = prev.table, b.table
            same_header = p.header_rows and t.header_rows and [_norm_row(r) for r in t.header] == [_norm_row(r) for r in p.header]
            unflagged_repeat = p.header_rows and not t.header_rows and len(t.rows) > p.header_rows and \
                [_norm_row(r) for r in t.rows[: p.header_rows]] == [_norm_row(r) for r in p.header]
            if t.header_rows and not same_header:
                out.append(b)  # a new table with its own header
                continue
            drop = t.header_rows if same_header else (p.header_rows if unflagged_repeat else 0)
            piece_start = len(p.rows)
            p.rows.extend(t.rows[drop:])
            p.page_end = t.page_end
            p.pieces += 1
            p.boxes.extend(t.boxes)
            p.stitched_headers_dropped += drop
            p.issues.extend(i for i in t.issues if i not in p.issues)
            setattr(p, "piece_starts", getattr(p, "piece_starts", [p.header_rows]) + [piece_start])
            if not p.caption and t.caption:
                p.caption = t.caption
            merges += 1
            continue
        out.append(b)
    return out, merges


# ── range bands ──────────────────────────────────────────────────────────────

_NUM = r"(\d+(?:[.,]\d+)?)"
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_BAND_PATTERNS = [
    (re.compile(rf"^(?:up\s*to|upto|below|less\s+than|not\s+exceeding|<=?|≤)\s*{_NUM}$"), lambda m: (0.0, _f(m[1]))),
    (re.compile(rf"^{_NUM}\s*(?:तक)$"), lambda m: (0.0, _f(m[1]))),
    (re.compile(rf"^(?:above|more\s+than|over|exceeding|>=?|≥)\s*{_NUM}\s*(?:and\s+above|&\s*above)?$"), lambda m: (_f(m[1]), math.inf)),
    (re.compile(rf"^{_NUM}\s*(?:and\s+above|&\s*above|or\s+more|and\s+more|\+|से\s+अधिक|एवं\s+अधिक)$"), lambda m: (_f(m[1]), math.inf)),
    (re.compile(rf"^(?:above|more\s+than|over|>=?|≥)?\s*{_NUM}\s*(?:to|-|–|—|upto|up\s+to|से)\s*(?:<=?|less\s+than|below)?\s*{_NUM}\s*(?:तक)?$"),
     lambda m: (_f(m[1]), _f(m[2]))),
]


def _f(s: str) -> float:
    return float(s.replace(",", ""))


def parse_band(cell: str):
    """A range-key cell -> (lo, hi), or None. Units and words like "sqm" or
    "m" after the numbers are ignored."""
    s = cell.translate(_DIGITS).lower().strip()
    s = re.sub(r"\(.*?\)", "", s)
    s = re.sub(r"\b(sq\.?\s*m(?:t|tr|eter|etre)?s?\.?|sqm|square\s+met(?:er|re)s?|m(?:tr|eter|etre)?s?\.?|ft|feet|hect(?:are)?s?|ha)\b", " ", s)
    s = re.sub(r"(वर्ग\s*मी(?:टर)?|मी(?:टर)?)", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" .:;")
    for rx, fn in _BAND_PATTERNS:
        m = rx.match(s)
        if m:
            lo, hi = fn(m)
            return (lo, hi) if hi >= lo else None
    return None


def band_issues(rows: list, col: int) -> list:
    """Gaps or overlaps between consecutive bands in one column."""
    cells = [(i, parse_band(r[col])) for i, r in enumerate(rows) if col < len(r) and r[col].strip()]
    bands = [(i, b) for i, b in cells if b is not None]
    if len(bands) < 3 or len(bands) < 0.6 * len(cells):
        return []  # not a range-key column
    increasing = sum(1 for (_, a), (_, b) in zip(bands, bands[1:]) if b[0] >= a[0])
    if increasing / (len(bands) - 1) < 0.6:
        return []  # not a range-key column (or several sub-tables)
    issues = []
    for (i, a), (j, b) in zip(bands, bands[1:]):
        if b[0] < a[0]:
            continue  # a new series starts (e.g. a second use group)
        if a[1] == math.inf:
            issues.append(f"band_overlap: row {i} is open-ended but row {j} follows")
            continue
        lo, hi = b[0], a[1]
        if abs(lo - hi) <= 0.011 or (float(hi).is_integer() and abs(lo - (hi + 1)) < 1e-9):
            continue
        issues.append(f"band_{'gap' if lo > hi else 'overlap'}: rows {i}-{j} ({a[1]:g} then {b[0]:g})")
    return issues


def rows_floor(text_lines: int) -> float:
    return max(3.0, 0.15 * text_lines)


def validate(table: Table, text_lines: int = 0) -> list:
    issues = list(table.issues)
    body = table.body
    # Wrapped cells make several text lines per row (13 rows for 55 lines is a
    # normal text-heavy table in SP 7); the failure this catches is a table
    # collapsing to a few rows (2 cells out of 120).
    if text_lines >= 12 and len(table.rows) < rows_floor(text_lines):
        issues.append(f"rows_missing: {len(table.rows)} rows for {text_lines} text lines")
    empty = sum(1 for r in body if not any(c.strip() for c in r))
    if body and empty / len(body) > 0.1:
        issues.append(f"empty_rows: {empty} of {len(body)}")
    dups = sum(1 for a, b in zip(body, body[1:]) if any(c.strip() for c in a) and _norm_row(a) == _norm_row(b))
    if dups:
        issues.append(f"duplicate_rows: {dups}")
    starts = getattr(table, "piece_starts", None)
    if starts and len(starts) > 1:
        def empty_share(rs):
            return sum(1 for r in rs if not r[0].strip()) / max(1, len(rs))
        first = table.rows[starts[0]:starts[1]]
        for k, s in enumerate(starts[1:], 1):
            e = starts[k + 1] if k + 1 < len(starts) else len(table.rows)
            if empty_share(table.rows[s:e]) > 0.5 and empty_share(first) < 0.2:
                issues.append(f"label_column_lost: piece {k + 1}")
    for col in range(min(2, table.ncols)):
        issues.extend(band_issues(body, col))
    return issues


def verbalise_row(header: list, row: list) -> str:
    """One row as "Header: value; ..." (row verbalisation beat Markdown and
    HTML for retrieval in R04: P@1 0.528 vs 0.382 / 0.368)."""
    names = []
    for c in range(len(row)):
        parts = [h[c] for h in header if c < len(h) and h[c].strip()]
        dedup = []
        for p in parts:
            if p not in dedup:
                dedup.append(p)
        names.append(" / ".join(dedup) or f"Column {c + 1}")
    return "; ".join(f"{n}: {v}" for n, v in zip(names, row) if v.strip())


def markdown(table: Table, rows: list | None = None, header: list | None = None) -> str:
    rows = table.rows if rows is None else rows
    def line(r):
        return "| " + " | ".join(c.replace("|", "/") for c in r) + " |"
    out = []
    head = (table.header if header is None else header) or [[f"Column {i + 1}" for i in range(table.ncols)]]
    for h in head:
        out.append(line(h))
    out.append("|" + "---|" * table.ncols)
    for r in rows:
        out.append(line(r))
    return "\n".join(out)


def validate_struct(table: Table, header: list, body: list | None = None) -> list:
    """Struct v2 checks on top of validate() (plan ST2.06.03), each a reason
    for the review queue:
      empty_column    a named column with no value in any body row (a
                      dropped column: the values went to a neighbour or away)
      header_columns  columns holding values that no header row names
    """
    body = table.body if body is None else body
    issues = []
    if not header:
        return issues
    ncols = max([table.ncols] + [len(r) for r in body])
    named = [any(c < len(h) and h[c].strip() for h in header) for c in range(ncols)]
    filled = [any(c < len(r) and r[c].strip() for r in body) for c in range(ncols)]
    if len(body) >= 3:
        for c in range(ncols):
            if named[c] and not filled[c]:
                label = " / ".join(h[c] for h in header if c < len(h) and h[c].strip())
                issues.append(f"empty_column: {label[:60]}")
    unnamed = sum(1 for c in range(ncols) if filled[c] and not named[c])
    if unnamed:
        issues.append(f"header_columns: {sum(named)} of {sum(1 for f in filled if f)} filled columns named")
    return issues
