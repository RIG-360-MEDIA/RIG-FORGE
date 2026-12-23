"""Office files: each reader sees only what is his, a group sees what all of them may see, and one firm never sees another."""

from __future__ import annotations

import os
from pathlib import Path

import psycopg
import pytest

pytest.importorskip("qdrant_client")

from qdrant_client import QdrantClient  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.index.compare import compare  # noqa: E402
from forge_memory.index.store import IndexStore  # noqa: E402
from forge_memory.index.worker import Worker, home_of  # noqa: E402
from forge_memory.search.office import OfficeFinder, Person  # noqa: E402
from test_search import WordEmbedder  # noqa: E402


class Office:
    def __init__(self, firm, client: QdrantClient) -> None:
        self.firm = firm
        with admin(firm.settings, firm.database) as con:
            con.execute("INSERT INTO item_type VALUES ('gen.project', 'gen', 'Project', 'record', NULL) ON CONFLICT DO NOTHING")
            self.build = con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES ('office', 'words', 'x') RETURNING id").fetchone()[0]
        self.con = firm.login("worker")
        self.store = IndexStore(client, f"{firm.database}__office", home_of(self.con))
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


@pytest.fixture(scope="module")
def office(x):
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


def test_a_reader_finds_only_his_own_files(office):
    assert {hit.file for hit in office.ask(office.person("user:1", "group:staff"))} == {office.a, office.c}
    assert {hit.file for hit in office.ask(office.person("user:2"))} == {office.b}
    assert office.ask(office.person("user:9")) == []


def test_a_group_sees_only_what_all_of_its_people_may_see(office):
    one, two = office.person("user:1", "group:staff"), office.person("user:2", "group:staff")
    assert {hit.file for hit in office.ask(two)} == {office.a, office.b, office.c}
    assert {hit.file for hit in office.ask(one, two)} == {office.a, office.c}
    assert office.ask(one, office.person("user:9")) == []


def test_wrong_names_beside_a_pass_open_nothing_more(office):
    """The names only make the search smaller. The signed pass decides."""
    honest = office.person("user:1", "group:staff")
    assert office.b not in {hit.file for hit in office.ask(Person(honest.seal, ("user:2", "group:staff")))}


def test_a_passage_says_its_page_its_project_and_its_state(office):
    hit = next(h for h in office.ask(office.person("user:1", "group:staff")) if h.file == office.a)
    assert (hit.page, hit.project, hit.origin, hit.state) == (1, "Lake villa", "office", "not checked")
    seen_by_two = next(h for h in office.ask(office.person("user:3", "group:staff", "user:2")) if h.file == office.a)
    assert seen_by_two.project == "Lake villa"


def test_a_project_name_is_not_told_to_someone_who_may_not_see_the_project(office):
    file_hash = office.file("Shared detail", "The slab thickness of the terrace edge is 175 mm.", ["user:4"], office.tower)
    office.index()
    found = office.ask(office.person("user:4"))
    assert [(hit.file, hit.project) for hit in found] == [(file_hash, "")]


def test_the_asked_project_comes_first_but_the_office_is_not_left_out(office):
    found = office.ask(office.person("user:2", "group:staff"), project=office.tower)
    assert found[0].file == office.b and office.c in {hit.file for hit in found}


def test_a_file_that_moves_to_another_project_is_found_there(office):
    file_hash = office.file("Moving note", "The slab thickness of the terrace step is 99 mm.", ["user:5"], office.villa)
    office.index()
    with admin(office.firm.settings, office.firm.database) as con:
        con.execute("UPDATE item_scope SET thing_id = %s WHERE item_id = (SELECT item_id FROM item_version WHERE hash = %s)", (office.tower, file_hash))
    office.index()
    fields = [p for b in range(64) for _, p in office.store.points(b) if p.get("h") == file_hash]
    assert fields and all(p["things"] == [office.tower] for p in fields)
    assert compare(office.con, office.store, office.build).clean


def test_a_pass_of_another_firm_opens_nothing(office, y):
    with pytest.raises(psycopg.errors.RaiseException, match="pass not valid"):
        office.ask(Person(y.make_pass("user:1", "group:staff"), ("user:1", "group:staff")))


def test_projects_are_listed_only_for_those_who_may_see_them(office):
    rows = office.chat.execute("SELECT name FROM my_projects(%s)", (office.firm.make_pass("user:1"),)).fetchall()
    assert [r[0] for r in rows] == ["Lake villa"]


def test_the_question_needs_a_reader(office):
    with pytest.raises(ValueError, match="who is asking"):
        office.finder.find([], "slab")
