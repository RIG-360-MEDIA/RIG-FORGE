"""The halves of a table that runs over several pages, put together again."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace

from .seen import Seen
from .words import parts


def _said(line: Sequence[str]) -> list[list[str]]:
    return [parts(cell) for cell in line]


def own_rows(first: Seen, table: Seen) -> int:
    """How many rows at the top of a later page only repeat the headings."""
    again = [_said(line) for line in first.rows[:first.heads]]
    if again and [_said(line) for line in table.rows[:len(again)]] == again:
        return len(again)
    return 0


def _figures(rows: Sequence[Sequence[str]]) -> bool:
    """A row with figures at the top of a page is no heading, even when the reader took it for one."""
    return any(text[0].isdigit() for line in rows for cell in line for text in parts(cell))


def joined(halves: Sequence[Seen]) -> Seen | None:
    """halves: in the order of the pages. None when they do not fit: other columns, or a later one with headings of its own."""
    first, *rest = halves
    rows, groups, notes = list(first.rows), list(first.groups), list(first.notes)
    for half in rest:
        if half.width != first.width:
            return None
        drop = own_rows(first, half)
        if half.heads and not drop and first.heads and not _figures(half.rows[:half.heads]):
            return None
        most = max(n for line in groups for n in line) + 1
        rows += half.rows[drop:]
        groups += [tuple(n + most for n in line) for line in half.groups[drop:]]
        notes += half.notes
    return replace(first, rows=tuple(rows), group=tuple(groups), notes=tuple(dict.fromkeys(notes)), box=first.box if not rest else None)


def heads_in_one(table: Seen) -> tuple[str, ...]:
    """ "Persons > Male": stacked headings from top to bottom, each said once."""
    return tuple(" > ".join(dict.fromkeys(line[c].strip() for line in table.rows[:table.heads] if line[c].strip())) for c in range(table.width))
