"""What goes out: one reply, and the earlier turns of the talk it belongs to."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..search.found import Hit
from .check import Part
from .place import Place


@dataclass(frozen=True)
class Turn:
    """One earlier question of the same talk and what was answered."""

    question: str
    answer: str


@dataclass(frozen=True)
class Reply:
    status: str  # answered | ask | not_found | no_model
    language: str
    text: str
    parts: list[Part] = field(default_factory=list)
    missing: str = ""
    warnings: list[str] = field(default_factory=list)
    note: str = ""
    closest: list[Hit] = field(default_factory=list)
    seconds: dict[str, float] = field(default_factory=dict)
    place: Place | None = None  # where the rules were looked up; the next question of the talk starts from here
    places: tuple[Place, ...] = ()  # all places that were looked in, when the question names several
    open: list[str] = field(default_factory=list)  # what was asked and is not proven
    looked: list[str] = field(default_factory=list)  # the steps of a question that needed several
    diary: list[dict[str, Any]] = field(default_factory=list, repr=False, compare=False)  # every step with the pages read; never shown, only kept for exams
    stopped: bool = False  # the paper itself says that it does not count there: looking on would only find its other rules
