"""The screens beside the chat: search, papers of a place, one paper, one passage and the office files, all through the signed door."""

from __future__ import annotations

import json
from dataclasses import replace

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
pytest.importorskip("qdrant_client")

from fastapi.testclient import TestClient  # noqa: E402

from forge_memory import secrets_store  # noqa: E402
from forge_memory.db import admin  # noqa: E402
from forge_memory.door.app import Door, create_app  # noqa: E402
from forge_memory.door.rooms import FirmRoom, Plan  # noqa: E402
from forge_memory.door.sign import sign  # noqa: E402
from forge_memory.index.store import IndexStore  # noqa: E402
from forge_memory.index.worker import Worker, home_of  # noqa: E402
from forge_memory.read.places import COUNTRY  # noqa: E402
from made_office import Office  # noqa: E402
from test_door import Caller, QuotingModel  # noqa: E402
from test_search import WordEmbedder, lib, world  # noqa: E402, F401

ME = [{"user": "1", "groups": ["staff"], "shut": []}]
WAYS = {"/v1/search": {"question": "front setback"}, "/v1/papers": {}, "/v1/paper": {"paper": 1, "place": 1}, "/v1/passage": {"origin": "law", "piece": 1}, "/v1/files": {"question": "slab"}}


@pytest.fixture(scope="module")
def house(settings, world, office, y):  # noqa: F811
    """One library, two firms, one door; made here once more, because the house of test_door can be built only once."""
    other = Office(y, office.store.client)
    other.file("Notes of the second firm", "The slab thickness of the terrace is 888 mm.", ["group:staff"])
    other.index()
    plan = Plan(world.lib.database, world.name, {"one": FirmRoom("one", office.firm.database, office.name, False), "two": FirmRoom("two", y.database, other.name, False)})
    keys = {one: secrets_store.make(settings.secrets_dir, room.database, "door.key") for one, room in plan.firms.items()}
    door = Door(settings, plan, QuotingModel(), WordEmbedder(), desks=2, wait=30)
    web = TestClient(create_app(door))
    yield {"one": Caller(web, keys["one"], "one"), "two": Caller(web, keys["two"], "two"), "door": door, "office": office, "world": world}
    other.store.drop()
    other.con.close()
    other.chat.close()


@pytest.fixture(scope="module")
def land(settings, house):  # noqa: F811
    """The made-up states get a country above them, with a rule of its own, and a door that has just been opened knows it."""
    old, world = house["door"], house["world"]
    with admin(world.lib.settings, world.lib.database) as con:
        there = con.execute("SELECT id FROM thing WHERE name = %s", (COUNTRY,)).fetchone()
    with world.lib.login("loader") as con:
        country = there[0] if there else con.execute("SELECT add_place(%s, NULL, 'made up')", (COUNTRY,)).fetchone()[0]
    with admin(world.lib.settings, world.lib.database) as con:
        for state in (world.state, world.other):
            con.execute("SELECT add_place_link(%s, %s, 'made up')", (state, country))
        names = dict(con.execute("SELECT id, name FROM thing WHERE id = ANY (%s)", ([world.state, world.other, world.city],)).fetchall())
    whole = world.rule(country, "country rules", "main", "2016-01-01", "front setback in the whole country is 5 metres")
    name = f"{world.name}land"  # a search copy made after the country was known, as in the real library
    with admin(world.lib.settings, world.lib.database) as con:
        build = con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES (%s, 'words', %s) RETURNING id", (name, name)).fetchone()[0]
    store = IndexStore(world.store.client, f"{world.lib.database}__{name}", home_of(world.con))
    store.make(256)
    Worker(world.con, store, WordEmbedder(), build).run_until_quiet()
    web = TestClient(create_app(Door(settings, replace(old.plan, law_build=name), QuotingModel(), WordEmbedder(), desks=2, wait=30)))
    with admin(world.lib.settings, world.lib.database) as con:
        said = {file: con.execute("SELECT p.body FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s", (file,)).fetchone()[0]
                for file in (world.old, world.new, world.draft, world.change, world.elsewhere, whole)}
    words = dict(zip(("old", "new", "draft", "change", "elsewhere", "whole"), said.values(), strict=True))
    yield {"words": words, "one": Caller(web, house["one"].key, "one"), "state": names[world.state], "other": names[world.other], "city": names[world.city]}
    store.drop()


def post(caller, path, **body):
    return caller.send(path, {"readers": ME, **body})


@pytest.mark.parametrize("path", WAYS)
def test_nobody_gets_in_without_the_signature_and_nothing_unknown_is_taken(house, path):  # noqa: F811
    one, body = house["one"], {"readers": ME, **WAYS[path]}
    raw = json.dumps(body).encode()
    assert one.web.post(path, content=raw).status_code == 401
    assert one.web.post(path, content=raw, headers=sign("not-the-key-of-this-firm", "one", path, raw)).status_code == 401
    assert one.send(path, {**body, "surprise": 1}).status_code == 422
    assert one.send(path, {**body, "readers": []}).status_code == 422


