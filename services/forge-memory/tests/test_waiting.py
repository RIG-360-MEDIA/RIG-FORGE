"""A long question gets a ticket. Only the one who asked can use it, and nobody can fill the line for all others."""

from __future__ import annotations

import threading
import time

import pytest

from forge_memory.door.rooms import Busy
from forge_memory.door.waiting import TooMany, Waiting


def ready(room: Waiting, firm: str, person: str, ticket: str) -> dict:
    until = time.monotonic() + 5
    while time.monotonic() < until:
        got = room.look(firm, person, ticket)
        if got and got["state"] in ("done", "failed"):
            return got
        time.sleep(0.01)
    raise AssertionError("it never got ready")


def test_an_answer_is_picked_up_with_its_ticket_also_twice():
    room = Waiting(1)
    ticket = room.start("one", "1", lambda tell, show: {"text": "yes"})
    assert ready(room, "one", "1", ticket) == {"state": "done", "steps": [], "pages": [], "reply": {"text": "yes"}}
    assert room.look("one", "1", ticket)["reply"] == {"text": "yes"}  # the line may break while it is sent


def test_a_ticket_of_somebody_else_is_no_ticket():
    room = Waiting(1)
    ticket = room.start("one", "1", lambda tell, show: {})
    ready(room, "one", "1", ticket)
    assert room.look("two", "1", ticket) is None and room.look("one", "2", ticket) is None and room.look("one", "1", "guess") is None


def test_the_steps_can_be_seen_while_it_works():
    room, go, told = Waiting(1), threading.Event(), threading.Event()

    def work(tell, show):
        tell(["front gap in North"])
        show([{"paper": "Rules", "page": 7}])
        told.set()
        go.wait(5)
        return {}

    ticket = room.start("one", "1", work)
    told.wait(5)
    assert room.look("one", "1", ticket) == {"state": "working", "steps": ["front gap in North"], "pages": [{"paper": "Rules", "page": 7}]}
    behind = room.start("one", "2", lambda tell, show: {})
    assert room.look("one", "2", behind) == {"state": "waiting", "steps": [], "pages": []}
    go.set()
    ready(room, "one", "1", ticket)
    ready(room, "one", "2", behind)


def test_one_person_can_not_fill_the_line_and_the_line_has_an_end():
    room, go = Waiting(1, each=2, line=3), threading.Event()
    slow = lambda tell, show: go.wait(5) and {}  # noqa: E731
    first = [room.start("one", "1", slow) for _ in range(2)]
    with pytest.raises(TooMany):
        room.start("one", "1", slow)
    room.start("two", "1", slow)  # the same number in another firm is another person
    with pytest.raises(Busy):
        room.start("one", "3", slow)
    go.set()
    for ticket in first:
        ready(room, "one", "1", ticket)
    room.start("one", "1", lambda tell, show: {})  # finished ones do not count


def test_a_failure_is_told_without_the_reason_from_inside():
    room = Waiting(1)

    def work(tell, show):
        raise RuntimeError("password=secret")

    got = ready(room, "one", "1", room.start("one", "1", work))
    assert got["state"] == "failed" and "secret" not in str(got) and got["code"] == 500


def test_old_answers_are_thrown_away():
    clock = [0.0]
    room = Waiting(1, keep=60, now=lambda: clock[0])
    ticket = room.start("one", "1", lambda tell, show: {})
    ready(room, "one", "1", ticket)
    clock[0] = 61
    assert room.look("one", "1", ticket) is None


def test_a_day_has_a_limit_for_one_person_and_starts_again_tomorrow():
    clock = [0.0]
    room = Waiting(1, a_day=2, now=lambda: clock[0])
    for _ in range(2):
        ready(room, "one", "1", room.start("one", "1", lambda tell, show: {}))
    with pytest.raises(TooMany):
        room.start("one", "1", lambda tell, show: {})
    room.start("one", "2", lambda tell, show: {})
    clock[0] = 86401
    room.start("one", "1", lambda tell, show: {})
