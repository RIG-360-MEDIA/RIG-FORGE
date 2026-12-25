"""How far a merged cell reaches. The words of a page tell where a figure stands, only the drawn lines tell for which rows it counts."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from typing import Any

from ..lines import DPI, Grid, grid_of
from .judge import Verdict
from .near import middles
from .words import Box

MARGIN = 0.012  # share of the page around the words of a table


def grid_on(picture: Any, places: Sequence[Box], frame: Box | None) -> Grid | None:
    """The drawn lines of a table in shares of the page. picture: grey, drawn with DPI dots."""
    boxes = [*places, *([frame] if frame else [])]
    if not boxes:
        return None
    height, width = picture.shape[:2]
    left, top, right, bottom = min(b[0] for b in boxes) - MARGIN, min(b[1] for b in boxes) - MARGIN, max(b[2] for b in boxes) + MARGIN, max(b[3] for b in boxes) + MARGIN
    grid = grid_of(picture, (max(0, left) * width, max(0, top) * height, min(1, right) * width, min(1, bottom) * height))
    return replace(grid, xs=tuple(x / width for x in grid.xs), ys=tuple(y / height for y in grid.ys)) if grid else None


def picture_of(sheet: Any) -> Any:
    grey = sheet.render(scale=DPI / 72, grayscale=True).to_numpy()
    return grey[:, :, 0] if grey.ndim == 3 else grey


def _at(edges: Sequence[float], x: float) -> int | None:
    return next((n for n, (a, b) in enumerate(zip(edges, edges[1:], strict=False)) if a <= x < b), None)


def _inside(grid: Grid, cell: int, box: Box) -> bool:
    spots = [(r, c) for r, line in enumerate(grid.group) for c, number in enumerate(line) if number == cell]
    rows, columns = [r for r, _ in spots], [c for _, c in spots]
    return grid.xs[min(columns)] - MARGIN <= box[0] and box[2] <= grid.xs[max(columns) + 1] + MARGIN and grid.ys[min(rows)] - MARGIN <= box[1] and box[3] <= grid.ys[max(rows) + 1] + MARGIN


def reach(verdict: Verdict, grid: Grid | None) -> Verdict:
    """Each cell gets the rows and columns of its drawn cell. A drawn cell that holds several cells of one column of the table says nothing:
    there the rows are not parted by lines. What the lines do not settle stays in spread."""
    if grid is None or not verdict.places:
        return verdict
    table, places = verdict.table, dict(verdict.places)
    groups = table.groups
    down, across = middles(table, places, True), middles(table, places, False)
    corner = {number: (r, c) for r in reversed(range(len(groups))) for c in reversed(range(table.width)) for number in (groups[r][c],)}
    drawn: dict[int, int] = {}  # cell of the table -> drawn cell
    for number, box in places.items():
        r, c = _at(grid.ys, (box[1] + box[3]) / 2), _at(grid.xs, (box[0] + box[2]) / 2)
        if r is not None and c is not None:
            drawn[number] = grid.group[r][c]
    alone = {cell for cell in drawn.values() if sum(other == cell for other in drawn.values()) == 1}
    rows, new = [list(line) for line in table.rows], [list(line) for line in groups]
    settled: set[int] = set()
    fresh = max(n for line in groups for n in line) + 1
    for number, cell in drawn.items():
        if cell not in alone:
            continue
        spots = {(r, c) for r, y in down.items() for c, x in across.items() if (a := _at(grid.ys, y)) is not None and (b := _at(grid.xs, x)) is not None and grid.group[a][b] == cell}
        old = {(r, c) for r in range(len(groups)) for c in range(table.width) if groups[r][c] == number}
        unknown = {(r, c) for r, c in old if r not in down or c not in across}  # a row that holds nothing of its own can not be laid on the page
        own_rows = sorted({_at(grid.ys, down[r]) for r, _ in spots})
        parted = all(any(x != y for x, y in zip(grid.group[a], grid.group[b], strict=True)) for a, b in zip(own_rows, own_rows[1:], strict=False)) and len(own_rows) == len({r for r, _ in spots})
        if not spots or unknown or not parted or any(rows[r][c].strip() and groups[r][c] != number for r, c in spots):
            continue
        text = table.rows[corner[number][0]][corner[number][1]]
        for r, c in old - spots if corner[number][0] >= table.heads else ():  # the lines of a scanned heading are often broken: a heading is never cut back
            rows[r][c], new[r][c] = "", fresh
            fresh += 1
        for r, c in spots:
            rows[r][c], new[r][c] = text, number
        settled.add(number)
    whole = {number for number, cell in drawn.items() if cell in alone and _inside(grid, cell, places[number])}
    fine = {spot for spot in verdict.squeezed if groups[spot[0]][spot[1]] in whole}  # one drawn box holds all these lines, and nothing else
    left = tuple(spot for spot in verdict.spread if groups[spot[0]][spot[1]] not in settled)
    return replace(verdict, table=replace(table, rows=tuple(map(tuple, rows)), group=tuple(map(tuple, new))), spread=left,
                   doubts=tuple(spot for spot in verdict.doubts if spot not in fine), squeezed=tuple(spot for spot in verdict.squeezed if spot not in fine))
