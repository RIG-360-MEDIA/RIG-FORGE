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
MOST_AT_ONCE = 40  # passages in one question to comes_along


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


@dataclass(frozen=True)
class Along:
    """What a passage names ("as per Table 7"), or what names it."""
    for_piece: int
    piece: int | None  # None: the paper names it, but it was not found in the library. The answer must say so.
    way: str  # names | named_by
    said: str
    several: bool  # the number stands in more than one place; this is one of them
    other_paper: bool


@dataclass(frozen=True)
class Open:
    """Something nobody has settled about a rulebook. The sentence belongs under every answer from it."""
    file: str | None  # None: it concerns the state as a whole
    kind: str
    weight: str  # high | middle | low
    means: str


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

    def along(self, seal: str, ids: Sequence[int], most: int = 6) -> list[Along]:
        """What comes along with these passages, both ways, the nearest first. Only ids: open them like any other passage, so place, day and standing are checked."""
        out = []
        for start in range(0, len(ids), MOST_AT_ONCE):
            rows = self.con.execute("SELECT for_piece, piece_id, way, said, several, other_paper FROM comes_along(%s, %s, %s)", (seal, list(ids[start:start + MOST_AT_ONCE]), most))
            out += [Along(*row) for row in rows]
        return out

    def open_points(self, seal: str, files: Sequence[str], place: int, most: int = 3) -> list[Open]:
        """What is not settled about these papers, the weightiest first. Without papers: which rules of the state are known to be missing."""
        rows = self.con.execute("SELECT hash, kind, weight, means FROM open_points_for(%s, %s, %s, %s)", (seal, list(files)[:60], place, most))
        return [Open(*row) for row in rows]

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
