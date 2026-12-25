"""After the words and the lines have spoken: rows that are one, rows outside the frame, and blanks nobody can explain."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import replace

from ..lines import Grid
from .judge import Verdict
from .near import extents, middles
from .seen import Seen
from .words import Box, Word, hull

NARROWEST = 0.015  # share of the page: two lines closer than this are a double line, no column
OUTSIDE = 0.004  # share of the page a row may lie outside the frame


def _at(edges: tuple[float, ...], x: float) -> int | None:
    return next((n for n, (a, b) in enumerate(zip(edges, edges[1:], strict=False)) if a <= x < b), None)


def _spots(spots: Iterable[tuple[int, int]], where: Mapping[int, int]) -> tuple[tuple[int, int], ...]:
    return tuple(sorted({(where[r], c) for r, c in spots if r in where}))


def moved(verdict: Verdict, table: Seen, where: Mapping[int, int]) -> Verdict:
    """The same verdict for the table with other rows. where: old row -> new row; rows that are gone are not in it."""
    return replace(verdict, table=table, doubts=_spots(verdict.doubts, where), squeezed=_spots(verdict.squeezed, where), spread=_spots(verdict.spread, where), blank=_spots(verdict.blank, where), beside=_spots(verdict.beside, where),
                   crossed=tuple(sorted({(where[a], where[b]) for a, b in verdict.crossed if a in where and b in where and where[a] != where[b]})))


def _only(verdict: Verdict, kept: list[int]) -> Verdict:
    table = verdict.table
    fresh = replace(table, rows=tuple(table.rows[r] for r in kept), group=tuple(table.groups[r] for r in kept), heads=sum(r < table.heads for r in kept))
    return moved(verdict, fresh, {old: new for new, old in enumerate(kept)})


def _one_list(table: Seen, grid: Grid) -> bool:
    """A drawn row below the headings, in which only one column goes on and the reader gave one merged cell in each of the others."""
    body = table.groups[table.heads:]
    return len(grid.ys) == 3 and table.heads == 1 and table.width > 1 and grid.size[1] == table.width and len(body) > 1 and sum(len({line[c] for line in body}) > 1 for c in range(table.width)) == 1


def folded(verdict: Verdict, grid: Grid | None) -> Verdict:
    """Lines inside one drawn row are one row when only one column goes on, or when the reader itself gave them one merged cell."""
    table, places = verdict.table, dict(verdict.places)
    if grid is None or not places or len(grid.ys) < 4 and not _one_list(table, grid):
        return verdict
    down = middles(table, places, True)
    rows, groups, where = [], [], {}
    for r, line in enumerate(table.rows):
        said = [c for c, cell in enumerate(line) if cell.strip() and (r == 0 or table.groups[r][c] != table.groups[r - 1][c])]
        if r > table.heads and r in down and r - 1 in down and said and rows and all(rows[-1][c].strip() for c in said):
            above, own = _at(grid.ys, down[r - 1]), _at(grid.ys, down[r])
            shared = any(line[c].strip() and table.groups[r][c] == table.groups[r - 1][c] for c in range(table.width))
            if above is not None and above == own and (len(said) == 1 or shared):
                for c in said:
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
    """Blank cells that may belong to a cell above or below. Only a drawn box of its own without a word in it proves a blank."""
    table, places = verdict.table, dict(verdict.places)
    empty = [(r, c) for r in range(table.heads, len(table.rows)) for c in range(table.width) if not table.rows[r][c].strip()]
    spoken_columns = {c for c in range(table.width) if any(line[c].strip() for line in table.rows[table.heads:])}
    empty = [spot for spot in empty if spot[1] in spoken_columns]  # a column without a word has nothing that could reach down
    if grid is None or not empty:
        return set(empty)
    down, across = middles(table, places, True), middles(table, places, False)
    spoken = {grid.group[y][x] for box in places.values() if (y := _at(grid.ys, (box[1] + box[3]) / 2)) is not None and (x := _at(grid.xs, (box[0] + box[2]) / 2)) is not None}

    def own_box(r: int, c: int) -> bool:
        y = _at(grid.ys, down[r]) if r in down else None
        x = _at(grid.xs, across[c]) if c in across else c if grid.size[1] == table.width else None  # a column without a word is known by its number
        return y is not None and x is not None and grid.group[y][x] not in spoken

    return {(r, c) for r, c in empty if not own_box(r, c)}


def one_box(verdict: Verdict, grid: Grid | None) -> set[tuple[int, int]]:
    """Cells side by side that the reader made out of one drawn box. Only when the lines part the columns elsewhere in the table."""
    table, places = verdict.table, dict(verdict.places)
    if grid is None or grid.size[1] < table.width:
        return set()
    drawn = {number: grid.group[y][x] for number, box in places.items()
             if (y := _at(grid.ys, (box[1] + box[3]) / 2)) is not None and (x := _at(grid.xs, (box[0] + box[2]) / 2)) is not None}
    out = set()
    for r in range(table.heads, len(table.rows)):
        line = table.groups[r]
        for c, number in enumerate(line):
            if any(other != number and other in drawn and drawn[other] == drawn.get(number) for other in line):
                out.add((r, c))
    return out


def _no_word_in(x: int, grid: Grid, places: dict[int, Box], drawn: dict[int, int]) -> bool:
    """No cell reaches into this column with its words, but for those whose drawn box does so too."""
    left, right = grid.xs[x], grid.xs[x + 1]
    wide = {line[x] for line in grid.group}
    return all(drawn.get(number) in wide or min(right, box[2]) - max(left, box[0]) <= 0.1 * (right - left) for number, box in places.items())


def with_blank_columns(verdict: Verdict, grid: Grid | None) -> Verdict:
    """The lines show columns in which no word stands. Readers leave them out or not as it comes; the page has them."""
    table, places = verdict.table, dict(verdict.places)
    if grid is None or not places or grid.size[1] <= table.width:
        return verdict
    down, across = middles(table, places, True), middles(table, places, False)
    if len(across) < table.width or len(down) < len(table.rows):
        return verdict
    drawn = {number: grid.group[y][x] for number, box in places.items()
             if (y := _at(grid.ys, (box[1] + box[3]) / 2)) is not None and (x := _at(grid.xs, (box[0] + box[2]) / 2)) is not None}
    taken = [_at(grid.xs, across[c]) for c in range(table.width)]
    if None in taken or len(set(taken)) < table.width or taken != sorted(taken):
        return verdict
    rows_at = [_at(grid.ys, down[r]) for r in range(len(table.rows))]
    empty = [x for x in range(grid.size[1]) if x not in taken and grid.xs[x + 1] - grid.xs[x] > NARROWEST
             and all(y is not None and (grid.group[y][x] in drawn.values() or grid.group[y][x] not in {grid.group[y][t] for t in taken}) for y in rows_at)]
    empty = [x for x in empty if _no_word_in(x, grid, places, drawn) and 2 * sum(grid.group[y][x] not in drawn.values() for y in rows_at[table.heads:]) > len(rows_at) - table.heads]
    if not empty:
        return verdict
    owner = {cell: number for number, cell in drawn.items()}
    words = {number: cell for line, numbers in zip(table.rows, table.groups, strict=True) for cell, number in zip(line, numbers, strict=True)}
    order = sorted([*((x, c) for c, x in enumerate(taken)), *((x, None) for x in empty)], key=lambda one: one[0])
    fresh = max(n for line in table.groups for n in line) + 1
    rows, groups = [], []
    for r, y in enumerate(rows_at):
        line, numbers = [], []
        for x, c in order:
            number = table.groups[r][c] if c is not None else owner.get(grid.group[y][x], -1)
            if c is None and number not in table.groups[r]:
                number, fresh = fresh, fresh + 1
            numbers.append(number)
            line.append(table.rows[r][c] if c is not None else words.get(number, ""))
        rows.append(tuple(line))
        groups.append(tuple(numbers))
    new = {c: n for n, (_, c) in enumerate(order) if c is not None}

    def shifted(spots: Iterable[tuple[int, int]]) -> tuple[tuple[int, int], ...]:
        return tuple((r, new[c]) for r, c in spots)

    return replace(verdict, table=replace(table, rows=tuple(rows), group=tuple(groups)), doubts=shifted(verdict.doubts), squeezed=shifted(verdict.squeezed),
                   spread=shifted(verdict.spread), blank=shifted(verdict.blank), beside=shifted(verdict.beside))


def filled_blanks(verdict: Verdict, grid: Grid | None, sources: Sequence[Sequence[Word]]) -> set[tuple[int, int]]:
    """Blank cells in whose box the page has something: a figure in any source, or a word in two of them (or in the only one)."""
    table, places = verdict.table, dict(verdict.places)
    empty = [(r, c) for r in range(table.heads, len(table.rows)) for c in range(table.width) if not table.rows[r][c].strip()]
    if not empty or not places:
        return set()
    rows, columns = extents(table, places, True), extents(table, places, False)
    down, across = middles(table, places, True), middles(table, places, False)
    out = set()
    for r, c in empty:
        y = _at(grid.ys, down[r]) if grid and r in down else None
        x = _at(grid.xs, across[c]) if grid and c in across else None
        if y is not None and x is not None:
            cell = [(i, j) for i, line in enumerate(grid.group) for j, n in enumerate(line) if n == grid.group[y][x]]
            box = (grid.xs[min(j for _, j in cell)], grid.ys[min(i for i, _ in cell)], grid.xs[max(j for _, j in cell) + 1], grid.ys[max(i for i, _ in cell) + 1])
        elif r in rows and c in columns:
            box = (columns[c][0], rows[r][0], columns[c][1], rows[r][1])
        else:
            continue
        inside = [[word for word in words if box[0] < (word.box[0] + word.box[2]) / 2 < box[2] and box[1] < (word.box[1] + word.box[3]) / 2 < box[3]
                   and not any(_inside(word.box, place) for place in places.values())] for words in sources]
        if any(ch.isdigit() for words in inside for word in words for ch in word.text) or sum(any(any(ch.isalpha() for ch in word.text) for word in words) for words in inside) >= min(2, len(sources)):
            out.add((r, c))
    return out


def _inside(box: Box, place: Box) -> bool:
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return place[0] - 0.002 <= x <= place[2] + 0.002 and place[1] - 0.002 <= y <= place[3] + 0.002


def uncrossed(verdict: Verdict, grid: Grid | None) -> Verdict:
    """Two rows whose words stand crooked to each other are still two rows when a drawn line parts them."""
    if grid is None or not verdict.crossed:
        return verdict
    table, places = verdict.table, dict(verdict.places)

    def drawn(r: int) -> set[int | None]:
        return {_at(grid.ys, (places[n][1] + places[n][3]) / 2) for n in set(table.groups[r]) if n in places and sum(n in line for line in table.groups) == 1}

    def parted(a: int, b: int) -> bool:
        above, below = drawn(a), drawn(b)
        return len(above) == len(below) == 1 and None not in above | below and above != below
    return replace(verdict, crossed=tuple((a, b) for a, b in verdict.crossed if not parted(a, b)))
