"""Running text that the first reader took for a table: lists of definitions, pages of contents."""

from __future__ import annotations

import re
from statistics import median

from .contents import rising
from .seen import Seen

MARK = re.compile(r"^\W{0,2}(?:[ivxlcdm]+|[a-z]{1,2}|\d{1,3}(?:\.\d+)*)\W{0,2}$", re.I)
LONG = 45  # letters of a cell that is a sentence


def running(table: Seen) -> bool:
    """Only one column speaks, in sentences; the others hold nothing but the marks of a list. Or: names with rising page numbers."""
    if rising(table):
        return True
    speaking = []
    for c in range(table.width):
        cells = [line[c].strip() for line in table.rows if line[c].strip()]
        if cells and sum(bool(MARK.match(cell)) for cell in cells) < 0.8 * len(cells):
            speaking.append(cells)
    return len(speaking) == 1 and median(len(cell) for cell in speaking[0]) >= LONG
