"""Office files: each reader sees only what is his, a group sees what all of them may see, and one firm never sees another."""

from __future__ import annotations

import psycopg
import pytest

pytest.importorskip("qdrant_client")

from forge_memory.db import admin  # noqa: E402
from forge_memory.index.compare import compare  # noqa: E402
from forge_memory.search.office import Person  # noqa: E402
from made_office import open_office  # noqa: E402
from conftest import Firm  # noqa: E402


@pytest.fixture(scope="module")
def office(settings, make_database):
    """A firm of its own: these tests look at everything an office holds, and other tests put files into firm X."""
    yield from open_office(Firm(settings, make_database("firm_of")))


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
