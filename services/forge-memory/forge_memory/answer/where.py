"""Where to look: the places a question names, and the one it means when it names none."""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from typing import Any

from ..read.places import names_no_place
from .place import Place
from .understand import HINDI, really_named
from .words import say

LIKE_A_PLACE = re.compile(r"\b(?:[Ii]n|[Aa]t|[Nn]ear)\s+([A-Z][a-z]{3,}(?:\s[A-Z][a-z]{3,})?)\b|\b([A-Z][a-z]{3,})\s+(?:mein|me|main)\b")


@dataclass(frozen=True)
class Where:
    """known: a place by its name. near: the town with this or almost this name in the papers of a state.
    said: the known places whose names stand in a text, because the model sometimes overlooks a place."""

    known: Callable[[str], Place | None]
    near: Callable[[str], Place | None] | None = None
    said: Callable[[str], Sequence[str]] | None = None
    several: bool = False  # can more than one place be looked up for one question?

    def look(self, understood: dict[str, Any], question: str, here: Place | None,
               language: str, going_on: bool = False, earlier: Sequence[str] = ()) -> tuple[Place | None, tuple[tuple[str, Place | None], ...], list[str]]:
        """The one place to look in first, and every place the question names. With several named places there is no first one.
        going_on: the talk is still about the same building, so its place is known.
        earlier: what the person asked before, oldest first. "And for 400 sq m?" is about the town named there."""
        named, moved_to = {}, []
        told = [(one["name"].strip(), one["state"].strip()) for one in understood["places"]]
        listed = [(name, state) for name, state in told if name and not names_no_place(name)]
        told = [(name, state) for name, state in listed if really_named(name, question, understood["english"])]
        if not told and self.said:
            told = [(name, "") for name in self.said(f"{question} . {understood['english']}" if HINDI.search(question) else question)]
        if not told and self.near:  # "in Vizianagram", which neither our model nor the list of places knows: the papers of a state may name it
            told = [(name, "") for name in (found[1] or found[2] for found in LIKE_A_PLACE.finditer(question)) if not names_no_place(name) and self.near(name) is not None][:1]
        words = question
        if not told:
            told, words = self._from_before(listed, understood["english"], going_on, earlier) or (told, question)
        for name, state in told:
            place = self._place(name, state)
            sure = state and (really_named(state, words, understood["english"]) or (here and state.lower() in (here.name.lower(), here.state.lower())))
            if self.near and (place is None or place.not_held) and not sure:
                near = self.near(name)  # only our model said which state it is: the papers of a state know their own towns better
                if near is not None and (place is None or near.id != place.id or near.not_held != name):
                    name, place = near.not_held or near.name, near
                    moved_to.append(say("took_town", language, name=name, place=near.name if near.not_held else near.state or near.name))
            named[name] = place
        above = {place.name if place.not_held else place.state for place in named.values() if place}
        named = {name: place for name, place in named.items() if len(named) == 1 or place is None or place.not_held or place.name not in above}
        if len({place.id for place in named.values() if place}) == 1 and None not in named.values() and "more_places" not in understood["needs"]:
            named = dict([next(iter(named.items()))])  # one town by two names, such as its own and that of its corporation
        if len(named) > 1 and self.several:
            return None, tuple(named.items()), moved_to + [say("other_place", language, name=p.not_held, place=p.name) for p in named.values() if p and p.not_held]
        name, place = next(iter(named.items()), ("", None))
        if name:
            same = here is not None and (name.lower() in here.name.lower() or here.name.lower() in name.lower())
            place = place or (here if here is None or same else replace(here, not_held=name))
        else:
            place = here
            if here is not None and not going_on and understood["asks_rule"]:
                moved_to = [say("home_taken", language, place=f"{here.not_held}, {here.name}" if here.not_held else here.name)]
        if place is None:
            return None, (), []
        if place.not_held:
            return place, ((place.not_held, place),), moved_to + [say("other_place", language, name=place.not_held, place=place.name)]
        moved = here is not None and place != here and place.state and place.state not in (here.name, here.state)
        return place, ((place.name, place),), moved_to + ([say("moved", language, name=place.name, state=place.state)] if moved else [])

    def _from_before(self, listed: Sequence[tuple[str, str]], english: str, going_on: bool, earlier: Sequence[str]) -> tuple[list[tuple[str, str]], str] | None:
        """The place of the newest earlier question that names one, and that question: only what the person said counts, not a town the answer spoke of."""
        for before in reversed(earlier):
            if found := [(name, state) for name, state in listed if really_named(name, before, english)]:
                return found, before
            if going_on and self.said and (known := self.said(before)):
                return [(name, "") for name in known], before
        return None

    def _place(self, name: str, state: str) -> Place | None:
        """First as a place in the state where the person works, then in the state the question means."""
        place = self.known(name)
        if (place is None or place.not_held) and state and state.lower() != name.lower():
            return self.known(f"{name}, {state}") or place
        return place
