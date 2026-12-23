"""Put the parts together: the library, its search copy, the search model and the answer model."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import psycopg

from ..config import Settings
from ..db import login
from ..index.embed import OwnEmbedder
from ..index.run import open_store
from ..read.ask import Model
from ..read.places import find_place
from ..search.find import Finder, Sorter
from .engine import Answerer, Place

EVERYONE = ["user:0", "group:everyone"]  # the bylaw library is open to every signed-in person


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

    def named(self, name: str) -> Place | None:
        for number, (there, _, _) in self.by_id.items():
            if there.lower() == name.lower().strip():
                return Place(number, there)
        return None

    def finder(self, here: Place) -> Callable[[str], Place | None]:
        """A place a question names: first in the state we are in, then another state."""
        near = self.inside(here.id)

        def known(name: str) -> Place | None:
            number, there = find_place(name, here.name, near) if here.name in near else (None, name)
            return Place(number, there) if number is not None else self.named(name)

        return known


class Desk:
    """One worker's open connections. Not shared between threads."""

    def __init__(self, database: str, build: str, model: Model | None, *, embedder: OwnEmbedder | None = None, sorter: Sorter | None = None,
                 settings: Settings | None = None) -> None:
        self.settings, self.database = settings or Settings.from_env(), database
        self.chat = login(self.settings, database, "chat", autocommit=True)
        self.app = login(self.settings, database, "app", autocommit=True)
        with login(self.settings, database, "worker", autocommit=True) as worker:
            self.store = open_store(worker, database, build)
            chosen = worker.execute("SELECT search_model FROM index_build WHERE name = %s", (build,)).fetchone()
        self.embedder = embedder or OwnEmbedder(chosen[0])
        if self.embedder.name != chosen[0]:
            raise ValueError(f"build {build} needs the search model {chosen[0]}")
        self.finder = Finder(self.chat, self.store, self.embedder, sorter)
        self.model, self.places = model, Known.read(self.chat)

    def seal(self) -> str:
        return self.app.execute("SELECT make_pass(%s, 5)", (EVERYONE,)).fetchone()[0]

    def answerer(self, here: Place) -> Answerer:
        if self.model is None:
            raise ValueError("no answer model was given")
        return Answerer(self.finder, self.model, self.places.finder(here))
