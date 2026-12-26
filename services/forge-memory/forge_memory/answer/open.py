"""Put the parts together: the library, its search copy, the search model and the answer model."""

from __future__ import annotations

import os
from collections.abc import Sequence
from functools import partial

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from ..index.embed import OwnEmbedder
from ..index.run import open_store
from ..read.ask import Model
from ..search.along import came_along
from ..search.figures import FigureShelf
from ..search.find import Finder
from ..search.order import SecondReader, Sorter
from ..search.office import OfficeFinder, Person
from ..search.pictures import BUILD, Eyes, PictureFinder
from ..search.shelf import Shelf
from ..search.shut import Shut
from ..search.unsettled import open_points
from .agent import Agent, Limits
from .engine import Answerer, OfficeLook, Place, Reply
from .cuts import check_names
from .known import Known
from .ready import Ready
from .talks import Timed

EVERYONE = ("user:0", "group:everyone")  # the bylaw library is open to every signed-in person
SIDE_BY_SIDE = int(os.environ.get("FORGE_SIDE_BY_SIDE", "3"))  # talks with our model at the same time for one question: as many as its server has places
PASS_MINUTES = int(os.environ.get("FORGE_PASS_MINUTES", "5"))  # longer only where a slow model answers
READY_FIGURES = os.environ.get("FORGE_READY_FIGURES", "") == "1"  # tell the ready figures in front of what the search finds. Off until they have been tried against the pages
IN_HOUSE = "group:in-house"  # papers we may read ourselves but not hand out


def _alive(*lines: psycopg.Connection) -> bool:
    try:
        for line in lines:
            line.execute("SELECT 1")
    except psycopg.Error:
        return False
    return True


def _tested(chat: psycopg.Connection) -> list[str]:
    """The states whose answers passed their last exam. A library without that list has tested none."""
    try:
        return [place for place, passed in chat.execute("SELECT place, passed FROM tested_places()") if passed]
    except psycopg.errors.UndefinedFunction:
        return []


class Desk:
    """One worker's open connections. Not shared between threads."""

    def __init__(self, database: str, build: str, model: Model | None, *, embedder: OwnEmbedder | None = None, sorter: Sorter | None = None,
                 settings: Settings | None = None) -> None:
        check_names()
        self.settings, self.database = settings or Settings.from_env(), database
        self.chat = login(self.settings, database, "chat", autocommit=True)
        self.app = login(self.settings, database, "app", autocommit=True)
        with login(self.settings, database, "worker", autocommit=True) as worker:
            self.store = open_store(worker, database, build)
            chosen = worker.execute("SELECT search_model FROM index_build WHERE name = %s", (build,)).fetchone()
        self.embedder = embedder or OwnEmbedder(chosen[0])
        if self.embedder.name != chosen[0]:
            raise ValueError(f"build {build} needs the search model {chosen[0]}")
        self.finder = Finder(self.chat, self.store, self.embedder, sorter or SecondReader.from_env())
        self.model, self.places = model and Timed(model), Known.read(self.chat)
        self.tested = _tested(self.chat)

    def seal(self, in_house: bool = False) -> str:
        return self.app.execute("SELECT make_pass(%s, %s)", ([*EVERYONE, *([IN_HOUSE] if in_house else [])], PASS_MINUTES)).fetchone()[0]

    def answerer(self, here: Place | None, office: OfficeLook | None = None, *, limits: Limits | None = None, agent: bool = True, second_look: bool = True) -> Answerer:
        """agent: with the second gear for questions of several steps."""
        if self.model is None:
            raise ValueError("no answer model was given")
        known = self.places.finder(here)
        shelf = Shelf(self.finder)
        gear = Agent(self.model, shelf, known, self.places.held(), limits=limits or Limits()) if agent else None
        return Answerer(self.finder, self.model, known, office, gear, second_look=second_look, near_place=self.places.near,
                        said_places=self.places.said_in, extent=shelf.extent, at_once=SIDE_BY_SIDE, along=partial(came_along, self.finder), papers=shelf.papers, tested=self.tested,
                        unsettled=partial(open_points, self.finder),
                        ready=Ready(FigureShelf(self.chat), self.finder, self.model, second_look=second_look) if READY_FIGURES else None)

    def alive(self) -> bool:
        return _alive(self.chat, self.app)

    def close(self) -> None:
        self.chat.close()
        self.app.close()


class FirmDesk:
    """One worker's open connections to one firm's own files. The search model is shared with the library's desk."""

    def __init__(self, database: str, build: str, embedder: OwnEmbedder, *, settings: Settings | None = None, eyes: Eyes | None = None) -> None:
        """eyes: finds pictures by what they show, when somebody has looked at this firm's pictures (office/see.py)."""
        self.settings, self.database = settings or Settings.from_env(), database
        self.chat = login(self.settings, database, "chat", autocommit=True)
        self.app = login(self.settings, database, "app", autocommit=True)
        with login(self.settings, database, "worker", autocommit=True) as worker:
            self.store = open_store(worker, database, build)
            shown = open_store(worker, database, BUILD) if eyes else None
            chosen = worker.execute("SELECT search_model FROM index_build WHERE name = %s", (build,)).fetchone()
        if chosen is None or chosen[0] != embedder.name:
            raise ValueError(f"build {build} of {database} was not made with the search model {embedder.name}")
        self.finder = OfficeFinder(self.chat, self.store, embedder)
        self.pictures = None
        if shown is not None and shown.client.collection_exists(shown.collection):
            shown.check_home()
            self.pictures = PictureFinder(self.chat, shown, eyes)

    def person(self, names: Sequence[str], shut: Sequence[Shut] | None = ()) -> Person:
        """shut: folders the app has shut for this person. Only the door knows them; None opens nothing."""
        return Person(self.app.execute("SELECT make_pass(%s, %s)", (list(names), PASS_MINUTES)).fetchone()[0], tuple(names), None if shut is None else tuple(shut))

    def project(self, readers: Sequence[Person], app_ref: str) -> int | None:
        """The project with this number in the app, if every reader may see it."""
        found = None
        for reader in readers:
            row = self.chat.execute("SELECT id FROM my_projects(%s) WHERE app_ref = %s", (reader.seal, app_ref)).fetchone()
            if row is None:
                return None
            found = row[0]
        return found

    def save(self, names: Sequence[str], question: str, reply: Reply, model: str) -> int:
        """Kept with a fresh pass: the answer may have taken longer than the first one lasts."""
        reader = self.person(names)
        used = [{"hash": part.source.file, "page": part.source.page, **({"library": "law"} if part.source.origin == "law" else {})} for part in reply.parts]
        steps = [{"step": step, "ms": int(seconds * 1000), "notes": {}} for step, seconds in reply.seconds.items()]
        return self.app.execute("SELECT save_answer(%s, %s, %s, %s, %s, %s)",
                                (reader.seal, question, f"[{reply.status}] {reply.text}", model, Jsonb(used), Jsonb(steps))).fetchone()[0]

    def alive(self) -> bool:
        return _alive(self.chat, self.app)

    def close(self) -> None:
        self.chat.close()
        self.app.close()
