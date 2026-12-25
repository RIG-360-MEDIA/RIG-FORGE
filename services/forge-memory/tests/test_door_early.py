"""Early pages wait with the ticket: the later list takes the place of the first, only for the one who asked."""

from __future__ import annotations

import threading
import time

import pytest

pytest.importorskip("fastapi")

from forge_memory.door.app import _early  # noqa: E402
from forge_memory.door.waiting import Waiting  # noqa: E402
from forge_memory.search.found import Hit  # noqa: E402


def test_the_ticket_shows_the_later_list_only_to_its_owner():
    waiting, go, shown = Waiting(1), threading.Event(), threading.Event()

    def work(tell, show):
        show([{"piece": 1}])
        show([{"piece": 2}])
        shown.set()
        go.wait(5)
        return {"text": "done"}

    ticket = waiting.start("one", "u", work)
    assert shown.wait(5)
    assert waiting.look("one", "u", ticket)["pages"] == [{"piece": 2}]
    assert waiting.look("one", "other", ticket) is None and waiting.look("two", "u", ticket) is None
    go.set()
    for _ in range(100):
        if waiting.look("one", "u", ticket)["state"] == "done":
            break
        time.sleep(0.05)
    assert waiting.look("one", "u", ticket)["reply"] == {"text": "done"}


def test_early_pages_only_from_an_answerer_that_has_them_and_never_of_the_office():
    assert _early(lambda seal, question, here, tell=None: None, lambda pages: None) == {}
    got: list = []
    early = _early(lambda seal, question, here, tell=None, show=None: None, got.append)
    office = Hit.__new__(Hit)
    object.__setattr__(office, "origin", "office")
    early["show"]([office])
    assert got == [[]]
