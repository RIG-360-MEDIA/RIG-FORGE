"""What belongs to a passage and stands somewhere else: the table it names, and the clauses that name it (law/0026)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date
from typing import TYPE_CHECKING

import psycopg

from .found import Ask, Hit

if TYPE_CHECKING:
    from .find import Finder

AT_ONCE, OF_EACH = 40, 4  # pieces that may be asked about at once, and passages of one kind that come back for each


@dataclass(frozen=True)
class Came:
    """One passage that belongs to another one. names: the first one points at it. named_by: it points at the first one."""

    for_piece: int
    way: str  # names | named_by
    said: str  # how the paper calls it: "table 7"
    hit: Hit | None  # None: it is not in the library, or not open for this person, place and day
    several: bool = False  # the number stands more than once in the paper: which one is meant is not known


def came_along(finder: Finder, seal: str, ids: Sequence[int], ask: Ask) -> list[Came]:
    """An older library without these links gives nothing."""
    ids = list(dict.fromkeys(ids))[:AT_ONCE]
    if not ids:
        return []
    try:
        rows = finder.con.execute("SELECT for_piece, piece_id, way, said, several FROM comes_along(%s, %s, %s)", (seal, ids, OF_EACH)).fetchall()
    except psycopg.errors.UndefinedFunction:
        return []
    day = date.fromisoformat(ask.day) if ask.day else date.today()
    found = finder.open(seal, [row[1] for row in rows if row[1]], replace(ask, strict=False), day) if any(row[1] for row in rows) else {}
    return [Came(piece, way, said, found.get(other) if other else None, several) for piece, other, way, said, several in rows]
