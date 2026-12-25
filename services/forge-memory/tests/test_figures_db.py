"""Ready figures in the library: written whole, never without their ground, never readable past the walls. All papers are made up."""

from __future__ import annotations

import psycopg
import pytest
from made_figures import StandIn
from made_town import HEADS, ROWS, Figures

from forge_memory.answer.uses import USES
from forge_memory.db import admin
from forge_memory.figures.run import way
from forge_memory.figures.subjects import MEANS, SUBJECTS
from forge_memory.read.ask import NoAnswer
from forge_memory.read.links import write
from test_paper_cards import part

DENIED = psycopg.errors.InsufficientPrivilege


@pytest.fixture(scope="module")
def lib(settings, library) -> Figures:
    return Figures(settings, library)


@pytest.fixture
def city(lib, request) -> int:
    return lib.place(f"City of {request.node.name[:60]}")


def by_case(got):
    return {(one.type.removeprefix("rules."), one.conditions["plot"]["low"], one.conditions["plot"]["high"]): one.printed for one in got}


def test_a_table_becomes_six_ready_figures_with_their_place_on_the_page(lib, city):
    paper, ids = lib.rulebook(city, "Six Rules")
    tally = lib.read(place=str(city))
    got = lib.ready(city)
    assert by_case(got) == {("front_gap", None, 100): "1.5", ("front_gap", 100, 200): "3", ("front_gap", 200, None): "4.5", ("rear_gap", None, 100): "1", ("rear_gap", 100, 200): "1.2", ("rear_gap", 200, None): "3"}
    one = next(one for one in got if one.printed == "1.2")
    assert (one.piece, one.row, one.col, one.page, one.unit, one.direction, one.state) == (ids[-1], 2, 2, 1, "m", "at least", "checked by a program")
    assert one.conditions["plot"] == {"low": 100, "high": 200, "with_low": False, "with_high": True} and one.conditions["use"] == {"choice": "residential"}
    assert tally.papers["papers read"] == 1 and any("front_gap" in line for line in tally.lines())


def test_a_second_run_asks_nothing_and_changes_nothing_and_a_stopped_one_goes_on(lib, city):
    lib.rulebook(city, "Twice Read Rules")

    class Away(StandIn):
        def ask(self, *_, **__):
            raise NoAnswer("no model there")

    assert lib.read(Away(), place=str(city)).papers["papers left for later: no model"] == 1 and not lib.ready(city)
    first = StandIn()
    lib.read(first, place=str(city))
    ids = [one.id for one in lib.ready(city)]
    second = StandIn()
    tally = lib.read(second, place=str(city))
    assert len(first.asked) == 1 and not second.asked and tally.papers["papers that have not moved"] == 1
    third = StandIn()
    lib.read(third, place=str(city), again=True)
    assert not third.asked and [one.id for one in lib.ready(city)] == ids, "the kept labels are used, and the same cell keeps its entry"


def test_a_dry_run_writes_nothing(lib, city):
    paper, _ = lib.rulebook(city, "Dry Rules")
    tally = lib.read(place=str(city), dry=True)
    assert sum(count for (_, _, ready), count in tally.figures.items() if ready) == 6
    assert not lib.rows("SELECT 1 FROM figure_run WHERE hash = %s", paper) and not lib.rows("SELECT 1 FROM figure WHERE hash = %s", paper)


@pytest.mark.parametrize("what", ["reading", "card", "look", "broken", "newer law", "change", "sure change"])
def test_whatever_moves_under_an_entry_makes_it_old_at_once(lib, city, what):
    paper, ids = lib.rulebook(city, "Moving Rules")
    lib.read(place=str(city))
    assert len(lib.ready(city)) == 6
    if what == "reading":
        with lib.login("worker") as con, con.transaction():
            reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '3', 1) RETURNING id", (paper,)).fetchone()[0]
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text')", (reading,))
            con.execute("SELECT use_reading(%s)", (reading,))
    elif what == "card":
        lib.sort(paper, part(city, "Moving Rules", "main", "2017-01-01", len(ids), stage="draft"))
    elif what == "look":
        lib.look(ids[-1], state="differs")
    elif what == "broken":
        with lib.login("worker") as con:
            con.execute("INSERT INTO broken_text (piece_id, kind, way) VALUES (%s, 'false figures', 'x')", (ids[-1],))
    elif what == "newer law":
        lib.add(city, "Moving Rules", "main", "2020-01-01", 2)
    else:
        later, _ = lib.written(("clause", "1", "", "1. In the said rules, Table 7 shall be omitted."))
        lib.sort(later, part(city, "Moving Rules", "change", "2020-01-01", 1))
        write(lib.settings, lib.database, [paper, later])
    assert lib.old(paper) == {"its paper, a change to it or the reading of its page has moved"} and not lib.ready(city)
    assert {row[0] for row in lib.rows("SELECT status FROM fact f JOIN figure g ON g.fact_id = f.id WHERE g.hash = %s", paper)} == {"replaced"}


