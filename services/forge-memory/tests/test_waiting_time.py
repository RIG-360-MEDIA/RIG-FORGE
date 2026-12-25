"""The first pages come at once, talks that do not need each other go side by side, and the bench counts what people wait for."""

from __future__ import annotations

import threading
import time

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer import diary
from forge_memory.answer.engine import Answerer
from forge_memory.answer.side import side_by_side
from forge_memory.exam.bench import crowd, summary
from forge_memory.search.everyday import in_rule_words
from test_answer import HERE, StandFinder, StandModel, hit, says

RULE = "The front gap is 3 m."


def test_the_first_pages_are_shown_while_the_question_is_still_being_read():
    seen = threading.Event()

    class Slow(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "language" in form["properties"]:
                assert seen.wait(5), "the pages did not come before the model was done"
            return super().ask(system, question, form, longest=longest)

    shown = []
    got = Answerer(StandFinder([hit(1, RULE)]), Slow(says("3 m.", RULE)), {}.get).answer("seal", "Front gap?", HERE, show=lambda hits: (shown.extend(hits), seen.set()))
    assert got.status == "answered" and shown[0].page == 4 and "pages" in got.seconds
    assert len(shown) == 2, "once from the bare question, once from the question as it was understood"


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


def test_hindi_questions_get_no_page_before_they_are_understood():
    for question in ("आगे कितनी जगह छोड़नी है?", "Aage kitni jagah chhodni hai?"):
        shown = []
        got = Answerer(StandFinder([hit(1, RULE)]), StandModel(says("3 m.", RULE)), {}.get).answer("seal", question, HERE, show=shown.append)
        assert len(shown) == 1 and "pages" not in got.seconds


def test_everyday_words_become_words_of_a_rule():
    assert "rear" in in_rule_words("पीछे कितनी जगह छोड़नी है?") and "setback" in in_rule_words("peeche kitni jagah chhodni hai")
    assert "parking" in in_rule_words("kitni gadi ki jagah chahiye") and in_rule_words("What is a lamp?") == ""
