"""What is asked and what is found, as plain data."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any


@dataclass(frozen=True)
class Ask:
    question: str
    place: int | None
    day: str | None = None  # yyyy-mm-dd; empty means today
    also: tuple[str, ...] = ()  # the same question in other words or in the other language
    how_many: int = 12
    strict: bool = False  # the question names a town we hold no paper for: rules of other towns are left out


@dataclass(frozen=True)
class Hit:
    piece: int
    file: str
    page: int
    spots: list[dict[str, Any]]
    paper: str
    dated: date | None
    heading: str
    clause: str | None
    kind: str
    body: str
    how: str | None
    code: str
    words: str
    only_in: str | None
    by_person: bool
    place: int | None = None  # whose rule it is
    of_place: str = ""
    not_in: str | None = None  # towns the paper itself leaves out
    changes: tuple[int, ...] = ()  # pieces it is changed by
    maybe_changed_by: tuple[Hit, ...] = ()  # later papers that may belong to it, one passage of each: which rule they change is not certain
    maybe_changes: tuple[int, ...] = ()  # all passages of those papers that may change it
    unplaced: tuple[Hit, ...] = ()  # later papers that change this law, and nobody could find which clause they mean: one passage of each, the newest first
    unseen_change: bool = False  # a later paper changes it, and that paper can not be shown to this reader here
    origin: str = "law"  # law | office | project
    project: str = ""
    state: str = ""  # office files: how good this copy is
    look: str = ""  # a table: what its second look said (good | differs | picture only | no table). Empty: nobody looked yet
    lead: str = ""  # the sentence above a table, which often is the only one that says what the table is for
    begins: int = 0  # a later half of a table: the page where the table begins, with its title and headings

    @property
    def year(self) -> str:
        """The year of a paper that prints no day: "with changes up to the year 2019"."""
        found = re.search(r"\bup to the year (\d{4})", self.words)
        return found[1] if found and self.dated is None else ""

    @property
    def above(self) -> str:
        """What a reader of this passage must know before its first word."""
        return f"{self.heading}\n{self.lead}" if self.lead else self.heading


@dataclass(frozen=True)
class Draft:
    file: str
    title: str
    dated: date | None
    page: int


@dataclass(frozen=True)
class Found:
    hits: list[Hit] = field(default_factory=list)
    drafts: list[Draft] = field(default_factory=list)
