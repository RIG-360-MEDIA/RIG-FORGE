"""The rule often stands in the sentence right above a table. The model is shown that sentence, so it may copy it."""

from dataclasses import replace

from test_answer import hit

from forge_memory.answer.check import check

LEAD = "Rain water harvesting is mandatory for all sizes of plots, which are more than 115 square meters in area."
TABLE = replace(hit(1, "| Use | Provision |\n|---|---|\n| Houses | Recharge pit of 2 cubic meters |"), kind="table", lead=LEAD)
ASKED = "From what plot size is rain water harvesting needed?"


def part(text, words):
    return [{"source": 1, "text": text, "words": words}]


def test_the_sentence_above_a_table_can_be_the_proof():
    good, wrong = check(part("For plots of more than 115 sq m.", LEAD), [TABLE], ASKED)
    assert not wrong and good[0].source.piece == TABLE.piece and good[0].words == LEAD


def test_a_sentence_that_stands_nowhere_is_still_refused():
    good, wrong = check(part("For plots of more than 90 sq m.", LEAD.replace("115", "90")), [TABLE], ASKED)
    assert not good and "do not stand in source 1" in wrong[0]


def test_a_row_of_the_table_is_still_read_as_a_row():
    good, wrong = check(part("Houses need a recharge pit of 2 cubic meters.", "| Houses | Recharge pit of 2 cubic meters |"), [TABLE], ASKED)
    assert not wrong and good[0].source is TABLE
