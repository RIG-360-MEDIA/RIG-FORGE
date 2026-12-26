"""One stored table from the answers of its readers to the decision: matched, judged by the words, settled by the lines, decided, and its halves joined."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any

from ..lines import Grid
from .boxes import whole_boxes
from .contents import LISTED
from .decide import DIFFERS, GOOD, NO_TABLE, PICTURE_ONLY, Decision, decide, places_of
from .join import heads_in_one, together
from .judge import Verdict
from .match import best_of
from .names import with_group_names
from .reach import grid_on, picture_of, reach
from .seen import Seen
from .settle import (
    blanks,
    filled_blanks,
    folded,
    framed,
    moved,
    one_box,
    uncrossed,
    with_blank_columns,
)
from .shape import CUT, cut_row, shaped
from .sources import PageWords, judged
from .title import titled
from .words import Box, Word, parts

STRANGE = 0.3  # share of the words found
SMALL = "it could only be read from a small picture"
ORDER = (NO_TABLE, GOOD, DIFFERS, PICTURE_ONLY)


def settled(verdict: Verdict, grid: Grid | None, sources: Sequence[Sequence[Word]] = (), grey: Any = None, *, typed: bool = True) -> Verdict:
    """What the lines, the frame and the headings say about a judged table."""
    verdict, two = whole_boxes(uncrossed(reach(verdict, grid, sources, grey), grid), grid, grey, typed=typed)
    verdict = replace(verdict, beside=tuple(sorted({*verdict.beside, *two})))
    verdict = framed(folded(with_blank_columns(verdict, grid), grid))
    table, kept = shaped(verdict.table)
    verdict = moved(verdict, table, {old: new for new, old in enumerate(kept)})
    return replace(verdict, blank=tuple(sorted(blanks(verdict, grid))), beside=tuple(sorted({*verdict.beside, *one_box(verdict, grid), *filled_blanks(verdict, grid, sources)})))


def elsewhere(verdict: Verdict) -> bool:
    """Hardly a word or a figure of the table stands in this place of the page: it is another table with like words."""
    cells = {number for line, numbers in zip(verdict.table.rows, verdict.table.groups, strict=True) for cell, number in zip(line, numbers, strict=True) if any(text[0].isdigit() for text in parts(cell))}
    return verdict.words_found < STRANGE and len(verdict.doubts) >= max(2, len(cells) / 2)


@dataclass
class Page:
    """One page with a stored table on it. box: frame of the stored piece, in shares of the page from its upper left corner."""

    words: PageWords
    sheet: Any
    box: Box
    body: str = ""
    _grey: Any = None

    def judge(self, table: Seen) -> Verdict:
        verdict = judged(replace(table, box=self.box), self.words)
        if self._grey is None:
            self._grey = picture_of(self.sheet)
        places = [box for _, box in verdict.places]
        grid = grid_on(self._grey, places, self.box)
        top = min((box[1] for box in places), default=self.box[1])
        if grid and grid.ys[0] < top:  # words in the middle of a high heading stand far below the upper line
            top = grid.ys[0]
        return settled(replace(verdict, table=titled(verdict.table, self.words.typed_words(), top)), grid, self.words.so_far(), self._grey, typed=not self.words.scanned)

    def find(self, tables: Sequence[Seen]) -> Seen | None:
        first = next(self.words.ways(), None)
        found = best_of(tables, self.box, [first] if first else [], self.body) if tables else None
        return found or (best_of(tables, self.box, list(self.words.ways()), self.body) if tables else None)

    def decide(self, tables: Sequence[Seen], stored: Seen | None, third: Sequence[Seen] = (), *, none: bool = False, eyes: Sequence[Seen] = ()) -> Decision:
        """tables: all that the second reader saw on this page. third: what one more look saw. none: the second reader said that there is no table on it."""
        looks = [self.judge(found) if (found := self.find(some)) else None for some in (tables, third)]
        seen, again = (verdict if verdict and not elsewhere(verdict) else None for verdict in looks)
        return decide(seen, self.judge(stored) if stored else None, third=again, none=none and not tables, eyes=self.find(eyes) if eyes else None)


def finished(pages: Sequence[Decision]) -> Decision:
    """The decisions of the pages of one table as one."""
    if len(pages) == 1:
        one = pages[0]
        if one.state == GOOD and one.table and one.table.goes_on and cut_row(one.table, one.table.heads):
            return replace(one, state=DIFFERS, why=CUT)
        return one
    if all(one.state == NO_TABLE for one in pages):
        return pages[0]
    if any(one.state == NO_TABLE for one in pages) and all(one.state == NO_TABLE or one.why == LISTED for one in pages):
        return next(one for one in pages if one.state == NO_TABLE)
    halves = [one.table for one in pages if one.table]
    if not halves:
        return Decision(PICTURE_ONLY, None, (), (), "no reader saw this table")
    fit = together(halves) if len(halves) == len(pages) else None
    why = "; ".join(dict.fromkeys(one.why for one in pages if one.why))
    if fit is None:
        first = next(one for one in pages if one.table)
        return Decision(PICTURE_ONLY, first.table, first.open, (), "; ".join(filter(None, ("the halves on the pages do not fit together", why))))
    whole, where = fit
    spots = {(rows[r], c) for one, rows in zip(pages, where, strict=True) for r, c in one.open if r in rows and (not whole.rows[rows[r]][c].strip() or one.table and one.table.rows[r][c].strip())}
    spots |= set(whole.unsure)
    state = max((one.state for one in pages), key=ORDER.index)
    readers = tuple(name for name in pages[0].readers if all(name in one.readers for one in pages))
    if state == GOOD and spots:
        state, why = DIFFERS, "cells at the page turn are open"
    if whole.doubt and whole.doubt not in why:
        state, why = max(state, DIFFERS, key=ORDER.index), "; ".join(filter(None, (why, whole.doubt)))
    return Decision(state, whole, tuple(sorted(spots)), readers, why)


def smaller(got: Decision) -> Decision:
    """Only a small picture could be read to its end: this is worth a look, but it is never certain."""
    if got.state == NO_TABLE:
        return got
    return replace(got, state=DIFFERS if got.state == GOOD else got.state, why="; ".join(filter(None, (got.why, SMALL))))


def for_ruler(name: str, got: Decision) -> dict[str, Any]:
    """The form in which tables are compared with what was written down from the picture."""
    out: dict[str, Any] = {"t": name, "title": "", "only_for": "", "unit": "", "heads": [], "rows": [], "notes": [], "unreadable": [], "not_a_table": got.state == NO_TABLE,
                           "state": got.state, "readers": list(got.readers), "table_doubt": "" if got.state != PICTURE_ONLY else f"{got.state}: {got.why}"}
    if got.table is None:
        return out
    table = with_group_names(got.table)
    cells = sorted({place for spot in got.open for place in places_of(table, spot) if place[0] >= table.heads})
    return out | {"title": table.title, "only_for": table.only_for, "unit": table.unit, "notes": list(table.notes),
                  "heads": [list(heads_in_one(table)) if table.heads else [""] * table.width], "rows": [list(line) for line in table.rows[table.heads:]],
                  "unreadable": [f"row {r - table.heads + 1} column {c + 1}" for r, c in cells]}
