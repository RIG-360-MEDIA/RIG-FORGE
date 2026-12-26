"""Bhubaneswar has its book of 2018 (base ratio 2.00); the state's rules of 2020 were changed in 2025 (5.00). The old figure must never stand alone."""

from dataclasses import replace
from datetime import date

from test_answer import StandFinder, StandModel, hit, says

from forge_memory.answer.above import from_above, newer_rules, says_otherwise
from forge_memory.answer.check import Part
from forge_memory.answer.engine import Answerer
from forge_memory.answer.place import Place

TOWN = Place(7, "Bhubaneswar", state="Odisha")
OLD = replace(hit(1, "Road 18 m: base FAR 2.00"), of_place="Bhubaneswar", dated=date(2018, 5, 26))
NEW = replace(hit(2, "For commercial buildings on roads of 18 m or more the base FAR shall be 5.00"), of_place="Odisha", dated=date(2025, 2, 1))
OLDER = replace(hit(3, "base FAR 1.5"), of_place="Odisha", dated=date(2010, 1, 1))
AWAY = replace(hit(4, "base FAR 3"), of_place="Cuttack", dated=date(2026, 1, 1))


def point(text, source):
    return Part(text, source.body, source)


def test_the_newer_rules_of_the_state_are_read_and_no_others():
    assert newer_rules(TOWN, [point("2.00", OLD)], [OLD, NEW, OLDER, AWAY]) == [NEW]
    assert newer_rules(TOWN, [point("2.00", OLD), point("5.00", NEW)], [OLD, NEW]) == [], "the answer has them already"
    assert newer_rules(Place(1, "Odisha"), [point("2.00", OLD)], [NEW]) == [] and newer_rules(None, [point("2.00", OLD)], [NEW]) == []
    assert newer_rules(TOWN, [point("2.00", replace(OLD, dated=date(2026, 1, 1)))], [NEW]) == [], "the town's own book is the newest"


def test_another_figure_is_told_and_the_same_one_is_not():
    ours = [point("Base FAR 2.00 on a road of 18 m", OLD)]
    assert says_otherwise(ours, [point("Base FAR 5.00 on roads of 18 m", NEW)], "18 m road, base FAR?")
    assert not says_otherwise(ours, [point("Base FAR 2.0 on roads of 18 m", NEW)], "18 m road, base FAR?")
    assert not says_otherwise(ours, [replace(point("Base FAR 5.00", NEW), only_for="cinemas")], "base FAR?")


def test_the_model_is_asked_only_when_there_is_something_newer():
    asked = []

    def once(hits):
        asked.append(hits)
        return [point("Base FAR 5.00", NEW)]

    assert from_above(once, TOWN, [point("2.00", OLD)], [OLD, OLDER], "FAR?") == [] and not asked
    assert [part.source for part in from_above(once, TOWN, [point("2.00", OLD)], [OLD, NEW], "FAR?")] == [NEW] and asked == [[NEW]]


def test_the_whole_answer_puts_the_newer_figure_first_and_names_both_books():
    old = replace(OLD, paper="Town Book", body="On roads of 18 m the base FAR shall be 2.00", dated=date(2018, 5, 26))
    new = replace(NEW, paper="State Rules")
    model = StandModel(says("The base FAR is 2.00.", "the base FAR shall be 2.00"), says("The base FAR is 5.00.", "the base FAR shall be 5.00"))
    got = Answerer(StandFinder([old, new]), model, lambda name: None, second_look=False).answer("seal", "What base FAR for a commercial building?", TOWN)
    assert got.status == "answered" and [part.source.paper for part in got.parts][:2] == ["State Rules", "Town Book"]
    told = " ".join(got.warnings)
    assert "State Rules" in told and "Town Book" in told and got.text.index("5.00") < got.text.index("2.00")