def test_a_sure_change_of_one_figure_is_worked_in_with_its_own_proof(lib, city):
    # two sentences say what a table may not: which figure is meant
    paper, ids = lib.rulebook(city, "Swap Rules")
    later, new = lib.written(("clause", "1", "", "1. In the said rules, in Table 7, for the figure \"4.5\", the figure \"6\" shall be substituted."))
    lib.sort(later, part(city, "Swap Rules", "change", "2020-01-01", 1))
    write(lib.settings, lib.database, [paper, later])
    sure = lib.rows("SELECT certain FROM change_tie WHERE piece_id = %s", new[0]) == [(True,)]
    lib.read(place=str(city))
    got = {one.printed: one for one in lib.ready(city)}
    if sure:
        assert "4.5" not in got and got["6"].piece == new[0] and got["6"].run_piece == ids[-1] and list(got["6"].changed_by) == new and len(got) == 5
    else:
        assert not got, "a change that is not certain keeps every figure of the table from being ready"


def test_a_doubtful_table_gives_no_figure_but_stands_on_the_list(lib, city):
    paper, ids = lib.rulebook(city, "Doubt Rules")
    lib.look(ids[-1], state="differs")
    lib.read(place=str(city))
    assert not lib.ready(city)
    with lib.login("chat") as con:
        assert [row[7] for row in con.execute("SELECT * FROM doubtful_figures(%s, %s)", (lib.seal(), city))] == [["the reading of this table is not certain: cells differ"]]


def test_millimetres_that_can_not_be_go_to_the_list(lib, city):
    lib.rulebook(city, "Odd Rules", [["Plot size (sq m)", "Front (mm)"], ["up to 100", "1.2"], ["above 100", "3000"]])
    lib.read(place=str(city))
    assert [one.printed for one in lib.ready(city)] == ["3000"]
    with lib.login("chat") as con:
        row, = con.execute("SELECT type, printed, row_no, col_no, why FROM doubtful_figures(%s, %s)", (lib.seal(), city)).fetchall()
    assert row == ("rules.front_gap", "1.2", 1, 1, ["the unit makes no sense: so few millimetres"])


def test_two_papers_that_say_something_else_are_both_put_aside(lib, city):
    lib.rulebook(city, "First Rules")
    lib.read(place=str(city))
    other, _ = lib.rulebook(city, "Second Rules", [HEADS, ["up to 100", "2", "1"], *ROWS[2:]])
    lib.read(place=str(city))
    assert ("front_gap", None, 100) not in by_case(lib.ready(city)) and len(lib.ready(city)) == 5 + 5
    lib.sort(other, part(city, "Second Rules", "main", "2017-01-01", 1, stage="draft"))
    lib.read(place=str(city))
    assert by_case(lib.ready(city))["front_gap", None, 100] == "1.5", "when the other one no longer counts, the first is looked at again"


def test_the_wall_against_two_figures_for_one_case(lib, city):
    paper, _ = lib.rulebook(city, "Wall Rules")
    lib.read(place=str(city))
    with admin(lib.settings, lib.database) as con, pytest.raises(psycopg.errors.ExclusionViolation):
        con.execute("UPDATE figure SET plot = '(,)' WHERE hash = %s", (paper,))


def test_a_town_with_its_own_book_never_gets_the_figures_of_its_state(lib, city):
    lib.rulebook(city, "State Rules")
    with lib.login("loader") as con:
        town, village = (con.execute("SELECT add_place(%s, %s, 'made up')", (f"{name} of {city}", city)).fetchone()[0] for name in ("Town", "Village"))
    lib.rulebook(town, "Town Rules", [HEADS, ["any plot size", "2", "1"]])
    lib.read(place=str(city))
    assert not lib.ready(town) and len(lib.ready(village)) == 6


