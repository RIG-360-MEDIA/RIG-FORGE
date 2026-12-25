"""The program that asks our own checks about points that are known to be right."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.exam.known import looked, numbers, read_among
from forge_memory.read.ask import NoAnswer
from test_answer import StandModel, hit, says

RULE = "The width of a corridor in a school shall be 2.4 m."
ASKED = "How wide must a corridor in a school be?"


def test_a_right_point_that_stays_and_one_that_is_overlooked():
    page, others = hit(1, RULE), [hit(n, f"Lamp {n} hangs in the hall.") for n in range(2, 16)]
    kept = looked(StandModel(), ASKED, page, RULE, "It must be 2.4 m wide.")
    assert kept["kept"]
    found = read_among(StandModel(says("2.4 m.", RULE, source=4)), ASKED, "en", page, others, 3)
    assert found == {"first": True, "found": True, "at": 3}
    blind = read_among(StandModel(says("2.4 m.", "Words that stand nowhere.")), ASKED, "en", page, others, 0)
    assert blind == {"first": False, "found": False, "at": 0}
    got = numbers([{**kept, **found}, {**kept, **blind}])
    assert got["points"] == 2 and got["thrown_out"] == 0 and got["not_there_in_the_end"] == 1


def test_without_an_answer_from_the_model_nothing_is_counted():
    class Away(StandModel):
        def ask(self, *_, **__):
            raise NoAnswer("away")

    with pytest.raises(NoAnswer):
        looked(Away(), ASKED, hit(1, RULE), RULE, "It must be 2.4 m wide.")
