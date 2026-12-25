"""Ready figures at the chat's door. A library without them, or an older one, simply has none."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import psycopg


@dataclass(frozen=True)
class ReadyFigure:
    id: int
    type: str
    label: str
    num: Decimal
    unit: str
    printed: str
    value: Decimal
    direction: str
    per: Decimal | None
    per_what: str
    conditions: Mapping[str, Mapping[str, Any]]
    piece: int  # where the figure is printed
    run_piece: int  # where its case is printed; another piece when a later paper changed only the figure
    row: int | None
    col: int | None
    row_words: str
    col_words: str
    page: int
    clause: str | None
    place: int
    state: str
    changed_by: Sequence[int]


class FigureShelf:
    def __init__(self, con: Any) -> None:
        self.con = con

    def _rows(self, query: str, values: tuple[Any, ...]) -> list[tuple[Any, ...]]:
        try:
            with self.con.transaction():
                return self.con.execute(query, values).fetchall()
        except psycopg.errors.UndefinedFunction:
            return []

    def ready(self, seal: str, place: int, types: Sequence[str]) -> list[ReadyFigure]:
        """All that may count in this place. Which case they are for is held against the question by the program (answer/ready.py)."""
        return [ReadyFigure(*row) for row in self._rows(
            "SELECT id, type, label, num, unit, printed, value, direction, per, per_what, conditions, piece, run_piece, row_no, col_no, row_words, col_words, page, clause, place, state, changed_by "
            "FROM ready_figures(%s, %s, %s)", (seal, place, list(types)))]

    def stand(self, seal: str, facts: Sequence[int]) -> set[int]:
        """Those that still stand on their ground right now."""
        return {one for row in self._rows("SELECT figures_stand(%s, %s)", (seal, list(facts))) for one in row[0]} if facts else set()
