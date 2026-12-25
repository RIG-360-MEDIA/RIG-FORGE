"""A checked table as a grid: which lines are headings, what stands above each cell, which places are one merged cell, and which rows only name the rows under them."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from ..answer.measures import _DITTO

BLANK = re.compile(r"[\W_]*")
TWO_NUMBERS = re.compile(r"\W*(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)]\s*(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)]\W*", re.I)


@dataclass(frozen=True)
class Table:
    piece: int
    title: str
    only_for: str
    unit: str
    intro: str
    notes: tuple[str, ...]
    heads: int
    rows: tuple[tuple[str, ...], ...]
    group: tuple[tuple[int, ...], ...]
    heading: str = ""  # the headings of the page above it
    lead: str = ""  # the sentence above it
    chain: int = 0  # the first piece of a table that goes on over several pages
    above: str = ""  # the last row that only names the rows under it, when it stands on the page before
    paper: str = ""

    @classmethod
    def from_look(cls, piece: int, look: Mapping[str, Any], **more: Any) -> Table:
        cells = look["cells"]
        return cls(piece, look["title"], look["only_for"], look["unit"], look["intro"], tuple(look["notes"]), cells["heads"], tuple(map(tuple, cells["rows"])),
                   tuple(map(tuple, cells["group"])), chain=look.get("part_of") or piece, **more)

    @property
    def width(self) -> int:
        return len(self.rows[0]) if self.rows else 0

    @property
    def body(self) -> range:
        return range(self.heads, len(self.rows))

    def heading_lines(self, column: int) -> list[str]:
        """The headings over a column from the top down, a merged one once."""
        out: list[str] = []
        last = None
        for r in range(self.heads):
            if self.group[r][column] != last and self.rows[r][column].strip():
                out.append(" ".join(self.rows[r][column].split()))
            last = self.group[r][column]
        return list(dict.fromkeys(out))

    def top(self, column: int) -> str:
        return " / ".join(self.heading_lines(column))

    @property
    def around(self) -> str:
        """What stands over the whole table."""
        return "\n".join(filter(None, (self.title, self.only_for, self.unit, self.intro)))

    def names_rows(self, row: int) -> str:
        """The words of a row that is no case of its own but the heading of the rows under it: "A. Homes" over the whole width, or alone in its first cells."""
        cells, groups = self.rows[row], self.group[row]
        filled = [cell for cell in cells if not BLANK.fullmatch(cell)]
        if len(cells) < 2 or not filled:
            return ""
        whole = len(set(groups)) == 1 or len(set(map(str.strip, cells))) == 1
        first = len(cells) > 2 and not any(not BLANK.fullmatch(cell) for cell in cells[2:]) and not any(re.search(r"\d", cell) for cell in cells[1:2])
        return " ".join(dict.fromkeys(" ".join(filled).split("\n"))) if first and not whole else " ".join(filled[0].split()) if whole else ""

    def meant(self) -> tuple[tuple[str, ...], ...]:
        """Every cell as it is meant: a "-do-" stands for the cell above it, wherever that has words of its own."""
        rows = [list(line) for line in self.rows]
        for r in range(self.heads + 1, len(rows)):
            rows[r] = [rows[r - 1][c] if cell.strip() and _DITTO.fullmatch(cell.strip()) else cell for c, cell in enumerate(rows[r])]
        return tuple(map(tuple, rows))

    def one_cell(self, row: int, columns: Sequence[int]) -> bool:
        return len({self.group[row][c] for c in columns}) < len(set(columns))


@dataclass(frozen=True)
class Gap:
    """A place that seems to hold a wanted figure and gave none."""

    piece: int
    why: str
    row: int | None = None
    col: int | None = None
    type: str | None = None
    printed: str = ""
    about: tuple[str, ...] = ()  # every wanted figure that may stand there
    cases: tuple[Mapping[str, Any], ...] = ()  # for whom it may be a rule (doubt.py). None: for anybody


@dataclass(frozen=True)
class Read:
    """What came out of one table or passage."""

    entries: list[Any] = field(default_factory=list)
    gaps: list[Gap] = field(default_factory=list)
    empty: list[Any] = field(default_factory=list)  # cases of the table for which its cell gives no figure: they are no hole in its steps
