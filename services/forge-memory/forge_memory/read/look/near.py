"""Which cell of a table a place on the page belongs to."""

from __future__ import annotations

from collections.abc import Iterable
from statistics import median

from .seen import Seen
from .words import Box

Extent = tuple[float, float]


def middles(table: Seen, places: dict[int, Box], down: bool) -> dict[int, float]:
    """Where each row (or column) of the table lies on the page, from its cells that stand in it alone."""
    groups, out = table.groups, {}
    lines = groups if down else tuple(zip(*groups, strict=True))
    count = {number: sum(number in line for line in lines) for number in places}
    for at, line in enumerate(lines):
        found = [(places[n][1] + places[n][3] if down else places[n][0] + places[n][2]) / 2 for n in dict.fromkeys(line) if n in places and count[n] == 1]
        if found:
            out[at] = median(found)
    return out


def extents(table: Seen, places: dict[int, Box], down: bool) -> dict[int, Extent]:
    """From where to where each row (or column) reaches."""
    groups = table.groups
    lines = groups if down else tuple(zip(*groups, strict=True))
    count = {number: sum(number in line for line in lines) for number in places}
    out: dict[int, Extent] = {}
    side = 1 if down else 0
    for at, line in enumerate(lines):
        found = [places[n] for n in dict.fromkeys(line) if n in places and count[n] == 1]
        if found:
            out[at] = min(box[side] for box in found), max(box[side + 2] for box in found)
    return out


def _nearest(reach: dict[int, Extent], x: float) -> int | None:
    return min(reach, key=lambda at: (max(reach[at][0] - x, x - reach[at][1], 0.0), abs(sum(reach[at]) / 2 - x)), default=None)


def cells_at(table: Seen, places: dict[int, Box], boxes: Iterable[Box]) -> set[tuple[int, int]]:
    """The cell that lies nearest to each box, blank ones too."""
    rows, columns = extents(table, places, True), extents(table, places, False)
    out = set()
    for box in boxes:
        r, c = _nearest(rows, (box[1] + box[3]) / 2), _nearest(columns, (box[0] + box[2]) / 2)
        if r is not None and c is not None:
            out.add((r, c))
    return out


def outside(table: Seen, places: dict[int, Box], boxes: Iterable[Box], slack: float = 0.004) -> int:
    """How many of the boxes stand beyond all rows or all columns of the table: there it may have a row or a column that was overlooked."""
    ways = [(1, list(extents(table, places, True).values())), (0, list(extents(table, places, False).values()))]
    return sum(any(not any(low - slack <= (box[side] + box[side + 2]) / 2 <= high + slack for low, high in reach) for side, reach in ways) for box in boxes)
