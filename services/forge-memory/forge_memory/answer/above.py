"""A town has its own older book, and the state has made newer rules for the same thing. The search ranks the town's book first, since it names the town.
Then the newer rules of the state are read as well, and when they give another figure, that figure stands first and the difference is said.

And the other way round: somebody asks about a state and names no town, and the search brings the book of one town. Then the general rules of the state are read,
and what they say stands first. When the answer holds both, the rule for the whole state stands first and the towns that say the same are left out."""

from __future__ import annotations

from collections.abc import Callable, Sequence

from ..search.found import Hit
from .check import Part, _figures
from .place import Place

MOST = 12  # passages of the state's rules that are read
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


def only_of_towns(place: Place | None, parts: Sequence[Part], said: str) -> bool:
    """The question is about a state, and every rule in the answer counts only in towns that nobody spoke of."""
    if place is None or place.state or place.strict:
        return False
    towns = [part.source.only_in for part in parts if part.source.origin == "law" and part.source.kind != "sum"]
    return bool(towns) and all(towns) and not any(town.lower() in said.lower() for town in towns)


def own_rules(place: Place | None, parts: Sequence[Part], said: str) -> list[Part]:
    """The question is about a state, nobody spoke of a town, and the answer holds rules for the whole state beside those of single towns: the rules for the whole state."""
    if place is None or place.state or place.strict:
        return []
    law = [part for part in parts if part.source.origin == "law" and part.source.kind != "sum"]
    towns = [part.source.only_in for part in law if part.source.only_in]
    if not towns or any(town.lower() in said.lower() for town in towns):
        return []
    return for_everybody([part for part in law if part.source.of_place == place.name and not part.source.only_in])


def for_everybody(parts: Sequence[Part]) -> list[Part]:
    """Without those that count only for one kind of building, unless there are no others."""
    return [part for part in parts if not part.only_for] or list(parts)


def one_figure(parts: Sequence[Part]) -> bool:
    """Several papers of the state print the same figures, each in its own words: no question back hangs on that."""
    told = {frozenset(_figures(part.text)) for part in parts}
    return len(told) == 1 and bool(next(iter(told)))


def general_rules(place: Place, hits: Sequence[Hit]) -> list[Hit]:
    """The passages of the rules for the whole state."""
    return [hit for hit in hits if hit.origin == "law" and hit.of_place == place.name and not hit.only_in][:MOST]


def besides(parts: Sequence[Part], general: Sequence[Part]) -> list[Part]:
    """The points of the towns that say something else than the rule for all."""
    told = set().union(*(_figures(part.text) for part in general)) if general else set()
    return [part for part in parts if part.source.origin != "law" or not _figures(part.text) <= told]


def from_above(once: Once, place: Place | None, parts: Sequence[Part], hits: Sequence[Hit], question: str) -> list[Part]:
    found = newer_rules(place, parts, hits)
    return says_otherwise(parts, once(found), question) if found else []
