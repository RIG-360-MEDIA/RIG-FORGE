"""What is not settled is said: open points about the papers of an answer, and papers that nobody could sort for sure."""

from __future__ import annotations

from dataclasses import replace

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer
from test_answer import HERE, StandFinder, StandModel, hit, says

RULE = "The front gap of a house shall be 3 m."


def test_an_open_point_stands_under_the_answer_and_under_not_found():
    seen = []

    def unsettled(seal, files, place):
        seen.append(list(files))
        return ["Two papers claim to be the rule of today."]

    good = Answerer(StandFinder([hit(1, RULE)]), StandModel(says("3 m.", RULE)), {}.get, unsettled=unsettled).answer("seal", "Front gap of a house?", HERE)
    none = Answerer(StandFinder([hit(1, RULE)]), StandModel(says("", "", verdict="not_there")), {}.get, unsettled=unsettled).answer("seal", "Lift size?", HERE)
    assert good.status == "answered" and "Two papers claim" in good.warnings[-1] and seen[0] == [hit(1, RULE).file]
    assert none.status == "not_found" and "Two papers claim" in none.warnings[-1] and seen[1] == []


def test_trouble_with_the_open_points_never_costs_the_answer():
    def broken(*_):
        raise RuntimeError("away")

    got = Answerer(StandFinder([hit(1, RULE)]), StandModel(says("3 m.", RULE)), {}.get, unsettled=broken).answer("seal", "Front gap of a house?", HERE)
    assert got.status == "answered"


def test_a_paper_that_is_not_sorted_is_named_when_it_speaks_of_the_thing_and_never_used():
    class Finder(StandFinder):
        def unsorted(self, seal, ask):
            return [replace(hit(8, "The front gap of a house shall be 9 m."), page=7, paper="Loose Leaf"), replace(hit(9, "Lamps hang in the hall."), paper="Lamp Leaf")]

    got = Answerer(Finder([hit(1, RULE)]), StandModel(says("3 m.", RULE)), {}.get).answer("seal", "Front gap of a house?", HERE)
    text = " ".join(got.warnings)
    assert got.status == "answered" and "Loose Leaf" in text and "page 7" in text and "Lamp Leaf" not in text and "9 m" not in f"{got.text} {text}"
