"""A paper whose date nobody can read stays open to the chat, and the answer says so in words."""

from __future__ import annotations

from datetime import date

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
pytest.importorskip("qdrant_client")

from fastapi.testclient import TestClient  # noqa: E402

from forge_memory import secrets_store  # noqa: E402
from forge_memory.door.app import Door, create_app  # noqa: E402
from forge_memory.door.rooms import FirmRoom, Plan  # noqa: E402
from forge_memory.index.worker import Worker  # noqa: E402
from forge_memory.read.days import NOT_SHOWN, settle  # noqa: E402
from test_door import Caller, QuotingModel  # noqa: E402
from test_search import WordEmbedder, lib, world  # noqa: E402, F401

TODAY = date(2026, 12, 25)


@pytest.fixture(scope="module")
def caller(settings, world, office):  # noqa: F811
    plan = Plan(world.lib.database, world.name, {"one": FirmRoom("one", office.firm.database, office.name, False)})
    key = secrets_store.make(settings.secrets_dir, office.firm.database, "door.key")
    return Caller(TestClient(create_app(Door(settings, plan, QuotingModel(), WordEmbedder(), desks=1, wait=30))), key, "one")


def test_an_answer_from_a_paper_without_a_readable_date_says_so(caller, world):  # noqa: F811
    place = world.lib.place("Undated state")
    words = settle(date(2021, 4, 1), {1: "Undated state rules. Rule for the parapet: one metre."}, TODAY, "undated rules")[1]
    assert words.startswith(NOT_SHOWN) and settle(date(2021, 4, 1), {1: "NOTIFICATION\nDated: 01.04.2021"}, TODAY, "undated rules")[1] == ""
    paper = world.rule(place, "undated rules", "main", "2021-04-01", "rule for the parapet: height one metre", notes=[{"kind": "warning", "words": words}])
    Worker(world.con, world.store, WordEmbedder(), world.build).run_until_quiet()
    reply = caller.ask("rule for the parapet height", place={"number": place}).json()
    assert reply["status"] == "answered", reply
    used = world.con.execute("SELECT r.hash FROM piece p JOIN reading r ON r.id = p.reading_id WHERE p.id = %s", (reply["parts"][0]["source"]["piece"],)).fetchone()[0]
    assert used == paper
    assert any(NOT_SHOWN in line and "not proven" in line for line in reply["warnings"]), reply["warnings"]
