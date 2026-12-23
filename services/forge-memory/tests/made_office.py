"""A made-up office with two projects and a few files, used by the tests of office search and of the door."""

from __future__ import annotations

import itertools
import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from qdrant_client import QdrantClient

from forge_memory.db import admin
from forge_memory.index.store import IndexStore
from forge_memory.index.worker import Worker, home_of
from forge_memory.search.office import OfficeFinder, Person
from test_search import WordEmbedder

COUNT = itertools.count(1)


class Office:
    def __init__(self, firm, client: QdrantClient) -> None:
        self.firm, self.name = firm, f"office{next(COUNT)}"
        with admin(firm.settings, firm.database) as con:
            con.execute("INSERT INTO item_type VALUES ('gen.project', 'gen', 'Project', 'record', NULL) ON CONFLICT DO NOTHING")
            self.build = con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES (%s, 'words', %s) RETURNING id", (self.name, self.name)).fetchone()[0]
        self.con = firm.login("worker")
        self.store = IndexStore(client, f"{firm.database}__{self.name}", home_of(self.con))
        self.store.make(256)
        self.chat = firm.login("chat")
        self.finder = OfficeFinder(self.chat, self.store, WordEmbedder())

    def project(self, name: str, ref: str, who: list[str]) -> int:
        with admin(self.firm.settings, self.firm.database) as con:
            thing = con.execute("INSERT INTO thing (kind, name, app_ref) VALUES ('project', %s, %s) RETURNING id", (name, ref)).fetchone()[0]
            for one in who:
                con.execute("INSERT INTO thing_access (thing_id, who, allow, given_by) VALUES (%s, %s, TRUE, 'test')", (thing, one))
        return thing

    def file(self, title: str, body: str, who: list[str], project: int | None = None) -> str:
        file_hash, item = self.firm.add_file(title, body, who)
        if project is not None:
            with self.firm.login("loader") as con:
                con.execute("INSERT INTO item_scope (item_id, thing_id) VALUES (%s, %s)", (item, project))
        return file_hash

    def index(self) -> None:
        Worker(self.con, self.store, WordEmbedder(), self.build).run_until_quiet()

    def person(self, *names: str) -> Person:
        return Person(self.firm.make_pass(*names), names)

    def ask(self, *readers: Person, question: str = "slab thickness of the terrace", **more) -> list:
        return self.finder.find(readers, question, **more)


def open_office(x) -> Iterator[Office]:
    url = os.environ.get("FORGE_QDRANT_URL")
    if not url:
        pytest.skip("no test search engine is set")
    client = QdrantClient(url=url, api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(), check_compatibility=False, timeout=60)
    one = Office(x, client)
    one.villa = one.project("Lake villa", "app-1", ["user:1", "group:staff"])
    one.tower = one.project("Hill tower", "app-2", ["user:2"])
    one.a = one.file("Villa notes", "The slab thickness of the terrace is 150 mm.", ["group:staff"], one.villa)
    one.b = one.file("Tower notes", "The slab thickness of the terrace is 200 mm.", ["user:2"], one.tower)
    one.c = one.file("Office standard", "Usual slab thickness of a terrace is 125 mm.", ["group:staff"])
    one.index()
    yield one
    one.store.drop()
    one.con.close()
    one.chat.close()
