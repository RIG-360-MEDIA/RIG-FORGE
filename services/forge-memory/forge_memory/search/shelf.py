"""Look through the library without searching: what we hold for a place, the headings of a paper, its pages, and exact words.
The words of a rule always come through the finder's own opening, so rights, place, day and standing are checked in one spot only."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING

from .found import Ask, Hit

if TYPE_CHECKING:
    from .find import Finder

MOST_PAGES = 4


@dataclass(frozen=True)
class Paper:
    number: int
    title: str
    of_place: str
    place: int
    role: str
    code: str  # latest, change, draft, replaced, not_sure ...
    words: str
    dated: date | None
    first: int
    last: int

    @property
    def counts(self) -> bool:
        return self.code in ("latest", "change")


@dataclass(frozen=True)
class Heading:
    page: int
    text: str
    clause: str | None


class Shelf:
    def __init__(self, finder: Finder) -> None:
        self.finder, self.con = finder, finder.con

    def papers(self, seal: str, place: int, day: str | None = None) -> list[Paper]:
        rows = self.con.execute("SELECT part, title, of_place, place, role, code, words, dated, first_page, last_page FROM list_papers(%s, %s, %s)",
                                (seal, place, _day(day)))
        return [Paper(*row) for row in rows]

    def contents(self, seal: str, paper: int) -> list[Heading]:
        return [Heading(*row) for row in self.con.execute("SELECT page, heading, clause FROM paper_contents(%s, %s)", (seal, paper))]

    def pages(self, seal: str, paper: int, first: int, last: int, place: int, day: str | None = None) -> list[Hit]:
        """At most a few pages at once, in the order of the paper. A draft or a replaced paper opens nothing."""
        ids = [row[0] for row in self.con.execute("SELECT piece_id FROM pieces_on(%s, %s, %s, %s)", (seal, paper, first, min(last, first + MOST_PAGES - 1)))]
        return self._opened(seal, ids, place, day)

    def words(self, seal: str, place: int, words: Sequence[str], day: str | None = None) -> list[Hit]:
        ids = [row[0] for row in self.con.execute("SELECT piece_id FROM pieces_with(%s, %s, %s, %s)", (seal, place, list(words), _day(day)))]
        return self._opened(seal, ids, place, day)

    def extent(self, seal: str, place: int, files: Sequence[str], day: str | None = None) -> list[Hit]:
        """The passages of these papers that say where they count."""
        ids = [row[0] for row in self.con.execute("SELECT piece_id FROM pieces_on_extent(%s, %s)", (seal, list(files)))]
        opened = self.finder.open(seal, ids, Ask("", place, day), _day(day))
        return [opened[i] for i in ids if i in opened]

    def _opened(self, seal: str, ids: Sequence[int], place: int, day: str | None) -> list[Hit]:
        """Like a search: a clause never comes without the later paper that changes it."""
        ask, on = Ask("", place, day), _day(day)
        opened = self.finder.open(seal, ids, ask, on)
        return self.finder.with_changes(seal, [opened[i] for i in ids if i in opened], ask, on)


def _day(day: str | None) -> date:
    return date.fromisoformat(day) if day else date.today()
