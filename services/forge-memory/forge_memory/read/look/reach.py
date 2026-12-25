"""How far a merged cell reaches. The words of a page tell where a figure stands, only the drawn lines tell for which rows it counts."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from typing import Any

from ..lines import DPI, Grid, grid_of
from .judge import Verdict
from .near import middles
from .seen import Seen
from .trace import traced
from .words import Box, Word, parts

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


def _headings(table: Seen, grid: Grid, places: dict[int, Box], sources: Sequence[Sequence[Word]]) -> dict[int, list[int | None]]:
    """A reader that leaves out how far a heading spans pushes all headings after it to the left, and the last column has none. When the drawn boxes
    of the row hold the words of the headings, each in one box, the lines say where they belong."""
    out: dict[int, list[int | None]] = {}
    body = replace(table, rows=table.body, group=table.groups[table.heads:], heads=0)
    if not body.rows:
        return out
    down = middles(table, places, True)
    columns = {c: _at(grid.xs, x) for c, x in middles(body, places, False).items()}
    if len(columns) < table.width or None in columns.values() or len(set(columns.values())) < table.width:
        return out
    first = min((y for r, middle in down.items() if r >= table.heads and (y := _at(grid.ys, middle)) is not None), default=0)
    for r in range(table.heads):
        line, y = table.groups[r], _at(grid.ys, down[r]) if r in down else None
        if y is None and table.heads == 1 == first:  # its words were not found in the wrong columns
            y = 0
        said = {number: tuple(sorted(parts(cell))) for cell, number in zip(table.rows[r], line, strict=True) if cell.strip()}
        if y is None or table.rows[r][-1].strip() and len(set(said.values())) == len(said):
            continue
        for words in sources:
            inside: dict[int, list[Word]] = {}
            for word in words:
                high, wide = _at(grid.ys, (word.box[1] + word.box[3]) / 2), _at(grid.xs, (word.box[0] + word.box[2]) / 2)
                if high is not None and wide is not None:
                    inside.setdefault(grid.group[high][wide], []).append(word)
            cells = {cell: tuple(sorted(part for word in found for part in parts(word.text))) for cell, found in inside.items() if cell in grid.group[y]}
            owner = {cell: number for cell, found in cells.items() for number, own in said.items() if found == own}
            placed = [owner.get(grid.group[y][columns[c]]) for c in range(table.width)]
            if len(owner) == len(set(said.values())) and set(owner.values()) <= set(placed) and placed != list(line):
                out[r] = placed
                break
    return out


def reach(verdict: Verdict, grid: Grid | None, sources: Sequence[Sequence[Word]] = (), grey: Any = None) -> Verdict:
    """Each cell gets the rows and columns of its drawn cell. A drawn cell that holds several cells of one column of the table says nothing:
    there the rows are not parted by lines. What the lines do not settle stays in spread."""
    if grid is None or not verdict.places:
        return verdict
    table = verdict.table
    groups = table.groups
    known = {number for line in groups for number in line}
    places = {number: box for number, box in verdict.places if number in known}  # of two headings with the same words one number may be gone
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
    head = _headings(table, grid, places, sources)
    if head:
        for r, line in head.items():
            for c, number in enumerate(line):
                rows[r][c], new[r][c] = ("", fresh + c) if number is None else (table.rows[corner[number][0]][corner[number][1]], number)
            fresh += table.width
        return reach(replace(verdict, table=replace(table, rows=tuple(map(tuple, rows)), group=tuple(map(tuple, new)))), grid, (), grey)
    for number, cell in drawn.items():
        if cell not in alone:
            continue
        spots = {(r, c) for r, y in down.items() for c, x in across.items() if (a := _at(grid.ys, y)) is not None and (b := _at(grid.xs, x)) is not None and grid.group[a][b] == cell}
        in_heads = corner[number][0] < table.heads
        spots = {(r, c) for r, c in spots if (r < table.heads) == in_heads}
        old = {(r, c) for r in range(len(groups)) for c in range(table.width) if groups[r][c] == number}
        unknown = {(r, c) for r, c in old if r not in down or c not in across}  # a row that holds nothing of its own can not be laid on the page
        own_rows = sorted({_at(grid.ys, down[r]) for r, _ in spots})
        parted = all(any(x != y for x, y in zip(grid.group[a], grid.group[b], strict=True)) for a, b in zip(own_rows, own_rows[1:], strict=False)) and len(own_rows) == len({r for r, _ in spots})
        if not spots or unknown or not parted or any(rows[r][c].strip() and groups[r][c] != number for r, c in spots):
            continue
        fresh_rows = sorted({r for r, _ in spots - old})
        if grey is not None and fresh_rows:
            x = [n for n in range(grid.size[1]) if grid.group[_at(grid.ys, down[fresh_rows[0]])][n] == cell]
            if any(traced(grey, grid.xs[min(x)], grid.xs[max(x) + 1], grid.ys[y]) for y in own_rows[1:]):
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
