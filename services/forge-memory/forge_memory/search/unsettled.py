"""What nobody has settled yet about the papers behind an answer (law 0029). A library without that list says nothing."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING

import psycopg

if TYPE_CHECKING:
    from .find import Finder

MOST = 2


def open_points(finder: Finder, seal: str, files: Sequence[str], place: int) -> list[str]:
    """The ready sentences, only the weighty ones: a small doubt under every answer would soon be read by nobody. Without papers: which rules of the state are missing."""
    try:
        rows = finder.con.execute("SELECT weight, means FROM open_points_for(%s, %s, %s, %s)", (seal, list(files)[:60], place, MOST + 1)).fetchall()
    except psycopg.errors.UndefinedFunction:
        return []
    return [means for weight, means in rows if weight == "high"][:MOST]
