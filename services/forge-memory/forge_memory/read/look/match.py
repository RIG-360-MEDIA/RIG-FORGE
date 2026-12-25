"""Which of the tables a reader saw on a page is the stored one."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence

from .join import joined
from .proof import tokens_of
from .seen import Seen
from .words import Box, Word, parts, within

FLOOR = 0.5  # below this it is another table, or a reading so poor that it is of no use
PIECES = 4  # a table read in more pieces than this is not put together
BETTER = 0.05  # so much more like the stored one must several pieces be than the best single one


def _likeness(a: Counter[str], b: Counter[str]) -> float:
    """Of the smaller one, how much is in the other, weighed with the usual likeness: a table may run on outside the frame."""
    both = sum((a & b).values())
    small, all_ = min(sum(a.values()), sum(b.values())), sum(a.values()) + sum(b.values())
    return (both / small + 2 * both / all_) / 2 if small else 0.0


def _alike(a: Counter[str], b: Counter[str]) -> float:
    """The weaker of words and figures: tables of one paper often differ in their figures only."""
    said = _likeness(a, b)
    figures = [Counter({text: n for text, n in bag.items() if text[0].isdigit()}) for bag in (a, b)]
    return min(said, _likeness(*figures)) if min(sum(bag.values()) for bag in figures) >= 3 else said


def _bag(table: Seen) -> Counter[str]:
    cells = {number: cell for line, numbers in zip(table.rows, table.groups, strict=True) for cell, number in zip(line, numbers, strict=True)}
    return Counter(text for cell in cells.values() for text in parts(cell))


def _in_pieces(tables: Sequence[Seen]) -> list[Seen]:
    out = []
    for first in range(len(tables)):
        for last in range(first + 2, min(len(tables), first + PIECES) + 1):
            whole = joined(tables[first:last])
            if whole is None:
                break
            out.append(whole)
    return out


def best_of(tables: Sequence[Seen], box: Box, sources: Sequence[Sequence[Word]], stored: str = "", floor: float = FLOOR) -> Seen | None:
    """The words inside the frame of the stored table and its stored words decide together. None when nothing is like it."""
    inside = [Counter(t.text for t in tokens_of(within(words, box))) for words in sources]
    bags = [bag for bag in (*inside, Counter(parts(stored))) if sum(bag.values()) >= 3]

    def score(table: Seen) -> float:
        own = _bag(table)
        return max((_alike(own, bag) for bag in bags), default=0.0)

    def best(some: Sequence[Seen]) -> tuple[float, Seen | None]:
        scored = [(score(table), -n) for n, table in enumerate(some)]
        top = max(scored, default=(0.0, 0))
        return top[0], some[-top[1]] if scored else None

    (one, table), (many, whole) = best(tables), best(_in_pieces(tables))
    if many > one + BETTER:
        one, table = many, whole
    return table if one >= floor else None
