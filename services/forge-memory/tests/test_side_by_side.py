"""What two papers say differently, rules of an earlier day, a place nobody named, and what "not found" must tell."""

from __future__ import annotations

from datetime import date

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.clash import clashes
from forge_memory.answer.days import day_of
from forge_memory.answer.engine import Answerer
from forge_memory.answer.fits import case_of
from forge_memory.answer.place import Place
from forge_memory.search.shelf import Paper
from test_answer import HERE, StandFinder, StandModel, hit, says

OLD = "4. The width of the staircase in a residential building shall be not less than 1.0 m."
NEW = "9. The width of the staircase in a residential building shall be not less than 1.2 m."


def ask(hits, model=None, question="How wide must the stairs of a house be?", here=HERE, **more):
    return Answerer(StandFinder(hits), model or StandModel(says("At least 1.0 m.", OLD)), {}.get, **more).answer("seal", question, here)


def test_two_papers_that_differ_are_shown_side_by_side_with_the_newer_one_named():
    got = ask([hit(1, OLD), hit(2, NEW, paper="Sample Fire Rules", dated=date(2023, 1, 5), page=9)])
    line = next(line for line in got.warnings if "do not agree" in line)
    assert "1.0 m" in line and "1.2 m" in line and "page 9" in line and "newer one is Sample Fire Rules" in line


@pytest.mark.parametrize("other", [
    hit(2, OLD.replace("4.", "7.")),  # the same figure
    hit(2, "The width of the corridor in a school shall be not less than 1.8 m."),  # another thing
    hit(2, NEW, place=99),  # another town
    hit(2, NEW, file="f1"),  # the same paper: another case of the same rule
    hit(2, NEW.replace("residential building", "industrial building")),
    hit(2, "― 9. The width of the staircase in a residential building shall be not less than 1.0 m.")])
def test_what_is_no_clash_is_not_told(other):
    assert not any("do not agree" in line for line in ask([hit(1, OLD), other]).warnings)


def test_a_change_that_belongs_to_the_rule_is_no_clash():
    first = hit(1, OLD, changes=(2,))
    model = StandModel(says("At least 1.0 m.", OLD))
    assert not any("do not agree" in line for line in ask([first, hit(2, NEW, code="change")], model).warnings)


def test_rows_of_two_tables_with_the_same_titles_are_compared():
    top = "| Plot area (sq.m) | Front open space (m) | Rear open space (m) |\n|---|---|---|\n"
    one, two = hit(1, top + "| 100 to 200 | 2.5 | 1.5 |", kind="table"), hit(2, top + "| 100 to 200 | 3.0 | 1.5 |", kind="table")
    got = ask([one, two], StandModel(says("2.5 m in front.", "| 100 to 200 | 2.5 | 1.5 |")), "Front open space for a 150 sq m plot?")
    assert any("do not agree" in line and "3.0" in line for line in got.warnings)
    assert clashes(got.parts, [two], case_of("front?"))[0].other.file == "f2"


USES = "| S.No | Use | FAR | Ground coverage (%) |\n|---|---|---|---|\n"


@pytest.mark.parametrize("theirs, told", [
    ("| 4 | R&D | 4.25 | 35 |", False),  # the same serial number, another thing
    ("| 9 | Group Housing | 4.25 | 35 |", False),  # another FAR, but the asked ground coverage is the same
    ("| 9 | Group Housing | 5.5 | 40 |", True)])
def test_a_row_is_known_by_its_name_and_only_the_figure_that_was_used_counts(theirs, told):
    one, two = hit(1, USES + "| 4 | Group Housing | 5.5 | 35 |", kind="table"), hit(2, USES + theirs, kind="table")
    got = ask([one, two], StandModel(says("The ground coverage is 35%.", "| 4 | Group Housing | 5.5 | 35 |")), "Ground coverage for group housing?")
    assert any("do not agree" in line for line in got.warnings) is told


@pytest.mark.parametrize("text, day, known", [
    ("2018-03-15", date(2018, 3, 15), "day"), ("2018", date(2018, 7, 1), "year"), ("2018-03", date(2018, 3, 15), "month"), ("2026", date(2026, 2, 1), "year"), ("", None, ""),
    ("2018-13-01", None, "unclear"), ("2018-02-30", None, "unclear"), ("last year", None, "unclear"), ("2031-01-01", None, "unclear"), ("1890", None, "unclear")])
def test_the_day_of_an_approval(text, day, known):
    assert day_of(text, today=date(2026, 2, 1)) == (day, known)


def test_a_project_of_an_earlier_year_gets_the_rules_of_its_time_and_is_told_so():
    finder = StandFinder([hit(1, OLD)])
    got = Answerer(finder, StandModel(says("At least 1.0 m.", OLD), asked_day="2018"), {}.get).answer("seal", "My plan was approved in 2018. How wide must the stairs be?", HERE)
    assert finder.asked[0].day == "2018-07-01"
    assert any("not those of today" in line for line in got.warnings) and any("no exact day" in line for line in got.warnings)


def test_a_day_that_can_not_be_read_is_never_silently_today():
    got = Answerer(StandFinder([hit(1, OLD)]), StandModel(says("At least 1.0 m.", OLD), asked_day="2018-02-30"), {}.get).answer("seal", "Approved on 30 February 2018. Stairs?", HERE)
    assert any("could not read the day" in line for line in got.warnings)


def test_the_home_state_is_never_taken_in_silence():
    rule = StandModel(says("At least 1.0 m.", OLD), asks_rule=True)
    assert any("You named no place" in line and "Sample State" in line for line in ask([hit(1, OLD)], rule).warnings)
    named = StandModel(says("At least 1.0 m.", OLD), asks_rule=True, places=[{"name": "Sample State", "state": ""}])
    got = Answerer(StandFinder([hit(1, OLD)]), named, {"Sample State": HERE}.get).answer("seal", "How wide must stairs be in Sample State?", HERE)
    assert not any("You named no place" in line for line in got.warnings)


def test_a_town_that_only_the_papers_know_is_seen_in_the_question():
    town = Place(9, "Far State", not_held="Lowtown")
    got = Answerer(StandFinder([hit(1, OLD)]), StandModel(says("At least 1.0 m.", OLD), asks_rule=True), {}.get, near_place={"Lowtown": town}.get).answer("seal", "How wide must stairs be in Lowtown?", HERE)
    assert got.place.name == "Far State" and any("Lowtown" in line for line in got.warnings)


NOTHING = StandModel({"verdict": "not_there", "detail": "", "parts": []})


def paper(n, code="latest"):
    return Paper(n, f"Rules number {n}", "", 7, "", code, "", date(2000 + n, 1, 1), 1, 9)


def test_not_found_says_what_was_looked_through_and_what_is_not_there():
    shelf = [paper(n) for n in range(1, 8)] + [paper(9, "draft")]
    got = ask([hit(1, "Lamps are lit at dusk.")], NOTHING, papers=lambda seal, place, day: shelf)
    assert got.status == "not_found" and "7 papers" in got.text and "Rules number 1 (2001)" in got.text and "and 2 more" in got.text and "number 9" not in got.text
    town = ask([hit(1, "Lamps are lit at dusk.")], NOTHING, here=Place(7, "Sample State", not_held="Lowtown"), papers=lambda seal, place, day: [])
    assert "Of Lowtown itself we hold no paper" in town.text and "no paper that counts" in town.text


def test_a_list_that_can_not_be_read_changes_nothing():
    def broken(seal, place, day):
        raise RuntimeError("away")

    assert ask([hit(1, "Lamps are lit at dusk.")], NOTHING, papers=broken).text.startswith("I did not find this")
