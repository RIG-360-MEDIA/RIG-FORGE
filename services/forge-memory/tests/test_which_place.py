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


NAMED = Known(PLACES.by_id, {"Hillford": {3: 4, 7: 2}, "Rivermouth": {2: 3, 3: 2}, "Lakecity": {6: 9}, "Bodh": {2: 5}, "Gaya": {2: 7, 3: 1}})


def test_a_town_spelt_with_a_slip_is_found_in_the_papers_that_name_it():
    got = NAMED.near("Hilford")
    assert (got.id, got.name, got.not_held) == (3, "Westland", "Hillford"), "the papers of a town count for its state"
    assert NAMED.near("Lakecity").id == 6 and NAMED.near("Lakecity").not_held == ""
    assert NAMED.near("Bodh Gaya").not_held == "Bodh Gaya"


def test_a_town_that_two_states_name_or_none_is_not_guessed():
    assert NAMED.near("Rivermouth") is None and NAMED.near("Nowhere") is None and NAMED.near("") is None


@pytest.mark.parametrize("state, question, place, told", [
    ("Eastland", "front setback in Hilford?", 3, True),  # only the model said Eastland
    ("Eastland", "front setback in Hilford, Eastland?", 2, False),  # the person said it
    ("", "front setback in Hilford?", 3, True)])
def test_the_papers_decide_the_state_unless_the_person_named_it(state, question, place, told):
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=[{"name": "Hilford", "state": state}])
    reply = Answerer(finder, model, NAMED.finder(None), near_place=NAMED.near).answer("seal", question, None)
    assert finder.asked[0].place == place and any("I took this as Hillford in Westland" in line for line in reply.warnings) is told


def test_in_the_state_where_the_person_works_nothing_is_moved():
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=[{"name": "Hilford", "state": "Eastland"}])
    Answerer(finder, model, NAMED.finder(EAST), near_place=NAMED.near).answer("seal", "front setback in Hilford?", EAST)
    assert finder.asked[0].place == 2


def test_old_and_short_names_of_a_state_are_known():
    from forge_memory.read.places import ALSO_CALLED, STATES

    assert set(ALSO_CALLED.values()) <= set(STATES) and all(name == name.lower() for name in ALSO_CALLED)
    assert not {name.lower() for name in STATES} & set(ALSO_CALLED)
    places = Known({1: ("India", None, 1), 2: ("Odisha", 1, 3), 3: ("Dadra and Nagar Haveli and Daman and Diu", 1, 2), 4: ("Diu", 3, 1), 5: ("Eastland", 1, 1)})
    assert places.finder(None)("Orissa").id == 2 and places.finder(Place(5, "Eastland"))("Orissa").id == 2
    assert places.finder(None)("Silvassa").id == 3
    assert places.finder(None)("Diu").id == 4, "a place of its own comes before the name of the whole"


SAID = Known({1: ("India", None, 1), 2: ("Uttar Pradesh", 1, 3), 3: ("Himachal Pradesh", 1, 3), 4: ("Lakecity", 2, 1), 5: ("Lake", 3, 1), 6: ("Twintown", 2, 1), 7: ("Twintown", 3, 1),
              8: ("Odisha", 1, 1)})


@pytest.mark.parametrize("text, places", [
    ("Himachal Pradesh mein ghar ki height?", ("Himachal Pradesh",)), ("height in himachal?", ("Himachal Pradesh",)), ("UP mein setback?", ("Uttar Pradesh",)),
    ("how far up can I build?", ()), ("HOW FAR UP CAN I BUILD", ()), ("a hotel in Lakecity, Uttar Pradesh", ("Uttar Pradesh", "Lakecity")),
    ("the rules of India", ()), ("parking in Twintown", ()), ("orissa and Lake", ("Odisha", "Lake")), ("the lakeside", ()), ("", ())])
def test_the_code_reads_the_names_of_known_places_itself(text, places):
    assert SAID.said_in(text) == places


def test_a_place_the_model_overlooked_is_not_asked_for_again():
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=[], asks_rule=True)
    got = Answerer(finder, model, SAID.finder(None), said_places=SAID.said_in).answer("seal", "front setback in Himachal Pradesh?", None)
    assert got.status == "answered" and finder.asked[0].place == 3
    away = Answerer(finder, model, SAID.finder(Place(2, "Uttar Pradesh")), said_places=SAID.said_in).answer("seal", "and the front setback in Himachal?", Place(2, "Uttar Pradesh"))
    assert finder.asked[-1].place == 3 and away.place.name == "Himachal Pradesh", "never the rule of the state the person works in"
    assert Answerer(finder, model, SAID.finder(None), said_places=SAID.said_in).answer("seal", "front setback?", None).status == "ask"


def test_a_place_named_in_hindi_letters_is_read_from_the_english_version():
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=[], english="front setback in Himachal Pradesh?", language="hi")
    Answerer(finder, model, SAID.finder(None), said_places=SAID.said_in).answer("seal", "हिमाचल प्रदेश में सामने कितनी जगह?", None)
    assert finder.asked[0].place == 3


def test_a_town_named_twice_is_one_place():
    places = [{"name": "Newtown", "state": "Westland"}, {"name": "NTC", "state": "Westland"}]
    finder, model = StandFinder([hit()]), StandModel(says("At least 3 m.", RULE), places=places)
    reply = Answerer(finder, model, PLACES.finder(None)).answer("seal", "front setback in Newtown (NTC)?", None)
    assert reply.status == "answered" and finder.asked[0].place == 3 and reply.place.not_held == "Newtown"


def test_a_well_known_town_never_gets_the_rules_of_the_neighbour_state():
    names = {"Khammam": {2: 9}}  # the papers of the first state name the town often, but it lies in the second
    held = Known({1: ("India", None, 1), 2: ("Andhra Pradesh", 1, 5), 3: ("Telangana", 1, 0), 4: ("Vijayawada", 2, 1)}, names)
    got = held.near("Khammam town")
    assert (got.id, got.not_held) == (3, "Khammam town") and not held.holds(got)
    assert held.near("Vijayawada").id == 4


def test_names_that_two_states_share_belong_to_none():
    from forge_memory.read.towns import STATE_OF, TWICE, state_of
    from forge_memory.read.places import STATES
    assert not TWICE & set(STATE_OF) and set(STATE_OF.values()) == set(STATES) - {"Chandigarh"}
    assert state_of("Khammam district") == "Telangana" and state_of("Bilaspur") == "" and state_of("Farport") == ""


def test_a_town_is_looked_up_in_the_state_it_really_lies_in():
    held = Known({1: ("India", None, 1), 2: ("Andhra Pradesh", 1, 5), 3: ("Telangana", 1, 4), 4: ("Vijayawada", 2, 1), 5: ("Warangal", 3, 1), 6: ("old", 2, 1), 7: ("municipal limits", 2, 1)})
    known = held.finder(held.named("Andhra Pradesh"))
    for said in ("Khammam", "Khammam, Andhra Pradesh"):
        assert (known(said).name, known(said).not_held) == ("Telangana", "Khammam")
    assert known("Warangal, Andhra Pradesh").id == 5 and known("Vijayawada").id == 4
    assert known("Smallville").name == "Andhra Pradesh"  # nobody knows it: the state we are in, and the answer says so
    assert held.said_in("height of a house in the old city within municipal limits of Vijayawada") == ("Vijayawada",)  # "old" is no place
