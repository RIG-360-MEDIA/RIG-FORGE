"""Ready figures out of plain sentences, and what later papers do to a figure."""

from decimal import Decimal as D

import pytest
from made_figures import named, table

from forge_memory.figures.changes import GONE, MAYBE, later, swaps_in, worked_in  # noqa: F401
from forge_memory.figures.labels import NOTHING, NotOfTheForm
from forge_memory.figures.sentence import Passage, ask_model, question_for, read_passage, spots_of, worth_asking
from forge_memory.figures.steps import as_range
from forge_memory.figures.walk import walk


def read(body, **names):
    one = Passage(1, body)
    return read_passage(one, {spot.letter: names.get(spot.letter, NOTHING) for spot in spots_of(one)[1]})


def test_the_model_only_sees_letters_and_the_figure_comes_from_the_page():
    body = "The front open space of residential plots above 500 sq m shall not be less than 4.5 m."
    assert "[A] 500 sq m" in question_for(Passage(1, body)) and "[B] 4.5 m" in question_for(Passage(1, body)) and worth_asking(Passage(1, body))
    one, = read(body, A="plot size", B="front gap").entries
    assert (one.num, one.unit, one.printed, as_range(one.steps["plot"]), one.choices["use"], one.why, one.row) == (D("4.5"), "m", "4.5 m", "(500,)", "residential", (), None)


def test_hindi_with_its_own_digits():
    body = "५०० वर्ग मीटर से अधिक क्षेत्रफल के आवासीय भूखण्डों में अग्र सेटबैक न्यूनतम ४.५ मीटर होगा।"
    letters = {spot.value: spot.letter for spot in spots_of(Passage(1, body))[1]}
    one, = read(body, **{letters[500]: "plot size", letters[4.5]: "front gap"}).entries
    assert (one.num, one.printed, as_range(one.steps["plot"])) == (D("4.5"), "४.५ मीटर", "(500,)") and one.printed in body


@pytest.mark.parametrize(("body", "names"), [
    ("The front setback shall not be less than 3 m, except on corner plots.", {"A": "front gap"}), ("The front setback shall not be less than 3 m. Provided that 2 m may do in old lanes.", {"A": "front gap"}),
    ("The front setback shall be 3 m.", {"A": "front gap"}), ("The front setback shall not exceed 3 m.", {"A": "front gap"}), ("The front setback shall not be less than 3 m or 1/3 of the height, whichever is more.", {"A": "front gap"}),
    ("The rear setback shall not be less than 3 m.", {"A": "front gap"}), ("The front setback on plots above 500 sq m shall not be less than 3 m.", {"B": "front gap"}),
    ("The front setback in the case of plots 20 m deep shall not be less than 3 m.", {"B": "front gap", "A": "another case"})])
def test_what_is_not_the_whole_rule_is_not_ready(body, names):
    got = read(body, **names).entries
    assert got and all(one.why for one in got)


def test_a_figure_or_a_strange_name_is_an_error():
    class Says:
        name = "x"

        def __init__(self, said):
            self.said = said

        def ask(self, *_, **__):
            return self.said

    one = Passage(1, "The front setback shall not be less than 3 m.")
    for wrong in ({"A": "3 m"}, {"A": 3}, {"B": "front gap"}, {"A": "front gap", "value": "3"}):
        with pytest.raises(NotOfTheForm):
            ask_model(Says(wrong), one)


@pytest.mark.parametrize("body", ["The lift shall be 2 m wide.", "Applications go to the front desk.", "The setback is explained in Annexure 4."])
def test_most_passages_are_never_sent(body):
    assert not worth_asking(Passage(1, body))


ONE = walk(table([["Plot size (sq m)", "Front (m)"], ["up to 100", "1.5"], ["above 100", "3"]], title="Setbacks for residential buildings"), named(["plot size", "front gap"])).entries


def change(text, action="replace", sure=True, piece=9):
    return [{"piece": piece, "sure": sure, "kind": "table", "action": action}], {piece: text}


def test_one_figure_in_place_of_another():
    assert swaps_in('for the figures "3 m", the figures "4 m" shall be substituted') == [("3 m", "4 m")] and swaps_in('अंक "3" के स्थान पर अंक "4" प्रतिस्थापित किया जायेगा') == [("3", "4")]
    got = worked_in(ONE, later(*change('In Table 7, for the figure "3", the figure "3.6" shall be substituted.')))
    assert [(one.printed, one.num, one.proof_piece, one.changed_by, one.why) for one in got] == [("1.5", D("1.5"), None, (), ()), ("3.6", D("3.6"), 9, (9,), ())]


@pytest.mark.parametrize("text", ['for the figure "7", the figure "8" shall be substituted', 'for the words "up to 100", the words "up to 150" shall be substituted', 'for the figure "3", the figures "3 or 4" shall be substituted'])
def test_a_swap_that_does_not_hit_one_figure_leaves_nothing_ready(text):
    assert all(one.why for one in worked_in(ONE, later(*change(text))))


def test_a_new_text_a_deletion_an_unsure_change_and_an_addition():
    assert later(*change("Table 7 shall be substituted by the following:")).gone and later(*change("Table 7 shall be omitted.", "delete")).gone
    for what in (change("Table 7 shall be omitted.", "delete", sure=False), change("After Table 7 the following note shall be inserted", "insert")):
        assert not later(*what).gone and all(one.why for one in worked_in(ONE, later(*what)))
