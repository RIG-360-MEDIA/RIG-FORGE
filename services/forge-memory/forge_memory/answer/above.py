"""A town has its own older book, and the state has made newer rules for the same thing. The search ranks the town's book first, since it names the town.
Then the newer rules of the state are read as well, and when they give another figure, that figure stands first and the difference is said."""

from __future__ import annotations

from collections.abc import Callable, Sequence

from ..search.found import Hit
from .check import Part, _figures
from .place import Place

MOST = 8  # passages of the state's rules that are read
Once = Callable[[Sequence[Hit]], Sequence[Part]]


def newer_rules(place: Place | None, parts: Sequence[Part], hits: Sequence[Hit]) -> list[Hit]:
    """The state's passages that are newer than the book of the town that the answer stands in. Empty when the answer knows them already."""
    if place is None or not place.state or place.state == place.name:
        return []
    law = [part.source for part in parts if part.source.origin == "law" and part.source.kind != "sum"]
    town = [source.dated for source in law if source.of_place and source.of_place != place.state and source.dated]
    if not town or any(source.of_place == place.state for source in law):
        return []
    return [hit for hit in hits if hit.origin == "law" and hit.of_place == place.state and hit.dated and hit.dated > max(town)][:MOST]


def says_otherwise(parts: Sequence[Part], others: Sequence[Part], question: str) -> list[Part]:
    """The points of the state's rules with a figure that the answer does not have. The same figures need no second telling."""
    asked, told = _figures(question), set().union(*(_figures(part.text) for part in parts)) if parts else set()
    return [other for other in others if not other.only_for and (new := _figures(other.text) - asked) and not new <= told]


def from_above(once: Once, place: Place | None, parts: Sequence[Part], hits: Sequence[Hit], question: str) -> list[Part]:
    found = newer_rules(place, parts, hits)
    return says_otherwise(parts, once(found), question) if found else []
