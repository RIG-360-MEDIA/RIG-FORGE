"""Which of the tables a reader saw on a page is the stored one."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence

from .proof import tokens_of
from .seen import Seen
from .words import Box, Word, parts, within


def _likeness(a: Counter[str], b: Counter[str]) -> float:
    return 2 * sum((a & b).values()) / max(1, sum(a.values()) + sum(b.values()))


def _bag(table: Seen) -> Counter[str]:
    cells = {number: cell for line, numbers in zip(table.rows, table.groups, strict=True) for cell, number in zip(line, numbers, strict=True)}
    return Counter(text for cell in cells.values() for text in parts(cell))


def best_of(tables: Sequence[Seen], box: Box, sources: Sequence[Sequence[Word]], stored: str = "", floor: float = 0.35) -> Seen | None:
    """The words inside the frame of the stored table decide, or its stored words when the page gives none. None when nothing is like it."""
    inside = [Counter(t.text for t in tokens_of(within(words, box))) for words in sources]
    bags = [bag for bag in (*inside, Counter(parts(stored))) if sum(bag.values()) >= 3]
    scored = [(max((_likeness(_bag(table), bag) for bag in bags), default=0.0), -n, table) for n, table in enumerate(tables)]
    if not scored:
        return None
    score, _, table = max(scored, key=lambda one: one[:2])
    return table if score >= floor or (len(tables) == 1 and score >= floor / 2) else None
