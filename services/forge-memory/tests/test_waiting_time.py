"""The best pages come before the answer, talks that do not need each other go side by side, and the bench counts what people wait for."""

from __future__ import annotations

import time

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer import diary
from forge_memory.answer.engine import Answerer
from forge_memory.answer.side import side_by_side
from forge_memory.exam.bench import crowd, summary
from test_answer import HERE, StandFinder, StandModel, hit, says

RULE = "The front gap is 3 m."


def test_the_best_pages_are_shown_before_our_model_begins_to_read_them():
    shown = []

    class Slow(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            assert shown or "language" in form["properties"], "nothing was shown before the reading began"
            return super().ask(system, question, form, longest=longest)

    got = Answerer(StandFinder([hit(1, RULE)]), Slow(says("3 m.", RULE)), {}.get).answer("seal", "Front gap?", HERE, show=shown.append)
    assert got.status == "answered" and [[page.page for page in pages] for pages in shown] == [[4]]


def test_a_screen_that_fails_or_a_question_without_a_place_changes_nothing():
    def broken(hits):
        raise RuntimeError("closed")

    ask = lambda here: Answerer(StandFinder([hit(1, RULE)]), StandModel(says("3 m.", RULE), asks_rule=True), {}.get).answer("seal", "Front gap?", here, show=broken)  # noqa: E731
    assert ask(HERE).status == "answered" and ask(None).status == "ask"


def test_side_by_side_keeps_the_order_the_diary_and_the_first_failure():
    pages = diary.begin()

    def job(n):
        time.sleep(0.05 * (3 - n))
        diary.note("job", n=n)
        return n

    begun = time.monotonic()
    assert side_by_side([lambda n=n: job(n) for n in range(3)], 3) == [0, 1, 2] and time.monotonic() - begun < 0.29
    assert {one["n"] for one in pages} == {0, 1, 2}
    with pytest.raises(KeyError):
        side_by_side([lambda: {}["x"], lambda: 1], 2)


def test_an_answer_is_the_same_whether_its_checks_go_side_by_side_or_not():
    rule = "6.1 A balcony may project up to 1.2 m.\n6.2 Provided that it is not less than 2.5 m above the ground."
    one, three = (Answerer(StandFinder([hit(1, rule)]), StandModel(says("Up to 1.2 m.", "A balcony may project up to 1.2 m.")), {}.get, at_once=n).answer("seal", "Balcony?", HERE) for n in (1, 3))
    assert one.text == three.text and one.warnings == three.warnings


def test_the_bench_lets_all_start_together_and_counts_failures():
    rows = crowd(lambda question, hear: (hear([]), time.sleep(0.05), {"status": question["status"], "mark": "right", "talks": {"where": [2, 4.0]}})[-1], [{"status": "answered"}, {"status": "no_model"}], people=3, each=2, keep=(kept := []).append)
    got = summary(rows)
    assert len(kept) == 6 and got["right"] == 6 and got["talks_each"] == 2 and got["seconds_by_talk"] == {"where": 4.0}
    assert got["asked"] == 6 and got["failed"] == 3 and not got["passed"] and got["pages_95"] <= 0.1
    assert summary([{"pages": 1.0, "answer": 20.0, "status": "answered"}] * 20)["passed"]
    assert not summary([{"pages": 1.0, "answer": 31.0, "status": "answered"}] * 20)["passed"]
    assert not summary([{"pages": None, "answer": 5.0, "status": "answered"}] * 20)["passed"]
