"""One drawn box beside several rows is one cell, and counts for each of them, even when the reader cut its words at the lines beside it."""

from __future__ import annotations

import re
from dataclasses import replace
from typing import Any

from ..lines import Grid
from .judge import Verdict
from .near import middles
from .settle import _at
from .trace import traced
from .words import hull

BARE = re.compile(r"^\W*\d[\d.,/ ]*\W*(?:m|mm|cm|km|ft|sq\.? ?m|मी\.?|%)?\W*$", re.I)


def whole_boxes(verdict: Verdict, grid: Grid | None, grey: Any = None, *, typed: bool = True) -> tuple[Verdict, set[tuple[int, int]]]:
    """The table with such cells made whole, and the cells that may be two values in one box: there the lines and the words speak against each other.
    grey: the page as a picture. typed: False for a scan, whose lines are never certain enough to put cells together."""
    table, places = verdict.table, dict(verdict.places)
    if grid is None or not places:
        return verdict, set()
    down = middles(table, places, True)
    at = {r: _at(grid.ys, y) for r, y in down.items()}
    rows, groups = [list(line) for line in table.rows], [list(line) for line in table.groups]
    open_cells: set[tuple[int, int]] = set()
    for c in range(table.width):
        boxes: dict[int, list[int]] = {}  # drawn box -> numbers of the reader's cells in it, from the top
        for r in range(table.heads, len(rows)):
            number = groups[r][c]
            box = places.get(number)
            y, x = (_at(grid.ys, (box[1] + box[3]) / 2), _at(grid.xs, (box[0] + box[2]) / 2)) if box else (None, None)
            if y is not None and x is not None and number not in boxes.setdefault(grid.group[y][x], []):
                boxes[grid.group[y][x]].append(number)
        for drawn, numbers in boxes.items():
            if len(numbers) < 2:
                continue
            spots = [r for r in range(table.heads, len(rows)) if at.get(r) is not None and any(drawn == cell for cell in grid.group[at[r]]) and (groups[r][c] in numbers or not rows[r][c].strip())]
            own = [r for r in spots if groups[r][c] in numbers]
            if len(own) < 2 or len({at[r] for r in own}) < len(own):  # no line parts these rows anywhere
                continue
            low = sorted(box[3] - box[1] for box in places.values())[len(places) // 4]  # one line of words
            if all(places[number][3] - places[number][1] < 1.6 * low for number in numbers):  # each line beside its own row
                continue
            x = [n for n in range(grid.size[1]) if grid.group[at[own[0]]][n] == drawn]
            if grey is not None and all(traced(grey, grid.xs[min(x)], grid.xs[max(x) + 1], grid.ys[at[r]]) for r in own[1:]):
                continue
            said = [next(rows[r][c] for r in own if groups[r][c] == number) for number in numbers if any(groups[r][c] == number for r in own)]
            if not typed or any(BARE.match(text) for text in said):
                open_cells |= {(r, c) for r in own}
                continue
            text = " ".join(filter(None, said))
            places[numbers[0]] = hull([places[number] for number in numbers])
            for number in numbers[1:]:
                places.pop(number)
            for r in spots:
                rows[r][c], groups[r][c] = text, numbers[0]
    if rows == [list(line) for line in table.rows]:
        return verdict, open_cells
    return replace(verdict, table=replace(table, rows=tuple(map(tuple, rows)), group=tuple(map(tuple, groups))), places=tuple(places.items())), open_cells
