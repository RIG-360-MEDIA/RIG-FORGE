"""One question, made ready for the lanes."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from ..search.figures import Doubt
from ..search.found import Hit
from .place import Place
from .regions import Land
from .words import say


@dataclass(frozen=True)
class Asked:
    """One question, made ready: everything the lanes need, nothing outlives it."""

    seal: str
    question: str
    full: str
    said: str  # the person's own words in this talk; only figures from here need no page
    language: str
    place: Place | None
    day: str | None
    also: tuple[str, ...]
    rule: bool
    several: bool
    places: tuple[tuple[str, Place | None], ...] = ()  # the places the question names, as it names them
    needs: tuple[str, ...] = ()  # what the question asks for, as the model sorted it
    village: bool = False  # a village we hold no paper for: rules made for towns do not count there
    tell: Callable[[list[str]], None] | None = None  # hears the steps while they are made
    show: Callable[[list[Hit]], None] | None = None  # shows pages to the one who waits, before there is an answer
    held_back: list[Doubt] = field(default_factory=list)  # why a ready figure was not told, gathered over all steps

    @property
    def one_sum(self) -> bool:
        """One rule in one place and a figure worked out from it: the quick way can do that."""
        return "sum" in self.needs and set(self.needs) <= {"one_rule", "sum"} and len(self.places) <= 1 and self.place is not None


def land_line(land: Land, place: Place | None, language: str) -> str:
    if land.square_metres is None:
        return say("land_unknown", language, said=land.said)
    return say("land_taken", language, said=land.said, size=f"{land.square_metres:g}", state=(place.state or place.name) if place else "")
