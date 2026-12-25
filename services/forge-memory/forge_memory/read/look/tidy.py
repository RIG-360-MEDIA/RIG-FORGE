"""Readers write the same table in different ways: a merged cell once or in every place, a column too many at the edge. Here they are made alike."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace

from .seen import Seen
from .words import parts


def without_empty(table: Seen) -> Seen:
    """Columns that hold nothing of their own, and rows without a word, are not part of a table."""
    if not table.rows:
        return table
    groups = table.groups
    across = {}
    for line in groups:
        for c, number in enumerate(line):
            across.setdefault(number, set()).add(c)
    columns = [c for c in range(table.width) if any(line[c].strip() and len(across[groups[r][c]]) == 1 for r, line in enumerate(table.rows))]
    rows = [r for r, line in enumerate(table.rows) if any(cell.strip() for cell in line)]
    if all(r < table.heads for r in rows):  # a blank form: its empty rows are all it has
        rows = list(range(len(table.rows)))
    if not columns or not rows or (len(columns) == table.width and len(rows) == len(table.rows)):
        return table
    return replace(table, rows=tuple(tuple(table.rows[r][c] for c in columns) for r in rows), heads=sum(r < table.heads for r in rows),
                   group=tuple(tuple(groups[r][c] for c in columns) for r in rows))


def merged(table: Seen, printed: Callable[[tuple[str, ...]], int]) -> Seen:
    """Cells side by side or one below the other with the same words, which the page prints only once, are one merged cell."""
    groups = [list(line) for line in table.groups]
    said = [[tuple(parts(cell)) for cell in line] for line in table.rows]
    done: set[tuple[int, int]] = set()
    for r in range(len(said)):
        for c in range(table.width):
            text = said[r][c]
            if (r, c) in done or not text:
                continue
            right, low = c + 1, r + 1
            while right < table.width and said[r][right] == text:
                right += 1
            while low < len(said) and all(said[low][x] == text for x in range(c, right)) and (low < table.heads) == (r < table.heads):
                low += 1
            spots = [(y, x) for y in range(r, low) for x in range(c, right)]
            done.update(spots)
            if len({groups[y][x] for y, x in spots}) > 1 and printed(text) == 1:
                for y, x in spots:
                    groups[y][x] = groups[r][c]
    return replace(table, group=tuple(map(tuple, groups)))
