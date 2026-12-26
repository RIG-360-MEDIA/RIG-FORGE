"""A table is only as good as its second look: a sure one may be used, one that is not sure is shown and gives no figure, one that nobody looked at says so."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.check import _figures
from forge_memory.answer.engine import Answerer
from forge_memory.answer.sums import CannotSum, calculate
from forge_memory.search.looked import HIDDEN, states, with_states, without_values
from test_answer import HERE, StandFinder, StandModel, hit, says

BODY = "\n".join(["Table 4: front setback of houses, all in metres", "| Plot size in sq m | Front setback | Side setback |", "| --- | --- | --- |", "| 200 to 300 | 3.0 | 2.0 |",
                  "| corner plots of any size | five | Nil |", "| Group housing schemes | 6.0 (unclear) | Not permitted |"])
ROW, HIDDEN_ROW = "| 200 to 300 | 3.0 | 2.0 |", f"| {HIDDEN} | {HIDDEN} | {HIDDEN} |"
QUESTION = "Front setback for a plot of 250 sq m?"


def table(state=None):
    found = hit(1, BODY, kind="table", page=7)
    return with_states([found], {1: state} if state else {})[0]


def ask(source, words, text="3 m in front.", **more):
    return Answerer(StandFinder([source]), StandModel(says(text, words, **more)), {}.get).answer("seal", QUESTION, HERE)


def test_no_value_is_left_in_a_table_that_is_not_sure():
    bare = without_values(BODY)
    assert not _figures(bare) and "Nil" not in bare and "Not permitted" not in bare and "unclear" not in bare
    assert "Front setback" in bare and "corner plots of any size" in bare and "Group housing schemes" in bare and len(bare.split("\n")) == len(BODY.split("\n"))


def test_a_sure_table_gives_its_figure_and_no_warning():
    got = ask(table("good"), ROW)
    assert got.status == "answered" and "3 m" in got.text and not got.warnings


@pytest.mark.parametrize("state", ["differs", "picture only"])
def test_a_table_that_is_not_sure_is_shown_and_gives_no_figure(state):
    got = ask(table(state), HIDDEN_ROW, "It stands in the table.")
    assert got.status == "answered" and got.parts[0].source.page == 7 and "could not be read for certain" in got.text and "page 7" in got.text
    assert not _figures(got.text.replace("page 7", "")) - {"250"}


@pytest.mark.parametrize("state", ["differs", "picture only"])
def test_a_figure_the_model_makes_up_for_such_a_table_never_goes_out(state):
    for words in (HIDDEN_ROW, ROW):
        got = ask(table(state), words)
        assert "3 m" not in got.text and "3.0" not in got.text


def test_when_nothing_is_found_the_person_is_told_to_look_at_the_table():
    got = ask(table("picture only"), "", "", verdict="not_there")
    assert got.status == "not_found" and "page 7" in got.text.split("\n")[0] and got.closest[0].page == 7


def test_a_table_nobody_looked_at_is_used_and_says_that_it_is_not_checked():
    got = ask(table(), ROW)
    assert got.status == "answered" and "3 m" in got.text and any("not been checked" in line and "page 7" in line for line in got.warnings)


def test_running_text_that_was_taken_for_a_table_needs_no_warning():
    assert not ask(table("no table"), ROW).warnings


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def execute(self, _, values):
        return [(piece, *self.rows[piece], *("", 2, {})[len(self.rows[piece]) - 2:]) for piece in values[1] if piece in self.rows]


@pytest.mark.parametrize(("first", "second", "wanted"), [("good", "good", "good"), ("differs", "good", "differs"), ("good", "differs", "differs"), ("picture only", "good", "picture only")])
def test_the_part_on_the_next_page_is_no_surer_than_the_part_that_has_the_titles(first, second, wanted):
    assert states(Rows({1: (first, None), 2: (second, 1)}), "seal", [2]) == {2: wanted}
    assert states(Rows({1: (first, None), 2: (second, 1)}), "seal", [1]) == {1: first}


def test_a_torn_table_whose_first_part_was_not_looked_at_is_not_checked():
    assert states(Rows({2: ("good", 1)}), "seal", [2]) == {2: ""}


CELLS = {"open": [[3, 1]], "heads": 1}


@pytest.mark.parametrize("why", ["1 cells differ or are not proved", "some cells are open", "2 cells have a word that the readers spell differently; cells at the page turn are open"])
def test_when_only_single_cells_are_open_the_others_count(why):
    assert states(Rows({1: ("differs", None, why, 2, CELLS)}), "seal", [1]) == {1: "partly"}
    got = ask(table("partly"), ROW)
    assert got.status == "answered" and "3 m" in got.text and any("left out" in line and "page 7" in line for line in got.warnings)


@pytest.mark.parametrize(("why", "readers", "cells"), [
    ("it goes on from another page, and the headings of that page were not found", 2, CELLS), ("some cells are open; the headings may go on below", 2, CELLS),
    ("no second reader saw this table; some cells are open", 2, CELLS), ("some cells are open", 1, CELLS), ("some cells are open", 2, {"open": [[0, 1]], "heads": 1}),
    ("1 cells differ or are not proved", 2, {"open": [], "heads": 1}), ("only headings were read", 2, {"open": [], "heads": 4})])
def test_a_table_with_a_doubtful_heading_or_one_reader_stays_shut(why, readers, cells):
    assert states(Rows({1: ("differs", None, why, readers, cells)}), "seal", [1]) == {1: "differs"}


def test_a_part_under_a_partly_open_first_part_counts():
    rows = Rows({1: ("differs", None, "some cells are open", 2, CELLS), 2: ("good", 1)})
    assert states(rows, "seal", [2]) == {2: "good"}


@pytest.mark.parametrize("words", [ROW, HIDDEN_ROW])
def test_no_sum_is_made_with_a_figure_from_such_a_table(words):
    call = {"kind": "sum", "formula": "a * 2", "inputs": [{"name": "a", "value": "3.0", "unit": "m", "source": 1, "words": words}], "unit": "m", "what": "both gaps"}
    with pytest.raises(CannotSum):
        calculate(call, {1: table("differs")}.get, QUESTION)
