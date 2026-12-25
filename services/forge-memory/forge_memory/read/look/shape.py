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
VALUE = re.compile(r"^\W*\d[\d.,]*\s*(?:%|m\.?|mt?rs?\.?|met(?:er|re)s?|sq\.? ?m\S*(?: ?m\S*)?|ft\.?|cm\.?|मी\S*|वर्ग ?मी\S*)?\W*$", re.I)
YEAR = re.compile(r"^(?:19|20)\d\d(?: ?- ?\d\d(?:\d\d)?)?$")
UNIT = re.compile(r"^\W*(?:in )?(?:rs\.?|₹|%|m|mt?rs?|met(?:er|re)s?|sq\.? ?m\S*(?: ?m\S*)?|nos?\.?)\W*$", re.I)
NOTE = re.compile(r"^\W*(?:notes?|n\.?b|foot ?notes?|explanation|टिप्पणी|नोट|स्पष्टीकरण)\b\W", re.I)


def _bare(cell: str) -> bool:
    """A figure, alone or with its unit: a value and never a heading, unless it is a year."""
    return bool(VALUE.match(cell.strip())) and not YEAR.match(cell.strip())


def _stacked(table: Seen, r: int) -> bool:
    """Row r still belongs to the headings: it stands below a wide heading that is not divided yet, or only says the units."""
    above, own, said = table.groups[r - 1], table.groups[r], [cell.strip() for cell in table.rows[r]]
    if len(set(own)) == 1 or any(_bare(cell) for cell in said):
        return False
    corner = not said[0] or own[0] in {line[0] for line in table.groups[:r]} or not any(line[0].strip() for line in table.rows[:r])
    if not corner:
        return False
    if all(not cell or UNIT.match(cell) for cell in said[1:]) and any(said[1:]):
        return True
    wide = [number for number in dict.fromkeys(above) if 1 < above.count(number) < table.width]
    return any(LETTERS.search(said[c]) for number in wide for c in range(table.width) if above[c] == number and own[c] != number)


def _numbers_columns(cells: Sequence[str], numbers: Sequence[int]) -> bool:
    """Bare letters may be the names of zones, so letters count only in brackets."""
    own = [cell.strip() for cell, _ in {number: (cell, number) for cell, number in zip(cells, numbers, strict=True)}.values()]
    return len(own) >= 2 and all(own) and only_labels(own) and all(not cell.isalpha() for cell in own)


def _right_heads(table: Seen) -> tuple[int, set[int]]:
    """How many rows are headings, and which of them are none. A first row with values is no heading. Blank headings over one line that goes
    across the whole table give way to that line."""
    heads = table.heads
    if heads == 1 and any(_bare(cell) for cell in table.rows[0][1:]):
        return 0, set()
    if heads and len(table.rows) > heads + 1 and not any(cell.strip() for line in table.rows[:heads] for cell in line):
        line = {cell.strip() for cell in table.rows[heads]}
        if table.width > 1 and len(line) == 1 and line != {""}:
            return heads + 1, set(range(heads))
    title = parts(table.title)
    if heads > 1 and len(set(table.groups[0])) == 1 and title and set(parts(table.rows[0][0])) <= set(title):
        return heads, {0}
    return heads, set()


def shaped(table: Seen) -> tuple[Seen, tuple[int, ...]]:
    """The table without rows that are none (column numbers, headings printed again, notes), and which of its old rows were kept."""
    heads, gone = _right_heads(table)
    while 0 < heads < min(len(table.rows) - 1, MOST_HEADS) and _stacked(table, heads):
        heads += 1
    said = [[parts(cell) for cell in line] for line in table.rows]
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
