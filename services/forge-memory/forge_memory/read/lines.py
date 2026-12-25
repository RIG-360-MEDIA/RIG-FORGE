"""The drawn lines of a table say which cells belong together. A figure that stands once beside four rows counts for all four,
and a table that goes on over the page keeps its headings. The layout reader often leaves such cells empty.

Nothing is read again here: the words stay as they were read, they are only put into every row that the lines give them to.
When lines and words do not fit together exactly, the table stays as it was."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace

import numpy as np

DPI = 150
DARK = 150  # of 255
RUN = 36  # a line is at least this many dots long; letters are shorter
NEAR = 6  # two lines closer than this are one line
DRAWN = 0.8  # this share of a cell's side must be there for the side to count as drawn; a tall letter in a low row covers less


@dataclass(frozen=True)
class Grid:
    """rows x columns; group[r][c] is the number of the drawn cell. open_top: columns where the table comes from the page before."""

    xs: tuple[float, ...]
    ys: tuple[float, ...]
    group: tuple[tuple[int, ...], ...]
    open_top: tuple[bool, ...]

    @property
    def size(self) -> tuple[int, int]:
        return len(self.group), len(self.group[0])

    def without(self, rows: set[int]) -> Grid:
        """The grid as if these rows had never been printed."""
        return replace(self, group=tuple(line for r, line in enumerate(self.group) if r not in rows))


def _long_runs(dark: np.ndarray, run: int) -> np.ndarray:
    """Only the dots that lie in a dark stretch of at least this length, along the last axis."""
    if dark.shape[1] < run:
        return np.zeros_like(dark)
    total = np.pad(np.cumsum(dark, axis=1, dtype=np.int32), ((0, 0), (1, 0)))
    starts = (total[:, run:] - total[:, :-run]) >= 0.95 * run
    marks = np.zeros((dark.shape[0], dark.shape[1] + 1), np.int32)
    marks[:, :starts.shape[1]] += starts
    marks[:, run:run + starts.shape[1]] -= starts
    return (np.cumsum(marks, axis=1)[:, :-1] > 0) & dark


def _places(mask: np.ndarray, least: int) -> list[int]:
    """Where lines lie: the middle of every group of dot rows that hold enough of a line."""
    groups: list[list[int]] = []
    for at in np.flatnonzero(mask.sum(axis=1) >= least):
        if groups and at - groups[-1][-1] <= NEAR:
            groups[-1].append(int(at))
        else:
            groups.append([int(at)])
    return [(group[0] + group[-1]) // 2 for group in groups]


def _drawn(mask: np.ndarray, at: int, start: int, end: int) -> bool:
    band = mask[max(0, at - NEAR):at + NEAR + 1, start + 4:max(start + 5, end - 4)]
    return band.size > 0 and float(band.any(axis=0).mean()) >= DRAWN


def grid_of(page: np.ndarray, box: tuple[float, float, float, float]) -> Grid | None:
    """page: grey picture. box: left, top, right, bottom in dots. None when the table is not drawn with lines."""
    left, top, right, bottom = (int(v) for v in box)
    margin = 14
    cut = page[max(0, top - margin):bottom + margin, max(0, left - margin):right + margin] < DARK
    if min(cut.shape) < 2 * RUN:
        return None
    flat, tall = _long_runs(cut, RUN), _long_runs(cut.T, RUN // 2)
    ys, xs = _places(flat, max(RUN, cut.shape[1] // 25)), _places(tall, max(RUN // 2, cut.shape[0] // 25))
    while True:  # a line that is no side of any cell is an underline or a speck
        keep_y = [y for y in ys if any(_drawn(flat, y, a, b) for a, b in zip(xs, xs[1:], strict=False))]
        keep_x = [x for x in xs if any(_drawn(tall, x, a, b) for a, b in zip(keep_y, keep_y[1:], strict=False))]
        if keep_y == ys and keep_x == xs:
            break
        ys, xs = keep_y, keep_x
    rows, columns = len(ys) - 1, len(xs) - 1
    if rows < 2 or columns < 2:
        return None
    first = list(range(rows * columns))

    def root(cell: int) -> int:
        while first[cell] != cell:
            cell = first[cell]
        return cell

    for r in range(rows):
        for c in range(columns):
            here = r * columns + c
            if c + 1 < columns and not _drawn(tall, xs[c + 1], ys[r], ys[r + 1]):
                first[root(here + 1)] = root(here)
            if r + 1 < rows and not _drawn(flat, ys[r + 1], xs[c], xs[c + 1]):
                first[root(here + columns)] = root(here)
    group = tuple(tuple(root(r * columns + c) for c in range(columns)) for r in range(rows))
    cells: dict[int, list[tuple[int, int]]] = {}
    for r, line in enumerate(group):
        for c, number in enumerate(line):
            cells.setdefault(number, []).append((r, c))
    for spots in cells.values():  # a cell that is no rectangle means that a line was missed
        height, width = (len({spot[side] for spot in spots}) for side in (0, 1))
        if height * width != len(spots):
            return None
    return Grid(tuple(float(x + max(0, left - margin)) for x in xs), tuple(float(y + max(0, top - margin)) for y in ys), group, tuple(not _drawn(flat, ys[0], a, b) for a, b in zip(xs, xs[1:], strict=False)))


Rows = list[list[str]]


def fill(rows: Rows, grid: Grid) -> Rows | None:
    """Every row gets the text of the drawn cells it lies in. None when lines and words do not fit together."""
    if not rows or grid.size != (len(rows), len(rows[0])) or any(len(row) != len(rows[0]) for row in rows):
        return None
    texts: dict[int, set[str]] = {}
    for line, row in zip(grid.group, rows, strict=True):
        for number, text in zip(line, row, strict=True):
            texts.setdefault(number, set()).update({text.strip()} - {""})
    if any(len(found) > 1 for found in texts.values()):
        return None
    return [[next(iter(texts[number]), "") for number in line] for line in grid.group]


def goes_on(before: Grid, after: Grid) -> bool:
    """The table at the top of a page is the rest of the one before: the same columns at the same places."""
    return len(before.xs) == len(after.xs) and all(abs(a - b) <= 2.5 * NEAR for a, b in zip(before.xs, after.xs, strict=True))


def join(before: Rows, first: Grid, after: Rows, second: Grid) -> tuple[Rows, Rows]:
    """A cell that is cut by the end of the page is one cell: both halves get the whole text."""
    before, after = [list(row) for row in before], [list(row) for row in after]
    for c, is_open in enumerate(second.open_top):
        if not is_open or first.group[-1].count(first.group[-1][c]) > 1 or second.group[0].count(second.group[0][c]) > 1:
            continue
        whole = " ".join(dict.fromkeys(text for text in (before[-1][c], after[0][c]) if text))
        for rows, grid, edge in ((before, first, -1), (after, second, 0)):
            number = grid.group[edge][c]
            for r, line in enumerate(grid.group):
                for k, n in enumerate(line):
                    if n == number:
                        rows[r][k] = whole
    return before, after


def cells_of(body: str) -> tuple[str, int, Rows]:
    """A saved table: the words above it, how many rows are headings, and all rows."""
    above, rows, headings = [], [], 0
    for line in body.split("\n"):
        if not line.startswith("|"):
            if rows:
                return "", 0, []  # words below or between the rows: not a plain table
            above.append(line)
        elif set(line) <= set("|- :") and "---" in line:
            headings = len(rows)
        else:
            rows.append([cell.strip() for cell in line.strip()[1:-1].split("|")])
    if headings == 1 and all(re.fullmatch(r"Column \d+", cell) for cell in rows[0]):  # made up by code for a table without headings
        headings, rows = 0, rows[1:]
    return "\n".join(above), headings, rows


def written(above: str, headings: Sequence[Sequence[str]], rows: Sequence[Sequence[str]]) -> str:
    def line(cells: Sequence[str]) -> str:
        return "| " + " | ".join(cells) + " |"

    head = [line(row) for row in headings] or [line([f"Column {n + 1}" for n in range(len(rows[0]))])]
    return "\n".join([above, *head, "|" + "---|" * len((rows or headings)[0]), *(line(row) for row in rows)])
