"""After the words and the lines have spoken: rows that are one, rows outside the frame, and blanks nobody can explain."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import replace

from ..lines import Grid
from .judge import Verdict
from .near import extents, middles
from .seen import Seen
from .words import hull, parts

OUTSIDE = 0.004  # share of the page a row may lie outside the frame
OFF_MIDDLE = 0.3  # share of a row: a cell further from the middle of its row seems to stand for several


def _at(edges: tuple[float, ...], x: float) -> int | None:
    return next((n for n, (a, b) in enumerate(zip(edges, edges[1:], strict=False)) if a <= x < b), None)


def _spots(spots: Iterable[tuple[int, int]], where: Mapping[int, int]) -> tuple[tuple[int, int], ...]:
    return tuple(sorted({(where[r], c) for r, c in spots if r in where}))


def moved(verdict: Verdict, table: Seen, where: Mapping[int, int]) -> Verdict:
    """The same verdict for the table with other rows. where: old row -> new row; rows that are gone are not in it."""
    return replace(verdict, table=table, doubts=_spots(verdict.doubts, where), spread=_spots(verdict.spread, where), blank=_spots(verdict.blank, where), beside=_spots(verdict.beside, where),
                   crossed=tuple(sorted({(where[a], where[b]) for a, b in verdict.crossed if a in where and b in where and where[a] != where[b]})))


def _only(verdict: Verdict, kept: list[int]) -> Verdict:
    table = verdict.table
    fresh = replace(table, rows=tuple(table.rows[r] for r in kept), group=tuple(table.groups[r] for r in kept), heads=sum(r < table.heads for r in kept))
    return moved(verdict, fresh, {old: new for new, old in enumerate(kept)})


def folded(verdict: Verdict, grid: Grid | None) -> Verdict:
    """A line that goes on in one column only, inside the drawn row of the line above, is a further line of that cell and no row."""
    table, places = verdict.table, dict(verdict.places)
    if grid is None or len(grid.ys) < 4 or not places:
        return verdict
    down = middles(table, places, True)
    rows, groups, where = [], [], {}
    for r, line in enumerate(table.rows):
        said = [c for c, cell in enumerate(line) if cell.strip() and (r == 0 or table.groups[r][c] != table.groups[r - 1][c])]
        if r > table.heads and r in down and r - 1 in down and len(said) == 1 and rows and rows[-1][said[0]].strip():
            above, own = _at(grid.ys, down[r - 1]), _at(grid.ys, down[r])
            if above is not None and above == own:
                c = said[0]
                rows[-1][c] = f"{rows[-1][c]} {line[c]}"
                where[r] = len(rows) - 1
                continue
        where[r] = len(rows)
        rows.append(list(line))
        groups.append(table.groups[r])
    if len(rows) == len(table.rows):
        return verdict
    fresh = moved(verdict, replace(table, rows=tuple(map(tuple, rows)), group=tuple(groups)), where)
    whole: dict[int, list] = {}
    for r, line in enumerate(table.groups):  # the cell now stands where all its lines stand
        for c, number in enumerate(line):
            if number in places:
                whole.setdefault(groups[where[r]][c], []).append(places[number])
    return replace(fresh, places=tuple((number, hull(boxes)) for number, boxes in whole.items()))


def framed(verdict: Verdict) -> Verdict:
    """Without the rows above and below the frame of the stored piece: they belong to its neighbours."""
    table = verdict.table
    if table.box is None:
        return verdict
    lies = {r: (a + b) / 2 for r, (a, b) in extents(table, dict(verdict.places), True).items()}
    inside = [r for r, y in lies.items() if table.box[1] - OUTSIDE <= y <= table.box[3] + OUTSIDE]
    if not inside:
        return verdict
    out = {r for r, y in lies.items() if (r < min(inside) and r >= table.heads and y < table.box[1]) or (r > max(inside) and y > table.box[3])}
    return _only(verdict, [r for r in range(len(table.rows)) if r not in out]) if out else verdict


def blanks(verdict: Verdict, grid: Grid | None) -> set[tuple[int, int]]:
    """Blank cells that may belong to a cell above or below: the lines put them into a cell with words, or there are no lines to tell."""
    table, places = verdict.table, dict(verdict.places)
    empty = [(r, c) for r in range(table.heads, len(table.rows)) for c in range(table.width) if not table.rows[r][c].strip()]
    if not empty or not places:
        return set()
    down, across = middles(table, places, True), middles(table, places, False)
    if grid is not None:
        spoken = {grid.group[y][x] for box in places.values() if (y := _at(grid.ys, (box[1] + box[3]) / 2)) is not None and (x := _at(grid.xs, (box[0] + box[2]) / 2)) is not None}
        return {(r, c) for r, c in empty if r in down and c in across and (y := _at(grid.ys, down[r])) is not None and (x := _at(grid.xs, across[c])) is not None and grid.group[y][x] in spoken}
    figures = [any(text[0].isdigit() for r in range(table.heads, len(table.rows)) for text in parts(table.rows[r][c])) for c in range(table.width)]
    names = next((c for c, has in enumerate(figures) if has and c), table.width)
    out = {(r, c) for r, c in empty if c < names and any(table.rows[y][c].strip() for y in range(table.heads, r))}
    gaps = [down[r + 1] - down[r] for r in down if r + 1 in down]
    height = min((gap for gap in gaps if gap > 0), default=0.0)
    for r, c in empty:
        for y in (r - 1, r + 1):
            if table.heads <= y < len(table.rows) and y in down and height and (box := places.get(table.groups[y][c])) and table.groups[y].count(table.groups[y][c]) == 1:
                if ((box[1] + box[3]) / 2 - down[y]) * (r - y) > OFF_MIDDLE * height:
                    out.add((r, c))
    return out
