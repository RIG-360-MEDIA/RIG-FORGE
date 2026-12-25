"""What counts in the end. Two readings that say the same are good. Different ones get a third look. What is still different is shown as a
picture only and goes on the list of doubtful tables, with the cells and the reason by name. A figure is never guessed."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence, Sized
from dataclasses import dataclass, replace

from .contents import LISTED, NONE, contents
from .judge import Verdict
from .running import running
from .seen import Seen
from .words import parts

GOOD, DIFFERS, PICTURE_ONLY = "good", "differs", "picture only"
NO_TABLE = "no table"  # running text that the first reader took for a table; its words are read as text
FEW = 0.2  # share of the cells with figures that may be open in a table that is still used
PAGE = "words of the page"


@dataclass(frozen=True)
class Decision:
    """open: cells that must not be used, first place of a merged one. readers: who agree. why: in plain words, for the list."""

    state: str
    table: Seen | None
    open: tuple[tuple[int, int], ...] = ()
    readers: tuple[str, ...] = ()
    why: str = ""


def _figures(cell: str) -> list[str]:
    return [text for text in parts(cell) if text[0].isdigit()]


def _path(worth: list[list[float]]) -> list[tuple[int, int]]:
    """The pairs, in order on both sides, that are worth most together."""
    high, wide = len(worth), len(worth[0]) if worth else 0
    best = [[0.0] * (wide + 1) for _ in range(high + 1)]
    for i in range(high):
        for j in range(wide):
            best[i + 1][j + 1] = max(best[i][j + 1], best[i + 1][j], best[i][j] + worth[i][j])
    out, i, j = [], high, wide
    while i and j:
        if best[i][j] == best[i - 1][j]:
            i -= 1
        elif best[i][j] == best[i][j - 1]:
            j -= 1
        else:
            out.append((i - 1, j - 1))
            i, j = i - 1, j - 1
    return out[::-1]


def _pairs(a: Sequence[Sequence[str]], b: Sequence[Sequence[str]]) -> list[tuple[int, int]]:
    left, right = ([Counter(text for cell in line for text in parts(cell)) for line in lines] for lines in (a, b))
    return _path([[2 * sum((x & y).values()) / max(1, sum(x.values()) + sum(y.values())) for y in right] for x in left])


def _laid(a: Seen, b: Seen) -> list[tuple[tuple[int, int], tuple[int, int]]]:
    """Cells of the two readings that are the same place of the table."""
    if not a.rows or not b.rows:
        return []
    columns = [(c, c) for c in range(a.width)] if a.width == b.width else _pairs(list(zip(*a.rows, strict=True)), list(zip(*b.rows, strict=True)))
    return [((r, c), (s, d)) for r, s in _pairs(a.rows, b.rows) for c, d in columns]


def confirmed(table: Seen, other: Seen) -> set[tuple[int, int]]:
    """Cells of the table whose figures the other reading has in the same place."""
    return {at for at, there in _laid(table, other) if (own := _figures(table.rows[at[0]][at[1]])) and own == _figures(other.rows[there[0]][there[1]])}


def against(table: Seen, other: Seen) -> set[tuple[int, int]]:
    """Cells where both readings have figures, but not the same ones. With other columns only whole rows can be compared."""
    if table.width != other.width:
        def of_row(line: Sequence[str]) -> Counter[str]:
            return Counter(text for cell in dict.fromkeys(line) for text in _figures(cell))
        return {(r, c) for r, s in _pairs(table.rows, other.rows) if of_row(table.rows[r]) != of_row(other.rows[s])
                for c in range(table.width) if (own := _figures(table.rows[r][c])) and Counter(own) - of_row(other.rows[s])}
    return {at for at, there in _laid(table, other)
            if (own := _figures(table.rows[at[0]][at[1]])) and (said := _figures(other.rows[there[0]][there[1]])) and own != said}


def _agreed(table: Seen, other: Seen) -> tuple[set[tuple[int, int]], set[tuple[int, int]]]:
    """Cells that a second pair of eyes reads letter by letter the same in the same place, and cells with other figures there. An empty cell is never proved like this:
    two readers overlook the same merged cell too often."""
    if table.width != other.width or len(table.rows) != len(other.rows):
        return set(), set()
    cells = [(at, table.rows[at[0]][at[1]], other.rows[there[0]][there[1]]) for at, there in _laid(table, other)]
    return ({at for at, own, said in cells if parts(own) and parts(own) == parts(said)},
            {at for at, own, said in cells if at[0] >= table.heads and _figures(own) != _figures(said)})


def _words(verdict: Verdict, cells: Sized, crossed: Sequence[tuple[int, int]]) -> str:
    said = []
    if cells:
        said.append(f"{len(cells)} cells differ or are not proved")
    if verdict.lost:
        said.append("the page has figures that are in no cell: " + ", ".join(verdict.lost[:12]))
    if crossed:
        said.append("rows lie in each other: " + ", ".join(f"{a + 1} and {b + 1}" for a, b in crossed[:6]))
    if verdict.text_lost:
        said.append("words of the page are in no cell")
    return "; ".join(said)


def _one(verdict: Verdict, stored: Verdict | None, eyes: Seen | None = None) -> Decision:
    table = verdict.table
    same = confirmed(table, stored.table) if stored else set()
    other = against(table, stored.table) if stored and stored.sure else set()
    spread = {spot for spot in verdict.spread if _figures(table.rows[spot[0]][spot[1]])}
    still = {spot for spot in {*verdict.doubts, *spread} if not all(place in same for place in places_of(table, spot))}
    still |= {_first(table, spot) for spot in other}
    alike, unlike = _agreed(table, eyes) if eyes else (set(), set())
    misread = {spot for spot in verdict.beside if spot in alike and spot in verdict.doubts}  # the page words have another figure in this very cell: they are the ones that err
    explained = bool(misread) and misread == set(verdict.beside) and len(verdict.lost) <= 2 * len(misread)
    lost, beside = ((), set()) if explained else (verdict.lost, set(verdict.beside))
    still = {spot for spot in still if not all(place in alike for place in places_of(table, spot))} | {_first(table, spot) for spot in unlike}
    rows_same = len({r for r, _ in same}) >= 0.9 * max(1, sum(any(_figures(cell) for cell in line) for line in table.rows))
    crossed = () if rows_same else verdict.crossed
    figures = {table.groups[r][c] for r, line in enumerate(table.rows) for c, cell in enumerate(line) if _figures(cell)}
    many = len(still) > FEW * len(figures) and len(still) > 1
    readers = tuple(dict.fromkeys((table.reader, *((stored.table.reader,) if stored and same and not other else ()), *((eyes.reader,) if eyes and alike and not unlike else ()), *((PAGE,) if verdict.proved else ()))))
    why = _words(replace(verdict, lost=lost), still, crossed)
    open_cells = tuple(sorted({*still, *beside, *verdict.blank}))
    if lost or crossed or verdict.text_lost or not figures and not verdict.proved or many:
        return Decision(PICTURE_ONLY, table, open_cells, (), why or "read by one reader only, and its words are not on the page")
    if table.width == 1:
        return Decision(DIFFERS, table, open_cells, readers, "; ".join(filter(None, (why, "only one column with words was read"))))
    if not table.heads and table.width > 1 and len(set(table.groups[0])) == 1:
        return Decision(DIFFERS, table, open_cells, readers, "; ".join(filter(None, (why, "the first line across the table may be its heading"))))
    if table.heads >= len(table.rows):
        return Decision(DIFFERS, table, open_cells, readers, "; ".join(filter(None, (why, "only headings were read"))))
    if contents(table):
        return Decision(DIFFERS, table, open_cells, readers, LISTED)
    if table.doubt:
        return Decision(DIFFERS, table, open_cells, readers, "; ".join(filter(None, (why, table.doubt))))
    if not open_cells and len(readers) > 1:
        return Decision(GOOD, table, (), readers, "")
    return Decision(DIFFERS, table, open_cells, readers, why or ("some cells are open" if open_cells else "read by one reader only, and not all of its words are on the page"))


def places_of(table: Seen, spot: tuple[int, int]) -> list[tuple[int, int]]:
    number = table.groups[spot[0]][spot[1]]
    return [(r, c) for r, line in enumerate(table.groups) for c, n in enumerate(line) if n == number]


def _first(table: Seen, spot: tuple[int, int]) -> tuple[int, int]:
    return places_of(table, spot)[0]


def decide(seen: Verdict | None, stored: Verdict | None, *, third: Verdict | None = None, none: bool = False, eyes: Seen | None = None) -> Decision:
    """seen: the reading from the picture, judged. stored: the first reading, judged. third: one more look, judged. none: the second reader says that this page has no table.
    eyes: another reader with eyes, who never saw the first readings; it settles single cells."""
    if none and stored and running(stored.table):
        return Decision(NO_TABLE, None, (), (), "running text, no table")
    looks = [_one(verdict, stored, eyes) for verdict in (seen, third) if verdict and verdict.table.rows]
    if any(contents(verdict.table) == NONE for verdict in (seen, third) if verdict):
        return Decision(NO_TABLE, None, (), (), "a list of contents")
    good = next((one for one in looks if one.state == GOOD), None)
    if good:
        return good
    if stored and stored.sure and looks and all(one.state == PICTURE_ONLY for one in looks):  # the page bears out the first reader: only where the other one differs stays open
        table, agreed = stored.table, set.intersection(*(confirmed(stored.table, one.table) for one in looks if one.table))
        figures = {(r, c) for r, line in enumerate(table.rows) for c, cell in enumerate(line) if _figures(cell)}
        if figures and all(one.table and one.table.width == table.width for one in looks) and len(agreed) >= (1 - FEW) * len(figures):
            return Decision(DIFFERS, table, tuple(sorted({_first(table, spot) for spot in figures - agreed} | set(stored.blank))), (table.reader, PAGE), "the readers differ in some cells")
    if looks:
        return min(looks, key=lambda one: (one.state != DIFFERS, len(one.open)))
    if stored and stored.table.rows:  # no second reader saw it: what the first one has is kept, with every doubt of its own
        alone = _one(stored, None)
        return replace(alone, state=PICTURE_ONLY if alone.state == PICTURE_ONLY else DIFFERS, why="; ".join(filter(None, ("no second reader saw this table", alone.why))))
    return Decision(PICTURE_ONLY, None, (), (), "no reader saw this table")
