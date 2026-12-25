"""One table of one reader against everything that is known about the words of its page. What can not be proved is named cell by cell."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace

from .proof import AROUND, WORDS_FOUND, Proof, alike, lay
from .seen import Seen
from .words import Box, Word, within

SAME_PLACE = 0.012  # share of the page


@dataclass(frozen=True)
class Verdict:
    """table: as it was judged. doubts: cells (row, column) with a figure that no source has in that place, or that may hold several figures.
    lost: figures of the page that are in no cell. spread: cells said to count for several rows, which the words of a page can not prove."""

    table: Seen
    doubts: tuple[tuple[int, int], ...]
    lost: tuple[str, ...]
    crossed: tuple[tuple[int, int], ...]
    spread: tuple[tuple[int, int], ...]
    words_found: float
    text_lost: bool = False  # words of the page that are in no cell

    @property
    def proved(self) -> bool:
        return bool(self.table.rows) and not (self.doubts or self.lost or self.crossed or self.text_lost) and self.words_found >= WORDS_FOUND


def _near(a: Box, b: Box) -> bool:
    return abs(a[0] + a[2] - b[0] - b[2]) < 2 * SAME_PLACE and abs(a[1] + a[3] - b[1] - b[3]) < 2 * SAME_PLACE


def _lost(proofs: Sequence[Proof]) -> tuple[str, ...]:
    """A figure left out counts when every source has it there; a stamp or a speck is often seen by one reader only."""
    first, *others = proofs
    return tuple(text for text, box in first.lost_at if all(any(text == said and _near(box, there) for said, there in other.lost_at) for other in others))


def judge(table: Seen, sources: Sequence[Sequence[Word]]) -> Verdict:
    if table.box:
        left, top, right, bottom = table.box
        near: Sequence[Sequence[Word]] = [within(words, (left - AROUND, top - AROUND, right + AROUND, bottom + AROUND)) for words in sources]
    else:
        near = sources
    table = alike(table, [words for words in near if words])
    proofs = [lay(table, words) for words in near if words] or [lay(table, [])]
    good = next((one for one in proofs if one.good), None)
    if good:
        return Verdict(table, (), (), (), good.spread, good.words_found)
    if len(proofs) > 1:  # a source that has hardly any figure of the table in its place says nothing about it: a bad text layer behind a scan
        most = min(len(one.doubts) for one in proofs)
        proofs = [one for one in proofs if len(one.doubts) <= max(2 * most, 3)] or proofs
    doubts = set.intersection(*(set(one.doubts) for one in proofs)) | set.intersection(*(set(one.squeezed) for one in proofs))
    pressed = set.intersection(*(set(one.pressed) for one in proofs))
    doubts |= {(r, c) for c in pressed for r in range(table.heads, len(table.rows)) if table.rows[r][c].strip()}
    crossed = set.intersection(*(set(one.crossed) for one in proofs))
    return Verdict(table, tuple(sorted(doubts)), _lost(proofs), tuple(sorted(crossed)), proofs[0].spread, max(one.words_found for one in proofs),
                   all(one.text_lost for one in proofs))


def without_doubts(verdict: Verdict, mark: str = "[?]") -> Seen:
    """The table with a mark in the place of each doubt, for a reader who may only use what is sure."""
    marked = {verdict.table.groups[r][c] for r, c in verdict.doubts}
    rows = tuple(tuple(mark if number in marked else cell for cell, number in zip(line, numbers, strict=True))
                 for line, numbers in zip(verdict.table.rows, verdict.table.groups, strict=True))
    return replace(verdict.table, rows=rows)
