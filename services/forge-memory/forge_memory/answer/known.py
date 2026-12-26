"""The places of the library, and which of them a question means."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field

import psycopg
from rapidfuzz import fuzz

from ..read.places import ALSO_CALLED, find_place, names_no_place, short_name
from ..read.towns import state_of
from .engine import Place


WORD = re.compile(r"[^\W_]+")
CLOSE, CLEAR = 88, 3  # how alike two spellings are, and how much more often one state must name the town than any other


@dataclass(frozen=True)
class Known:
    """All places of the library, read once."""

    by_id: dict[int, tuple[str, int | None, int]]
    names: Mapping[str, Mapping[int, int]] = field(default_factory=dict)  # names that stand in the papers of a place, and how often

    @classmethod
    def read(cls, con: psycopg.Connection) -> Known:
        names: dict[str, dict[int, int]] = {}
        for word, place, times in con.execute("SELECT word, place, times FROM names_in_papers()"):
            names.setdefault(word, {})[place] = times
        return cls({row[0]: (row[1], row[2], row[3]) for row in con.execute("SELECT id, name, inside, papers FROM known_places()")}, names)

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

    def holds(self, place: Place | None) -> bool:
        """Do we hold any paper for the state of this place? Without a place nothing is said against it."""
        return place is None or any(self.by_id[n][2] for n in self.inside(self.state_above(place.id)).values())

    def place(self, number: int, not_held: str = "") -> Place:
        above = self.state_above(number)
        return Place(number, self.by_id[number][0], not_held, self.by_id[above][0] if above != number else "")

    def named(self, name: str) -> Place | None:
        """The one place with this name. Two towns with one name are never guessed."""
        wanted = name.lower().strip()
        same = [number for number, (there, _, _) in self.by_id.items() if there.lower() == wanted]
        if not same and wanted in ALSO_CALLED:
            return self.named(ALSO_CALLED[wanted])
        return self.place(same[0]) if len(same) == 1 else None

    def said_in(self, text: str) -> tuple[str, ...]:
        """The known places whose names stand in a text, longest first, each word used once. Short names (UP, MP) count only in capital letters.
        The country is no place to look in, and a name that two places share is left to the question back."""
        small, found = f" {' '.join(WORD.findall(text.lower()))} ", []
        capitals = {word for word in re.findall(r"\b[A-Z]{2,3}\b", text)} if not text.isupper() else set()
        short = [ALSO_CALLED[word.lower()] for word in sorted(capitals) if word.lower() in ALSO_CALLED]
        names = {" ".join(WORD.findall(name.lower())): name for name, up, _ in self.by_id.values() if up is not None and len(name) > 2 and not names_no_place(name)}
        names |= {" ".join(WORD.findall(other)): state for other, state in ALSO_CALLED.items() if len(other) > 3}
        for spelt in sorted(names, key=len, reverse=True):
            if spelt and f" {spelt} " in small and self.named(names[spelt]):
                small = small.replace(f" {spelt} ", " | ")
                found.append(names[spelt])
        return tuple(dict.fromkeys([*found, *(name for name in short if self.named(name))]))

    def near(self, name: str) -> Place | None:
        """The town whose name, or one spelt almost like it, stands in the papers of one state. Nothing when two states name it about as often."""
        home = self.named(state_of(name)) if state_of(name) else None
        if home is not None:  # its state is well known: the papers of another state may name it too, but its rules do not count there
            number, _ = find_place(name, home.name, self.inside(home.id))
            return self.place(number) if number is not None else self.place(home.id, not_held=name)
        proper, states = [], []
        for word in short_name(name).split():
            alike = [(fuzz.ratio(word.lower(), there.lower()), there) for there in self.names] if len(word) > 3 else []
            best = max(alike, default=(0.0, ""))
            if best[0] < (CLOSE if len(word) > 4 else 100):
                return None
            per_state: Counter[int] = Counter()
            for place, times in self.names[best[1]].items():
                per_state[self.state_above(place)] += times
            first, second = [*per_state.most_common(2), (0, 0)][:2]
            if first[1] < CLEAR * second[1]:
                return None
            proper.append(best[1])
            states.append(first[0])
        if not states or len(set(states)) > 1:
            return None
        town = " ".join(proper)
        number, _ = find_place(town, self.by_id[states[0]][0], self.inside(states[0]))
        return self.place(number) if number is not None else self.place(states[0], not_held=town)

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
            home = self.named(state_of(town)) if state_of(town) else None
            if home is not None and home.id != state:  # "Khammam, Andhra Pradesh": the town lies in Telangana, and only the rules of that state count there
                number, _ = find_place(town, home.name, self.inside(home.id))
                return self.place(number) if number is not None else self.place(home.id, not_held=town)
            return (None if said else self.named(town)) or self.place(state, not_held=town)

        return known
