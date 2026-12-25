"""Certain ties and "may belong to". All papers here are made up."""

from datetime import date

import pytest

from forge_memory.read.certain import cites_parent, is_certain

DAY = date(2017, 3, 28)


@pytest.mark.parametrize(("text", "numbers", "right"), [
    ("In the Rules issued in G.O.Ms.No.119, MA & UD, dated 28-03-2017 the following", ["G.O.Ms.No.119"], "number"),
    ("In the Rules issued on 28-03-2017 the following", ["G.O.Ms.No.119"], "date"),
    ("notified vide No. 17/17/01-5HG2/7656-60", ["17/17/01-5HG2/7656-60"], "number"),
    ("notified vide No. 17/17/01 5HG2/7656 - 60 of the department", ["17/17/01-5HG2/7656-60"], "number"),
    ("on page 119 the width is 1190", ["G.O.Ms.No.119"], ""),
    ("notification No. 1195 of the department", ["119"], ""),
    ("the Sample Rules, 2017 are amended", ["G.O.Ms.No.119"], ""),
    ("the rules of the 28th March, 2017", [], "date"),
])
def test_the_parent_is_named_by_number_or_day(text, numbers, right):
    assert cites_parent(text, numbers, [DAY]) == right


def test_the_papers_own_day_is_no_proof_of_its_parent():
    assert cites_parent("Dated 28-03-2017", [], [DAY], own=DAY) == ""


@pytest.mark.parametrize(("cited", "spot", "right"), [("number", "words", True), ("date", "number", True), ("", "words", False), ("number", "missing", False), ("number", "behind", False)])
def test_certain_needs_parent_and_spot(cited, spot, right):
    assert is_certain(cited, spot) is right
