"""Rows of a table that the paper's file pressed into their first cell, put back under their columns.

"150 to 300 3.0 2.0 - - 2.0 1.5 - -" in the first of nine columns, with the other eight empty: eight values
stand at the end, so each belongs to one column. Only then is a row touched; no letter is added or left out."""

from __future__ import annotations

import re

_RULER = re.compile(r"[|\s:-]*-[|\s:-]*")
_VALUE = re.compile(r"(?:\d{1,4}(?:[.,]\d{1,3})?%?[*#]{0,2}|[-–—]{1,3}|N\.?[AR]\.?|Nil)", re.I)
_MORE = re.compile(r"\d[\d.,]*\s?(?:%|mm|cm|m|mt|mtr|sqm)?[*#]{0,2}|\W+|N\.?[AR]\.?|Nil", re.I)  # a label that ends like this holds a value too many
_RANGE_END = re.compile(r"(?:to|upto|above|below|than|over|under|beyond|exceeding|and|[<>≤≥]=?)", re.I)
_BROKEN = re.compile(r"(?<![\d.])(\d{1,3}) \.(\d{1,2})(?![\d.])|(?<![\d.])(\d{1,3})\. (\d{1,2})(?![\d.])")
FEWEST = 2  # columns after the first; with one alone "above 30 4" could be a range


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _spread(line: str, columns: int) -> str:
    cells = _cells(line)
    if len(cells) != columns or columns <= FEWEST or not cells[0] or any(cells[1:]):
        return line
    words = _BROKEN.sub(lambda m: f"{m[1] or m[3]}.{m[2] or m[4]}", cells[0]).split()
    label, values = words[:-(columns - 1)], words[-(columns - 1):]
    if not label or not _is_a_label(label) or not all(_VALUE.fullmatch(value) for value in values):
        return line
    return "| " + " | ".join([" ".join(label), *values]) + " |"


def _is_a_label(words: list[str]) -> bool:
    """A label may end with a figure only as the end of a range ("Above 300"). Else the row has more values than columns, and nobody can say where they belong."""
    if not any(re.search(r"[^\W\d_]|[<>≤≥]", word) for word in words):
        return False
    return not _MORE.fullmatch(words[-1]) or len(words) > 1 and bool(_RANGE_END.fullmatch(words[-2]))


def spread_rows(body: str) -> str:
    """The table with such rows spread out. Everything else stays letter for letter."""
    lines = body.split("\n")
    ruler = next((n for n, line in enumerate(lines) if line.startswith("|") and _RULER.fullmatch(line)), None)
    if ruler is None:
        return body
    columns = len(_cells(lines[ruler]))
    return "\n".join([*lines[:ruler + 1], *(_spread(line, columns) if line.startswith("|") else line for line in lines[ruler + 1:])])


__all__ = ["spread_rows"]
