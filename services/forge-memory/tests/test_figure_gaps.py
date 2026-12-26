"""What the program could not read, or the model passed over, is told with its subject and its case, never dropped without a word."""

from __future__ import annotations

import pytest
from made_figures import named, table

from forge_memory.figures.labels import ABOUT, BY_ROW, NOTHING
from forge_memory.figures.sentence import LONGEST, Passage, never_read, read_passage, spots_of, worth_asking
from forge_memory.figures.subjects import FAR, FRONT, GAPS, REAR
from forge_memory.figures.walk import walk

ROWS = [["Plot size (sq m)", "Front setback (m)", "Rear setback (m)"], ["up to 100", "1.5", "1"], ["above 100", "3", "2"]]


def passed_over(body):
    one = Passage(1, body)
    return read_passage(one, {spot.letter: NOTHING for spot in spots_of(one)[1]}).gaps


def test_a_column_the_model_passed_over():
    gap, = walk(table(ROWS, title="Setbacks for homes"), named(["plot size", "front gap", NOTHING])).gaps
    assert (gap.col, gap.about, gap.cases) == (2, (REAR,), ()) and "saw no wanted figure in this column" in gap.why


def test_a_whole_table_the_model_took_for_something_else():
    gaps = walk(table(ROWS, title="Setbacks for homes"), named([NOTHING] * 3, about=ABOUT[-1])).gaps
    assert {gap.about for gap in gaps} == {(FRONT,), (REAR,)}
    assert not walk(table([["Item", "Fee"], ["Permit", "500"]], title="Fees"), named([NOTHING] * 2, about=ABOUT[1])).gaps


def test_a_row_the_model_passed_over():
    one = table([["Item", "Homes"], ["Front setback", "3 m"], ["Maximum FAR", "2"], ["Number of lifts", "1"]], title="Rules for homes")
    gap, = walk(one, named([NOTHING, BY_ROW], {1: "front gap", 2: NOTHING, 3: NOTHING})).gaps
    assert (gap.row, gap.about) == (2, (FAR,))


def test_a_cell_without_a_figure_brings_its_case_along():
    one = table([ROWS[0], ["up to 100", "as per plan", "1"], ROWS[2]], title="Setbacks for residential buildings")
    gap, = walk(one, named(["plot size", "front gap", "rear gap"])).gaps
    assert gap.about == (FRONT,) and gap.cases == ({"plot": {"low": None, "high": "100", "with_low": True, "with_high": True}, "use": {"choice": "residential"}},)


def test_a_sentence_the_model_passed_over():
    gap, = passed_over("The front setback of hotels shall not be less than 6 m.")
    assert gap.about == (FRONT,) and gap.cases == ({"use": {"choice": "hotel"}},) and gap.printed == "6 m"


@pytest.mark.parametrize("body", ["The width of a balcony over the front setback shall not be more than 1 m.", "A lift is needed where the height of the building is more than 15 m."])
def test_a_sentence_about_something_else_is_no_gap(body):
    assert not passed_over(body)


def test_a_passage_that_can_not_be_asked_about_is_told():
    rule = "The front setback shall not be less than 3 m."
    long = Passage(1, rule + " Other words follow." * (LONGEST // 10))
    assert worth_asking(Passage(1, rule)) and not never_read(Passage(1, rule))
    assert not worth_asking(long) and "front setback" in never_read(long) and not never_read(Passage(1, "Nothing of the kind. " * LONGEST))


def test_a_rule_that_says_neither_least_nor_greatest_is_asked_about():
    assert worth_asking(Passage(1, "The base FAR shall be 3.0 for all plots.")) and not worth_asking(Passage(1, "The width of a balcony over the setback is 1 m."))


def test_the_heading_all_round_means_every_side():
    gap, = walk(table([ROWS[0][:1] + ["Setback all round (m)"], ["up to 100", "3"]], title="Homes"), named(["plot size", NOTHING])).gaps
    assert set(gap.about) == set(GAPS)
