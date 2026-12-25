"""An answer for a place whose answers were never tested says so. Nobody can write "passed" by hand."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer
from forge_memory.answer.place import Place
from test_answer import StandFinder, StandModel, hit, says

GOOD = {"answerable": 20, "right": 19, "traps": 5, "given": 20, "given_right": 19, "dangerous": 0, "refused_wrongly": 0, "proof_right": 19, "traps_right": 5}


def ask(place, tested, body="The front gap is 3 m."):
    return Answerer(StandFinder([hit(1, body)]), StandModel(says("3 m.", "The front gap is 3 m.")), {}.get, tested=tested).answer("seal", "Front gap?", place)


def test_a_place_without_its_own_score_says_not_tested_yet():
    assert any("not been tested yet" in line and "Far State" in line for line in ask(Place(1, "Far State"), {"Sample State"}).warnings)
    assert any("Far State" in line for line in ask(Place(2, "Some Town", state="Far State"), set()).warnings)


def test_a_tested_place_and_a_program_without_the_list_say_nothing():
    assert not any("tested" in line for line in ask(Place(2, "Some Town", state="Sample State"), {"sample state"}).warnings)
    assert not any("tested" in line for line in ask(Place(1, "Far State"), None).warnings)


def test_where_nothing_was_answered_nothing_is_said_about_tests():
    assert not any("tested" in line for line in ask(Place(1, "Far State"), set(), body="Lamps are lit at dusk.").warnings)


def test_the_library_works_out_itself_who_passed(x):
    psycopg = pytest.importorskip("psycopg")
    from forge_memory.exam.places import save

    with x.login("tester") as con:
        assert save(con, {"places": {"North": GOOD, "South": {**GOOD, "right": 15}, "East": {**GOOD, "given_right": 18, "dangerous": 1}, "North + South": GOOD}}, "abc") == {
            "North": True, "South": False, "East": False}
        assert save(con, {"places": {"North": {**GOOD, "answerable": 14, "right": 14, "given": 14, "given_right": 14}}}, "abd") == {"North": False}  # too few questions, and the last exam counts
    with x.login("chat") as con:
        assert dict(con.execute("SELECT place, passed FROM tested_places()").fetchall()) == {"North": False, "South": False, "East": False}
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            con.execute("SELECT save_place_score('West', 30, 30, 0, 30, 30, 0, 'x')")
    with x.login("tester") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("INSERT INTO place_score (place, answerable, right_answers, traps, given, given_right, dangerous, program) VALUES ('West', 30, 30, 0, 30, 30, 0, 'x')")
