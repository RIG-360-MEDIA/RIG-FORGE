"""Without the model: a plain question is answered, anything else is asked back and nothing is looked up."""

from __future__ import annotations

import pytest

from forge_memory.door.pick import pick
from forge_memory.door.pick_model import pick_with
from forge_memory.door.pick_plain import plain, suggestion

PLAIN = [
    ("how many projects are on hold", 1, {"status": "ON_HOLD"}), ("show active high priority projects", 1, {"status": "ACTIVE", "priority": "HIGH"}),
    ("how many tasks are late?", 3, {"late": True}), ("my pending tasks", 3, {"status": "OPEN", "mine": True}), ("critical tasks due this week", 3, {"priority": "CRITICAL", "due": "week"}),
    ("tasks finished this month", 3, {"done": "month"}), ("completed tasks", 3, {"status": "DONE"}), ("tasks in progress", 3, {"status": "IN_PROGRESS"}),
    ("how many tickets are pending", 4, {"status": "PENDING"}), ("open tickets", 4, {"status": "OPEN"}), ("pending payments", 6, {}),
    ("who is working now", 5, {"working": True}), ("who is not working today", 5, {"working": False}), ("meetings tomorrow?", 8, {"due": "tomorrow"}),
    ("any unread emails", 9, {"status": "UNREAD"}), ("mere pending tasks dikhao", 3, {"status": "OPEN", "mine": True}),
]
FILTERS = ("status", "priority", "late", "due", "done", "working", "mine")


@pytest.mark.parametrize("text, number, want", PLAIN)
def test_a_plain_question_is_answered_with_exactly_its_filters(text, number, want):
    got = pick_with(None, text)
    assert [ask.number for ask in got.asks] == [number] and not got.unsure
    args = {key: value for key, value in got.asks[0].args.items() if key in FILTERS and (value is not False or key == "working")}
    if "done" in args:
        args.pop("status", None)
    assert args == want


@pytest.mark.parametrize("text, number, want", PLAIN)
def test_the_suggestion_is_plain_itself_and_reads_back_the_same(text, number, want):
    ask = pick(text).asks[0]
    said = suggestion(ask)
    assert plain(said), said
    again = pick(said).asks[0]
    assert (again.number, {k: again.args.get(k) for k in FILTERS}) == (ask.number, {k: ask.args.get(k) for k in FILTERS})


@pytest.mark.parametrize("text", ["Meena abhi kaam pe hai kya", "mera kaam is mahine complete hua kya", "river clinic wala critical kaam kab tak",
                                  "late tasks due this week", "tasks on River Clinic", "open projects", "how many tickets are open or accepted right now"])
def test_anything_else_is_asked_back(text):
    got = pick_with(None, text)
    assert not got.asks


def test_a_failing_model_asks_back_too():
    class Broken:
        name = "broken"

        def ask(self, *a, **k):
            from forge_memory.read.ask import NoAnswer

            raise NoAnswer("away")

    got = pick_with(Broken(), "Meena abhi kaam pe hai kya")
    assert not got.asks and got.unsure


def test_the_door_asks_and_looks_nothing_up():
    from forge_memory.door.facts import ask_back

    said = ask_back(pick_with(None, "mera kaam is mahine complete hua kya"))
    assert said["status"] == "ask" and said["facts"] == [] and 'Did you mean: "my ' in said["text"]
