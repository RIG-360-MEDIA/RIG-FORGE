"""The places of the library, and which of them a question means."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import psycopg

from ..read.places import find_place
from .engine import Place


@dataclass(frozen=True)
class Known:
    """All places of the library, read once."""

    by_id: dict[int, tuple[str, int | None, int]]

    @classmethod
    def read(cls, con: psycopg.Connection) -> Known:
        return cls({row[0]: (row[1], row[2], row[3]) for row in con.execute("SELECT id, name, inside, papers FROM known_places()")})

    def inside(self, state: int) -> dict[str, int]:
        """The state and every place in it, at any depth."""
        found, new = {state}, {state}
        while new:
            new = {n for n, (_, up, _) in self.by_id.items() if up in new} - found
            found |= new
        return {self.by_id[n][0]: n for n in found}

    def state_above(self, number: int) -> int:
        """The state a town lies in. A state or the country itself stays what it is."""
        up = self.by_id[number][1]
        while up is not None and self.by_id[up][1] is not None:
            number, up = up, self.by_id[up][1]
        return number

    def held(self) -> tuple[str, ...]:
        """The states we hold papers for, by name."""
        country = {number for number, (_, up, _) in self.by_id.items() if up is None}
        states = [(name, number) for number, (name, up, _) in self.by_id.items() if up in country]
        return tuple(sorted(name for name, number in states if any(self.by_id[n][2] for n in self.inside(number).values())))

    def place(self, number: int, not_held: str = "") -> Place:
        above = self.state_above(number)
        return Place(number, self.by_id[number][0], not_held, self.by_id[above][0] if above != number else "")

    def named(self, name: str) -> Place | None:
        """The one place with this name. Two towns with one name are never guessed."""
        same = [number for number, (there, _, _) in self.by_id.items() if there.lower() == name.lower().strip()]
        return self.place(same[0]) if len(same) == 1 else None

    def finder(self, here: Place | None) -> Callable[[str], Place | None]:
        """A place a question names: first in the state we are in, then anywhere. "Town, State" says the state itself.
        A town we hold nothing for gives its state, marked with the town's name."""

        def known(name: str) -> Place | None:
            town, _, wider = (bit.strip() for bit in name.partition(","))
            said = self.named(wider) if wider else None
            state = self.state_above(said.id) if said else self.state_above(here.id) if here else None
            if state is None:
                return self.named(town)
            number, _ = find_place(town, self.by_id[state][0], self.inside(state))
            if number is not None:
                return self.place(number)
            return (None if said else self.named(town)) or self.place(state, not_held=town)

        return known
