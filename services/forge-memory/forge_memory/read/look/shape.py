"""What is a heading, what is a row and what is neither, whatever the reader called it."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace

from ..filled import only_labels
from .seen import Seen
from .words import parts

MOST_HEADS = 5
LETTERS = re.compile(r"[^\W\d_]{2}|[^\W\d_]\d")
NOTE = re.compile(r"^\W*(?:notes?|n\.?b|foot ?notes?|explanation|टिप्पणी|नोट|स्पष्टीकरण)\b\W", re.I)


def _stacked(table: Seen, r: int) -> bool:
    """Row r stands below a heading over several columns and names each of them."""
    above, own = table.groups[r - 1], table.groups[r]
    for number in {number for number in above if 1 < above.count(number) < table.width and number not in own}:
        columns = [c for c in range(table.width) if above[c] == number]
        said = [table.rows[r][c].strip() for c in columns]
        if len({own[c] for c in columns}) > 1 and len(set(said)) > 1 and all(LETTERS.search(text) for text in said):
            return True
    return False


def _numbers_columns(cells: Sequence[str], numbers: Sequence[int]) -> bool:
    """Bare letters may be the names of zones, so letters count only in brackets."""
    own = [cell.strip() for cell, _ in {number: (cell, number) for cell, number in zip(cells, numbers, strict=True)}.values()]
    return len(own) >= 2 and all(own) and only_labels(own) and all(not cell.isalpha() for cell in own)


def shaped(table: Seen) -> tuple[Seen, tuple[int, ...]]:
    """The table without rows that are none (column numbers, headings printed again, notes), and which of its old rows were kept."""
    heads = table.heads
    while 0 < heads < min(len(table.rows) - 1, MOST_HEADS) and _stacked(table, heads):
        heads += 1
    said = [[parts(cell) for cell in line] for line in table.rows]
    gone: set[int] = set()
    after_heading = heads > 0
    r = 0
    while r < len(table.rows):
        if heads and r >= heads and said[r:r + heads] == said[:heads]:
            gone |= set(range(r, r + heads))
            r, after_heading = r + heads, True
            continue
        numbers = _numbers_columns(table.rows[r], table.groups[r])
        if numbers and (r < heads or (after_heading and r - 1 in {heads - 1, *gone})):
            gone.add(r)
        elif r >= heads:
            after_heading = False
        r += 1
    notes = []
    for r in reversed(range(heads, len(table.rows))):
        text = {cell.strip() for cell in table.rows[r]} - {""}
        if len(text) != 1 or not NOTE.match(next(iter(text))):
            break
        gone.add(r)
        notes.insert(0, next(iter(text)))
    kept = tuple(r for r in range(len(table.rows)) if r not in gone)
    if not kept:
        return table, tuple(range(len(table.rows)))
    return replace(table, rows=tuple(table.rows[r] for r in kept), group=tuple(table.groups[r] for r in kept), heads=sum(r < heads for r in kept),
                   notes=tuple(dict.fromkeys((*table.notes, *notes)))), kept
