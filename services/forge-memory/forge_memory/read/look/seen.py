"""A table as one reader saw it, and the one small door every reader has."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from .words import Word

Box = tuple[float, float, float, float]  # share of the page, from the top left: left, top, right, bottom
Rows = tuple[tuple[str, ...], ...]


@dataclass(frozen=True)
class Seen:
    """rows: every row has the same number of cells; a merged cell stands in each place it covers. The first `heads` rows are headings."""

    reader: str
    page: int
    rows: Rows
    heads: int = 0
    title: str = ""
    only_for: str = ""
    unit: str = ""
    notes: tuple[str, ...] = ()
    goes_on: bool = False  # it began on the page before
    box: Box | None = None
    group: tuple[tuple[int, ...], ...] = ()  # group[r][c] is the number of the printed cell; without it every place is a cell of its own
    unsure: tuple[tuple[int, int], ...] = ()  # cells at a page turn that may belong to the row before
    doubt: str = ""  # what is not certain about the table as a whole
    intro: str = ""  # a sentence that leads to the table, but is not its title

    @property
    def body(self) -> Rows:
        return self.rows[self.heads:]

    @property
    def groups(self) -> tuple[tuple[int, ...], ...]:
        return self.group or tuple(tuple(r * self.width + c for c in range(self.width)) for r in range(len(self.rows)))

    @property
    def width(self) -> int:
        return len(self.rows[0]) if self.rows else 0


@dataclass(frozen=True)
class Sheet:
    """One page to look at. picture: PNG or JPEG. boxes: where the first reader found tables. words: the page's own, or those of the scan reader."""

    file: str  # fingerprint of the paper
    page: int
    picture: bytes
    boxes: tuple[Box, ...] = ()
    words: tuple[Word, ...] = ()


class Reader(Protocol):
    name: str

    def read(self, sheet: Sheet) -> Sequence[Seen]:
        """Every table on the page. An error is raised, never hidden: no answer must not look like an empty page."""
        ...
