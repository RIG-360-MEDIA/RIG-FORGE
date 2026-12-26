"""The first reading was right in most lost answers; what came after it took the figure away. Each test is one way in which that happened."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from dataclasses import replace  # noqa: E402

from forge_memory.answer.careful import in_doubt, newest  # noqa: E402
from forge_memory.answer.cases import general_first  # noqa: E402
from forge_memory.answer.check import Part, check  # noqa: E402
from forge_memory.answer.engine import Answerer, Place  # noqa: E402
from forge_memory.search.found import Ask, Found  # noqa: E402
from test_answer import StandFinder, hit, says  # noqa: E402
from test_careful import NEW, OLD, OLD_SAID, PART, Careful, reply  # noqa: E402


def _again(verdict, parts, named=()):
    return lambda question, said, language, hits: (verdict, parts, "", list(named))


def _newest(read_once, parts=(PART,)):
    return newest(read_once, lambda ask: Found([], ()), Ask("front setback?", 1), "", "en", ("answer", list(parts), "", [OLD, NEW]))[1]


def test_a_point_that_is_said_again_beside_the_new_one_stays():
    special = Part("For factories 4 m.", "for the figure 3 m the figure 4 m shall be substituted", NEW)
    assert [part.text for part in _newest(_again("answer", [PART, special]))] == ["At least 3 m.", "For factories 4 m."]


def test_the_words_of_another_point_are_still_not_said_twice():
    other = Part("Rear 2 m.", "rear setback 2 m", hit(3, "rear setback 2 m"))
    new = Part("Now 4 m.", "the figure 4 m shall be substituted", NEW)
    assert [part.text for part in _newest(_again("answer", [other, new]), (PART, other))][0] == "Now 4 m."


def test_an_old_figure_does_not_go_out_when_the_later_paper_speaks_of_it_and_could_not_be_proved():
    assert _newest(_again("answer", [], [1]))[0].overtaken == NEW
    assert _newest(_again("not_there", [], [1]))[0].overtaken is None, "the later paper speaks of something else"
    assert _newest(_again("answer", [], [0]))[0].overtaken is None


def test_the_reader_is_sent_to_the_page_of_the_later_paper():
    unproved = says("At least 9 m.", "for the figure 3 m the figure 4 m shall be substituted", 2)
    got = reply(StandFinder([OLD, NEW]), Careful(OLD_SAID, unproved))
    assert got.status == "not_found" and "3 m" not in got.text and "Sample Building (Amendment) Rules" in got.text
    assert got.closest == [NEW]


def test_a_sure_reading_gives_its_figure_and_says_what_it_hangs_on():
    got = Answerer(StandFinder([hit()]), Careful(OLD_SAID, undecided="plot width"), lambda name: None).answer("seal", "How much front setback?", Place(7, "Sample State"))
    assert got.status == "answered" and any("plot width" in line for line in got.warnings)


def test_the_rule_for_everybody_stands_before_the_special_ones():
    general, special = PART, replace(PART, text="For low-cost houses 1 m.", words="low-cost houses 1 m", only_for="low-cost houses")
    assert general_first([special, general]) == [general, special]
    assert general_first([general]) == [] and general_first([special]) == []
    assert general_first([general, replace(general, text="Or 5 m.", words="5 m"), special]) == [], "two general rules: the person must be asked"


@pytest.mark.parametrize("text, words, body", [
    ("At least 4.5 m by Table-13.", "front setback 4.5 m", "Table-13 front setback 4.5 m"),
    ("At least 1.5 m.", "front setback 1 .5 m", "The front setback 1 .5 m for every plot"),
])
def test_the_name_of_a_table_and_a_torn_figure_are_no_reason_to_refuse(text, words, body):
    parts, wrong = check([{"words": words, "source": 1, "text": text}], [hit(1, body)], "", None, "en")
    assert len(parts) == 1, wrong


def test_a_torn_figure_proves_only_the_whole_one():
    assert not check([{"words": "front setback 1 .5 m", "source": 1, "text": "At least 5 m."}], [hit(1, "The front setback 1 .5 m for every plot")], "", None, "en")[0]


def test_the_red_line_of_a_village_is_a_place_that_rules_often_leave_out():
    assert in_doubt(Place(7, "Sample State"), "house inside lal lakir") and in_doubt(Place(7, "Sample State"), "लाल लकीर के अंदर घर")
