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
from forge_memory.read.noted import card_of  # noqa: E402
from test_door import Caller, QuotingModel  # noqa: E402
from test_search import WordEmbedder, lib, world  # noqa: E402, F401

TODAY = date(2026, 12, 25)


@pytest.fixture(scope="module")
def places(world):  # noqa: F811
    return {name: world.lib.place(name) for name in ("Undated state", "Year state")}


@pytest.fixture(scope="module")
def caller(settings, world, office, places):  # noqa: F811
    plan = Plan(world.lib.database, world.name, {"one": FirmRoom("one", office.firm.database, office.name, False)})
    key = secrets_store.make(settings.secrets_dir, office.firm.database, "door.key")
    return Caller(TestClient(create_app(Door(settings, plan, QuotingModel(), WordEmbedder(), desks=1, wait=30))), key, "one")


def test_an_answer_from_a_paper_without_a_readable_date_says_so(caller, world, places):  # noqa: F811
    place = places["Undated state"]
    words = settle(date(2021, 4, 1), {1: "Undated state rules. Rule for the parapet: one metre."}, TODAY, "undated rules")[1]
    assert words.startswith(NOT_SHOWN) and settle(date(2021, 4, 1), {1: "NOTIFICATION\nDated: 01.04.2021"}, TODAY, "undated rules")[1] == ""
    paper = world.rule(place, "undated rules", "main", "2021-04-01", "rule for the parapet: height one metre", notes=[{"kind": "warning", "words": words}])
    Worker(world.con, world.store, WordEmbedder(), world.build).run_until_quiet()
    reply = caller.ask("rule for the parapet height", place={"number": place}).json()
    assert reply["status"] == "answered", reply
    used = world.con.execute("SELECT r.hash FROM piece p JOIN reading r ON r.id = p.reading_id WHERE p.id = %s", (reply["parts"][0]["source"]["piece"],)).fetchone()[0]
    assert used == paper
    assert any(NOT_SHOWN in line and "not proven" in line for line in reply["warnings"]), reply["warnings"]


def test_a_text_that_prints_only_a_year_shows_the_year_and_never_a_day(caller, world, places):  # noqa: F811
    place = places["Year state"]
    card = card_of({"id": "x", "law": "Year Building Act, 2007", "place": "", "role": "consolidated", "stage": "final", "dated": "2007-04-05", "text_upto": "2020-01-01",
                    "upto_year_only": True, "replaces": [], "replaced_by": "", "sure": True, "number": None, "topics": [], "why": "", "state": "Year state"}, {1: ""})
    paper = world.rule(place, "year building act", "consolidated", "2007-04-05", "rule for the chimney: height two metres", text_date="2020-01-01",
                       proof=list(card.proof), notes=list(card.notes))
    Worker(world.con, world.store, WordEmbedder(), world.build).run_until_quiet()
    raw = caller.ask("rule for the chimney height", place={"number": place})
    assert raw.status_code == 200, raw.text
    reply = raw.json()
    assert reply["status"] == "answered" and reply["parts"][0]["source"]["dated"] is None, reply
    assert "2020-01-01" not in raw.text and any("2020" in line and "the day is not printed" in line for line in reply["warnings"]), raw.text
    with world.lib.login("chat") as con:
        code, words, dated = con.execute("SELECT code, words, dated FROM list_papers(%s, %s)", (world.seal(), place)).fetchone()
        own = con.execute("SELECT dated, words FROM open_rules(%s, %s, %s)", (world.seal(), [reply["parts"][0]["source"]["piece"]], place)).fetchone()
    assert (code, dated, own[0]) == ("latest", None, None) and words.startswith("latest final text we hold, with changes up to the year 2020") and "2020-01-01" not in own[1]
    assert paper