def test_two_people_approve_a_figure_as_it_is_printed_and_one_can_call_it_wrong(lib, city):
    paper, _ = lib.rulebook(city, "Feet Rules", [["Plot size (sq m)", "Front (ft)", "FAR"], ["up to 100", "10", "150"], ["above 100", "15", "225"]])
    lib.read(place=str(city))
    got = {one.printed: one for one in lib.ready(city)}
    assert got["10"].unit == "ft" and float(got["10"].value) == pytest.approx(3.048) and got["150"].unit == "percent" and float(got["150"].value) == 1.5
    with lib.login("app") as con:
        seals = [con.execute("SELECT make_pass(%s, 5)", ([f"user:{name}", "group:checkers", "group:everyone"],)).fetchone()[0] for name in ("anna", "ben")]
    with lib.login("checker") as con:
        for seal in seals:
            con.execute("SELECT approve_fact(%s, %s)", (seal, got["10"].id))
        con.execute("SELECT figure_wrong(%s, %s, 'the page says 225 for shops')", (seals[0], got["225"].id))
    assert {one.printed: one.state for one in lib.ready(city)} == {"10": "checked by a person", "15": "checked by a program", "150": "checked by a program"}
    lib.read(place=str(city), again=True)
    assert "225" not in {one.printed for one in lib.ready(city)}, "what a person called wrong is not proposed again"


def test_an_entry_is_asked_once_more_whether_it_stands(lib, city):
    lib.rulebook(city, "Stand Rules")
    lib.read(place=str(city))
    ids = [one.id for one in lib.ready(city)]
    with lib.login("chat") as con:
        assert con.execute("SELECT figures_stand(%s, %s)", (lib.seal(), ids)).fetchone()[0] == sorted(ids)
    with admin(lib.settings, lib.database) as con:  # the day has come: nothing in the database moved, only its ground is another one
        con.execute("UPDATE figure_run SET ground = 'of yesterday' WHERE piece_id IN (SELECT run_piece FROM figure WHERE fact_id = ANY(%s))", (ids,))
    with lib.login("chat") as con:
        assert con.execute("SELECT figures_stand(%s, %s)", (lib.seal(), ids)).fetchone()[0] == []


def test_a_paper_that_moved_while_it_was_read_is_not_written(lib, city):
    paper, ids = lib.rulebook(city, "Race Rules")

    class Slow(StandIn):
        def ask(self, *args, **more):
            lib.look(ids[-1], [HEADS, ["up to 100", "9", "9"], ["above 100", "9", "9"]])
            return super().ask(*args, **more)

    assert lib.read(Slow(), place=str(city)).papers["papers that moved while they were read"] == 1 and not lib.ready(city)


def test_walls(lib, city):
    lib.rulebook(city, "Closed Rules")
    lib.read(place=str(city))
    with lib.login("chat") as con:
        for query in ("SELECT 1 FROM figure", "SELECT 1 FROM figure_run", "SELECT 1 FROM figure_gap", "SELECT save_figures('x', '[]', '[]', '[]', 'x', 'x')", "SELECT figures_old('{1}', 'x')"):
            with pytest.raises(DENIED):
                con.execute(query)
        with pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM ready_figures('user:1|1|x', 1, '{}')")
    with lib.login("worker") as con:
        for query in ("INSERT INTO figure_gap (piece_id, hash, why, way) VALUES (1, 'x', 'y', 'z')", "UPDATE figure SET checked = true", "DELETE FROM figure", "SELECT figure_wrong('x', 1, 'because')", "SELECT figures_old('{1}', 'x')"):
            with pytest.raises(DENIED):
                con.execute(query)


def test_the_lists_of_the_program_and_of_the_library_are_the_same(lib):
    choices = {row[0] for row in lib.rows("SELECT unnest(choices) FROM condition_type WHERE fact_type = 'rules.far' AND name = 'use'")}
    names = {name for name, *_ in USES} if not isinstance(USES, dict) else set(USES)
    assert choices == names | {f"not {name}" for name in names}
    assert {row[0]: row[1] for row in lib.rows("SELECT id, unit FROM fact_type WHERE pack_id = 'rules'")} == {name: one.unit for name, one in SUBJECTS.items()}
    kinds = {row[0] for row in lib.rows("SELECT unnest(choices) FROM condition_type WHERE fact_type = 'rules.far' AND name = 'kind'")}
    assert kinds == {kind for _, kind in MEANS.values()} - {""}
    assert len(way()) == len("figures-") + 12