def test_a_search_in_one_state_never_shows_another_state_or_a_paper_that_does_not_count(land):
    got = post(land["one"], "/v1/search", question="front setback metres", place={"name": land["state"]})
    assert got.status_code == 200, got.text
    said, words = {one["body"] for one in got.json()["passages"]}, land["words"]
    assert {words["new"], words["change"], words["whole"]} <= said and not said & {words["elsewhere"], words["draft"], words["old"]}
    first = next(one for one in got.json()["passages"] if one["body"] == words["new"])
    assert first["origin"] == "law" and first["piece"] > 0 and first["page"] == 1 and first["place"] == land["state"] and first["changed"] is True
    assert got.json()["held"] is True and got.json()["library"]["states"] >= 2


def test_the_country_gives_only_its_own_rules(land):
    got = post(land["one"], "/v1/search", question="front setback metres", place={"country": True}).json()
    assert [one["body"] for one in got["passages"]] == [land["words"]["whole"]]
    papers = post(land["one"], "/v1/papers", place={"country": True}).json()["papers"]
    assert {one["of_place"] for one in papers} == {COUNTRY}


def test_without_a_place_everything_is_searched_and_an_unknown_place_is_said(land):
    said = {one["body"] for one in post(land["one"], "/v1/search", question="front setback metres", how_many=30).json()["passages"]}
    assert {land["words"]["elsewhere"], land["words"]["new"], land["words"]["whole"]} <= said
    assert post(land["one"], "/v1/search", question="front setback", place={"name": "Nowhere at all"}).status_code == 404
    named = post(land["one"], "/v1/search", question=f"front setback metres in {land['other']}").json()
    assert named["place"] == land["other"] and land["words"]["new"] not in str(named["passages"]), "a state that the question names is the one that is searched"


def test_the_papers_of_a_state_say_how_they_stand(land):
    papers = post(land["one"], "/v1/papers", place={"name": land["state"]}).json()["papers"]
    assert {"latest", "change", "draft", "replaced"} <= {one["code"] for one in papers}
    assert {one["of_place"] for one in papers} == {land["state"], land["city"]} and {one["state"] for one in papers} == {land["state"]}
    everything = post(land["one"], "/v1/papers").json()["papers"]
    assert {land["other"], COUNTRY} <= {one["of_place"] for one in everything}


def test_a_replaced_paper_can_be_read_and_says_that_it_is_replaced(land):
    papers = post(land["one"], "/v1/papers", place={"name": land["state"]}).json()["papers"]
    old = next(one for one in papers if one["code"] == "replaced")
    got = post(land["one"], "/v1/paper", paper=old["paper"], place=old["place"]).json()
    assert [one["body"] for one in got["passages"]] == [land["words"]["old"]] and got["passages"][0]["code"] == "replaced" and got["cut"] is False
    assert post(land["one"], "/v1/paper", paper=999_999_999, place=old["place"]).json()["passages"] == []
    assert post(land["one"], "/v1/paper", paper=old["paper"], place=999_999_999).status_code == 404


def test_one_passage_with_its_words(land):
    found = post(land["one"], "/v1/search", question="front setback metres", place={"name": land["state"]}).json()["passages"][0]
    got = post(land["one"], "/v1/passage", origin="law", piece=found["piece"])
    assert got.status_code == 200 and got.json()["body"] == found["body"]
    assert post(land["one"], "/v1/passage", origin="law", piece=999_999_999).status_code == 404


def test_an_answer_from_the_rules_only_holds_no_word_of_the_office(land):
    asked = {"readers": ME, "question": "slab thickness of the terrace rule", "place": {"name": land["state"]}}
    assert "150 mm" in land["one"].send("/v1/ask", asked).text
    only = land["one"].send("/v1/ask", {**asked, "rules_only": True})
    assert only.status_code == 200 and "150 mm" not in only.text and all(part["source"]["origin"] == "law" for part in only.json()["parts"])
    country = land["one"].send("/v1/ask", {**asked, "question": "front setback metres rule", "place": {"country": True}, "rules_only": True}).json()
    assert country["place"]["name"] == COUNTRY and land["words"]["elsewhere"] not in str(country) and land["words"]["new"] not in str(country)


def test_office_files_come_with_their_place_and_only_for_those_who_may_see_them(house):  # noqa: F811
    office = house["office"]  # noqa: F811
    with admin(office.firm.settings, office.firm.database) as con:
        con.execute("UPDATE original SET place = 'DRIVE1/Work/Lake house/a b.pdf' WHERE hash = %s", (office.a,))
    got = post(house["one"], "/v1/files", question="slab thickness of the terrace").json()["files"]
    mine = next(one for one in got if "150 mm" in one["body"])
    assert mine["file"] == {"server": "DRIVE1", "path": "/Work/Lake house/a b.pdf"} and mine["origin"] in ("office", "project")
    assert post(house["one"], "/v1/passage", origin="office", piece=mine["piece"]).json()["file"]["server"] == "DRIVE1"
    stranger = [{"user": "9", "groups": [], "shut": []}]
    assert "150 mm" not in house["one"].send("/v1/files", {"readers": [*ME, *stranger], "question": "slab thickness of the terrace"}).text, "all who look must be allowed"
    assert house["one"].send("/v1/passage", {"readers": [*ME, *stranger], "origin": "office", "piece": mine["piece"]}).status_code == 404
    two = post(house["two"], "/v1/files", question="slab thickness of the terrace")
    assert two.status_code == 200 and "150 mm" not in two.text, "never of another firm"
