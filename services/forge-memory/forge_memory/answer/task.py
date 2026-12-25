"""One question for the second gear, its limits, and what comes back."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Protocol

from ..search.found import Hit
from ..search.shelf import Heading, Paper
from .check import Part
from .place import Place

Look = Callable[[str, tuple[str, ...]], Sequence[Hit]]


@dataclass(frozen=True)
class Limits:
    """Kept by the code. A model does not stop by itself when it is told to."""

    rounds: int = 4  # steps that may search
    calls: int = 12
    seconds: float = 180.0  # when several people ask at once; alone a question takes far less
    stale: int = 2  # searching rounds in a row that bring no new page
    places: int = 12  # at most in one look-up; what is left out is said
    looks: int = 12  # look-ups of one step, every rule in every place counted
    second_look: bool = True  # also for a simple rule question that found nothing
    tools: tuple[str, ...] = ()  # only these, to measure what each one brings; empty means all


@dataclass(frozen=True)
class Looked:
    """One checked look-up of one rule in one place."""

    parts: Sequence[Part]
    detail: str = ""  # what the answer depends on, when the cases differ
    hits: Sequence[Hit] = ()
    noted: str = ""  # what the reader wrote when nothing answered the question: often the page rules it in another way


class CanLook(Protocol):
    def papers(self, seal: str, place: int, day: str | None = None) -> list[Paper]: ...
    def contents(self, seal: str, paper: int) -> list[Heading]: ...
    def pages(self, seal: str, paper: int, first: int, last: int, place: int, day: str | None = None) -> list[Hit]: ...
    def words(self, seal: str, place: int, words: Sequence[str], day: str | None = None) -> list[Hit]: ...


@dataclass(frozen=True)
class Task:
    seal: str
    question: str
    said: str  # everything the person said in this talk; only figures from here need no page
    tongue: str
    here: Place | None
    day: str | None
    look_up: Callable[..., Looked]  # place, question, and the words a rule book may use
    office: Look | None = None
    places: tuple[tuple[str, Place | None], ...] = ()  # the places the question names; when it names some, no other place is looked at
    english: str = ""  # the question in the words of the rules
    needs: tuple[str, ...] = ()  # sum: a worked-out figure is asked for; check: measures are to be held against their limits
    tell: Callable[[list[str]], None] | None = None  # hears the steps while they are made


@dataclass(frozen=True)
class Work:
    parts: list[Part] = field(default_factory=list)
    short: str = ""
    open: list[str] = field(default_factory=list)
    ask: str = ""
    hits: list[Hit] = field(default_factory=list)
    trail: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)  # places that were asked for and not looked at
    checked: bool = False  # a measure of the person was held against a limit
    model_away: bool = False  # the model or a search was down at some step: what is missing may still be in the papers
