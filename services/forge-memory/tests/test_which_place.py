"""Which place is meant. Two towns with one name, a town we hold nothing for, and a talk that stays in its town."""

from __future__ import annotations

import pytest

pytest.importorskip("psycopg")
pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer, Place  # noqa: E402
from forge_memory.answer.known import Known  # noqa: E402
from test_answer import StandFinder, StandModel, hit, says  # noqa: E402

PLACES = Known({1: ("India", None, 1), 2: ("Eastland", 1, 3), 3: ("Westland", 1, 3), 4: ("Twintown", 2, 1), 5: ("Twintown", 3, 1), 6: ("Lakecity", 2, 2),
                7: ("Farport", 3, 1)})
EAST, LAKE = Place(2, "Eastland"), Place(6, "Lakecity")
RULE = "front setback shall not be less than 3 m"


def test_one_name_in_two_states_is_never_guessed():
    assert PLACES.finder(None)("Twintown") is None
    assert PLACES.finder(EAST)("Twintown").id == 4, "in a talk about one state it is the town of that state"
    assert PLACES.finder(None)("Twintown, Westland").id == 5


def test_a_state_named_with_a_town_we_do_not_hold_gives_the_state_and_says_so():
    got = PLACES.finder(None)("Newtown, Westland")
    assert (got.id, got.name, got.not_held) == (3, "Westland", "Newtown")


def test_from_one_town_another_one_of_the_same_state_is_found():
    assert PLACES.finder(LAKE)("Twintown").id == 4
    assert PLACES.finder(LAKE)("Eastland").id == 2


def test_an_unknown_town_never_falls_back_to_the_town_we_talked_about():
    got = PLACES.finder(LAKE)("Newtown")
    assert (got.id, got.not_held) == (2, "Newtown")


def test_a_town_of_another_state_is_found_and_the_reader_is_told():
    got = PLACES.finder(EAST)("Farport")
    assert (got.id, got.state) == (7, "Westland")
    model = StandModel(says("At least 3 m.", RULE), places=[{"name": "Farport", "state": ""}])
    reply = Answerer(StandFinder([hit()]), model, PLACES.finder(EAST)).answer("seal", "front setback in Farport?", EAST)
    assert any("Farport" in line and "Westland" in line for line in reply.warnings)


def test_a_talk_about_a_town_we_do_not_hold_stays_careful():
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE))
    reply = Answerer(finder, model, PLACES.finder(EAST)).answer("seal", "and at the rear?", Place(2, "Eastland", "Newtown"))
    assert finder.asked[0].strict and any("Newtown" in line for line in reply.warnings) and reply.place.not_held == "Newtown"


def test_the_state_of_an_unknown_town_comes_from_the_question_when_it_is_not_the_one_we_work_in():
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=[{"name": "Newtown", "state": "Westland"}])
    reply = Answerer(finder, model, PLACES.finder(None)).answer("seal", "front setback in Newtown?", None)
    assert finder.asked[0].place == 3 and finder.asked[0].strict and reply.place.not_held == "Newtown"
    model = StandModel(says("At least 3 m.", RULE), places=[{"name": "Twintown", "state": "Westland"}])
    assert Answerer(StandFinder([hit()]), model, PLACES.finder(EAST)).answer("seal", "front setback in Twintown?", EAST).place.id == 4, "a town we know here comes first"


def test_rules_made_for_towns_are_never_given_for_a_village():
    model = StandModel(says("At least 3 m.", RULE), places=[{"name": "Hillock", "state": "Eastland"}])
    town = hit(paper="Eastland Urban Areas Rules")
    reply = Answerer(StandFinder([town]), model, PLACES.finder(EAST)).answer("seal", "Front setback for a house in Hillock village?", EAST)
    assert reply.status == "not_found" and "3 m" not in reply.text and "Hillock is a village" in reply.text and not reply.parts
    rural = hit(paper="Eastland Gram Panchayat Building Rules")
    assert Answerer(StandFinder([town, rural]), model, PLACES.finder(EAST)).answer("seal", "Front setback in Hillock village?", EAST).status == "answered"
    urban = hit(paper="Eastland Nagar Panchayat Rules")
    assert Answerer(StandFinder([urban]), model, PLACES.finder(EAST)).answer("seal", "Hillock gaon me aage kitna?", EAST).status == "not_found"


def test_the_state_beside_its_own_town_is_not_a_second_place():
    model = StandModel(says("At least 3 m.", RULE), places=[{"name": "Eastland", "state": "Eastland"}, {"name": "Lakecity", "state": "Eastland"}])
    reply = Answerer(StandFinder([hit()]), model, PLACES.finder(None)).answer("seal", "Front setback in Lakecity, Eastland?", None)
    assert reply.place.name == "Lakecity" and reply.status == "answered"
