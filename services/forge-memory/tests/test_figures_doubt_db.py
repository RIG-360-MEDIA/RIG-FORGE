"""Every ready figure comes out of the library together with what may be a more special rule beside it. All papers are made up."""

from __future__ import annotations

import pytest
from made_figures import StandIn
from made_town import ROWS, Figures, body_of

from forge_memory.read.links import write
from test_paper_cards import part

HOTELS = "Table 8: Minimum setbacks for hotels"
WAITS, UNREAD = "this table waits for its second look", "this paper was not read to its end yet"


@pytest.fixture(scope="module")
def lib(settings, library) -> Figures:
    return Figures(settings, library)


@pytest.fixture
def city(lib, request) -> int:
    return lib.place(f"Doubt city of {request.node.name[:60]}")


def second_table(rows=ROWS, title=HOTELS):
    return ("table", "11", "11. Hotels", body_of(rows, title))


def test_without_any_doubt_nothing_stands_beside_the_figures(lib, city):
    lib.rulebook(city, "Clean Rules")
    lib.read(place=str(city))
    got = lib.ready(city)
    assert len(got) == 6 and all(one.doubts == () for one in got)


def test_a_cell_that_gave_no_entry_comes_with_its_case(lib, city):
    lib.rulebook(city, "Odd Cell Rules", [["Plot size (sq m)", "Front (mm)"], ["up to 100", "1.2"], ["above 100", "3000"]])
    lib.read(place=str(city))
    (page, why, cases), = lib.doubts(city, "3000")
    assert page == 1 and why.startswith("the unit makes no sense") and cases[0]["plot"]["high"] == "100" and cases[0]["use"] == {"choice": "residential"}


def test_a_table_that_waits_keeps_everything_of_its_subject_open_until_it_is_read(lib, city):
    paper, ids = lib.rulebook(city, "Waiting Rules", before=(second_table(),))
    lib.read(place=str(city))
    assert [(why, cases) for _, why, cases in lib.doubts(city, "1.5")] == [(WAITS, [])]
    with lib.login("chat") as con:
        assert not con.execute("SELECT 1 FROM doubtful_figures(%s, %s)", (lib.seal(), city)).fetchall(), "nothing for a person yet"
    lib.look(ids[0], ROWS, HOTELS)
    assert UNREAD in {why for _, why, _ in lib.doubts(city, "1.5")}, "it can be read now, and nobody has"
    lib.read(place=str(city))
    homes = [one for one in lib.ready(city) if one.conditions["use"] == {"choice": "residential"}]
    assert len(homes) == 6 and not any(one.doubts for one in homes)


def test_a_doubtful_table_of_the_same_paper(lib, city):
    _, ids = lib.rulebook(city, "Two Tables Rules", before=(second_table(),))
    lib.look(ids[0], ROWS, HOTELS, state="differs")
    lib.read(place=str(city))
    (_, why, cases), = lib.doubts(city, "4.5")
    assert why.startswith("the reading of this table is not certain") and not cases


def test_a_paper_that_changes_the_law_counts_from_the_moment_it_is_there(lib, city):
    book, _ = lib.rulebook(city, "Changing Rules")
    lib.read(place=str(city))
    later, _ = lib.written(("clause", "1", "", "1. A new office is opened for the public."))
    lib.sort(later, part(city, "Changing Rules", "change", "2020-01-01", 1))
    write(lib.settings, lib.database, [book, later])
    lib.read(place=str(city), most=0)
    assert not lib.doubts(city, "1.5"), "read, and there is nothing in it"
    third, ids = lib.written(second_table())
    lib.sort(third, part(city, "Changing Rules", "change", "2021-01-01", 1))
    write(lib.settings, lib.database, [book, later, third])
    got = lib.ready(city)
    assert not got or all(UNREAD in {doubt.why for doubt in one.doubts} for one in got)
    lib.read(place=str(city))
    got = lib.ready(city)
    assert not got or all(WAITS in {doubt.why for doubt in one.doubts} for one in got)


def test_another_town_is_nobodys_business_but_the_asked_town_is(lib, city):
    lib.rulebook(city, "State Wide Rules")
    with lib.login("loader") as con:
        asked, other = (con.execute("SELECT add_place(%s, %s, 'made up')", (f"{name} of {city}", city)).fetchone()[0] for name in ("Asked", "Other"))
    local, _ = lib.written(second_table())
    lib.sort(local, part(other, "Local changes of the other town", "change", "2020-01-01", 1))
    lib.read(place=str(city))
    assert not lib.doubts(asked, "1.5") and [why for _, why, _ in lib.doubts(other, "1.5")] == [WAITS]


def test_what_a_person_called_wrong_is_a_doubt_for_its_neighbours(lib, city):
    lib.rulebook(city, "Wrong Cell Rules")
    lib.read(place=str(city))
    bad, = (one for one in lib.ready(city) if one.printed == "4.5")
    with lib.login("app") as con:
        seal = con.execute("SELECT make_pass(%s, 5)", (["user:anna", "group:checkers", "group:everyone"],)).fetchone()[0]
    with lib.login("checker") as con:
        con.execute("SELECT figure_wrong(%s, %s, 'the page says 6')", (seal, bad.id))
    (_, _, cases), = lib.doubts(city, "1.5")
    assert cases[0]["plot"]["low"] == "200" and all(not one.doubts for one in lib.ready(city) if one.type == "rules.rear_gap")


def test_a_paper_without_any_figure_is_read_once(lib, city):
    paper, _ = lib.written(("clause", "1", "", "1. These rules count in the whole town."))
    lib.sort(paper, part(city, "Empty Rules", "main", "2017-01-01", 1))
    assert lib.read(place=str(city)).papers["papers read"] == 1 and lib.read(StandIn(), place=str(city)).papers["papers that have not moved"] == 1
    lib.sort(paper, part(city, "Empty Rules", "main", "2018-01-01", 1))
    assert lib.rows("SELECT done FROM figure_paper WHERE hash = %s", paper) == [(False,)]
