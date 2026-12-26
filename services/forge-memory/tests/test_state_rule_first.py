"""Somebody asks about Rajasthan and names no town. The search brings the book of Ajmer first; the general rule of the state is in the library too and must stand first."""

from dataclasses import replace

from test_answer import StandFinder, StandModel, hit, says

from forge_memory.answer.above import besides, for_everybody, general_rules, only_of_towns
from forge_memory.answer.check import Part
from forge_memory.answer.engine import Answerer
from forge_memory.answer.place import Place

STATE = Place(1, "Rajasthan")
CITY = replace(hit(1, "An office at home may take up to 35 per cent or 50 sq m of the house"), of_place="Ajmer", only_in="Ajmer", paper="Ajmer Book")
ALL = replace(hit(2, "An office at home may take up to 35 per cent or 150 sq m of the house"), of_place="Rajasthan", only_in=None, paper="State Rules")


def point(text, source, **more):
    return Part(text, source.body, source, **more)


def test_when_the_rule_of_the_state_is_looked_for():
    ajmer = [point("up to 50 sq m", CITY)]
    assert only_of_towns(STATE, ajmer, "office at home?")
    assert not only_of_towns(STATE, ajmer, "office at home in ajmer?"), "the person spoke of that town"
    assert not only_of_towns(STATE, [*ajmer, point("up to 150 sq m", ALL)], "office?"), "the state's rule is there already"
    assert not only_of_towns(Place(7, "Kota", state="Rajasthan"), ajmer, "office?") and not only_of_towns(None, ajmer, "office?")
    assert not only_of_towns(STATE, [], "office?")


def test_only_the_rules_for_all_are_read():
    assert general_rules(STATE, [CITY, ALL, replace(ALL, of_place="India")]) == [ALL]


def test_a_town_that_says_the_same_is_not_told_twice():
    same, other = point("up to 150 sq m", CITY), point("up to 50 sq m", CITY)
    assert besides([same, other], [point("35 per cent or 150 sq m", ALL)]) == [other]


def test_the_whole_answer_gives_the_rule_of_the_state_and_does_not_ask_back():
    model = StandModel(says("Up to 35 per cent or 50 sq m.", "35 per cent or 50 sq m"), says("Up to 35 per cent or 150 sq m.", "35 per cent or 150 sq m"))
    got = Answerer(StandFinder([CITY], [ALL]), model, lambda name: None, second_look=False).answer("seal", "How much of my own house can be my office?", STATE)
    assert got.status == "answered" and got.parts[0].source.paper == "State Rules"
    assert any("general rule of Rajasthan" in line for line in got.warnings)


def test_without_a_rule_of_the_state_the_person_is_asked_for_the_town():
    model = StandModel(says("Up to 35 per cent or 50 sq m.", "35 per cent or 50 sq m"))
    got = Answerer(StandFinder([CITY], []), model, lambda name: None, second_look=False).answer("seal", "How much of my own house can be my office?", STATE)
    assert got.status == "ask" and got.missing == "place" and "Ajmer" in got.text


def test_towns_that_differ_do_not_make_the_rule_of_the_state_unsure():
    """The first reading said "it depends on the city". The state has one rule: that is the answer."""
    towns = says("Up to 50 sq m.", "35 per cent or 50 sq m", verdict="depends", detail="the city")
    model = StandModel(towns, says("Up to 35 per cent or 150 sq m.", "35 per cent or 150 sq m", verdict="depends", detail="how high it is"))
    got = Answerer(StandFinder([CITY], [ALL]), model, lambda name: None, second_look=False).answer("seal", "How much of my own house can be my office?", STATE)
    assert got.status == "answered" and got.parts[0].source.paper == "State Rules"


def test_the_question_is_searched_in_the_hindi_of_the_rules_too():
    """The page says "स्टिल्ट"; whoever writes "stilt" in English letters must find it all the same."""
    finder = StandFinder([ALL])
    model = StandModel(says("Up to 150 sq m.", "35 per cent or 150 sq m"), english="Office at home?", hindi="आवास में कार्यालय हेतु अनुज्ञेय क्षेत्रफल?")
    Answerer(finder, model, lambda name: None, second_look=False).answer("seal", "ghar me office kitna bada ho sakta hai?", STATE)
    assert finder.asked[0].also == ("Office at home?", "आवास में कार्यालय हेतु अनुज्ञेय क्षेत्रफल?")


def test_a_hindi_wording_that_is_not_hindi_is_left_out():
    finder = StandFinder([ALL])
    model = StandModel(says("Up to 150 sq m.", "35 per cent or 150 sq m"), english="Office at home?", hindi="none")
    Answerer(finder, model, lambda name: None, second_look=False).answer("seal", "How big may my office at home be?", STATE)
    assert finder.asked[0].also == ("Office at home?",)


def test_when_both_are_read_the_state_stands_first_and_nobody_is_asked():
    both = {"verdict": "depends", "detail": "the city", "parts": [*says("Ajmer: up to 50 sq m.", "35 per cent or 50 sq m", source=1)["parts"], *says("Up to 150 sq m.", "35 per cent or 150 sq m", source=2)["parts"]]}
    got = Answerer(StandFinder([CITY, ALL]), StandModel({**says("x", "y"), **both}), lambda name: None, second_look=False).answer("seal", "How much of my own house can be my office?", STATE)
    assert got.status == "answered" and [part.source.paper for part in got.parts] == ["State Rules", "Ajmer Book"]


def test_a_rule_for_one_kind_of_building_is_kept_when_there_is_no_other():
    tall, all_ = point("9 m", ALL, only_for="other than low-risk buildings"), point("10 m", ALL)
    assert for_everybody([tall]) == [tall] and for_everybody([tall, all_]) == [all_]


def test_two_papers_of_the_state_with_the_same_figure_ask_nothing_back():
    again = replace(ALL, piece=3, body="For an office at home 35 per cent or 150 sq m of the house is the most", paper="Older State Rules")
    both = {"verdict": "depends", "detail": "the city", "parts": [*says("Up to 150 sq m.", "35 per cent or 150 sq m", source=1)["parts"], *says("The most is 150 sq m.", "35 per cent or 150 sq m of the house is the most", source=2)["parts"],
                                                                   *says("Ajmer: up to 50 sq m.", "35 per cent or 50 sq m", source=3)["parts"]]}
    got = Answerer(StandFinder([ALL, again, CITY]), StandModel({**says("x", "y"), **both}), lambda name: None, second_look=False).answer("seal", "How much of my own house can be my office?", STATE)
    assert got.status == "answered" and got.parts[0].source.paper == "State Rules" and got.parts[-1].source.paper == "Ajmer Book"
