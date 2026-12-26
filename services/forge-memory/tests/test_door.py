"""The door: only signed requests, one firm per key, everyone in a talk must be allowed, and many talks at once never mix."""

from __future__ import annotations

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
pytest.importorskip("qdrant_client")

from fastapi.testclient import TestClient  # noqa: E402

from forge_memory import secrets_store  # noqa: E402
from forge_memory.db import admin  # noqa: E402
from forge_memory.door.app import Door, create_app  # noqa: E402
from forge_memory.door.rooms import FirmRoom, Plan  # noqa: E402
from forge_memory.door.sign import SIGN, Gate, Refused, sign  # noqa: E402
from forge_memory.index.store import IndexStore  # noqa: E402
from forge_memory.index.worker import home_of  # noqa: E402
from forge_memory.office import see  # noqa: E402
from forge_memory.search.pictures import BUILD  # noqa: E402
from made_office import Office  # noqa: E402
from test_search import WordEmbedder, lib, world  # noqa: E402, F401


class QuotingModel:
    """Quotes the first line of the first official and the first office source, word for word."""

    name = "quoting stand-in"

    def ask(self, system, question, form, *, longest=1500):
        if "language" in form["properties"]:
            rule = "rule" in question.lower()
            return {"language": "en", "english": "", "other_words": [], "places": [], "asked_day": "", "asks_rule": rule, "needs": ["one_rule"], "full": question}
        if "looks" in form["properties"]:
            return {"looks": []}
        parts, kinds = [], set()
        for block in re.split(r"\n\n(?=\[\d+\] )", question.split("====")[1].strip()):
            head, *body = block.split("\n")
            kind, line = "OFFICE FILE" in head, next((b for b in body if b.strip()), "")
            if kind not in kinds and line:
                kinds.add(kind)
                parts.append({"source": int(re.match(r"\[(\d+)\]", head).group(1)), "words": line, "text": line})
        return {"verdict": "answer" if parts else "not_there", "detail": "", "parts": parts}


class Caller:
    def __init__(self, web: TestClient, key: str, firm: str) -> None:
        self.web, self.key, self.firm = web, key, firm

    def send(self, path: str, body: dict, *, firm: str | None = None, headers: dict | None = None, **how):
        raw = json.dumps(body).encode()
        return self.web.post(path, content=raw, headers=headers or sign(self.key, firm or self.firm, path, raw, **how))

    def ask(self, question: str, *readers: str, groups=("staff",), **more):
        people = [{"user": reader, "groups": list(groups), "shut": []} for reader in readers or ("1",)]
        return self.send("/v1/ask", {"readers": people, "question": question, **more})


@pytest.fixture(scope="module")
def house(settings, world, office, y):  # noqa: F811
    """One library, two firms, one door."""
    other = Office(y, office.store.client)
    other.villa = other.project("Lake villa", "app-1", ["user:1"])
    other.a = other.file("Other firm's notes", "The slab thickness of the terrace is 999 mm.", ["group:staff"], other.villa)
    other.index()
    plan = Plan(world.lib.database, world.name, {"one": FirmRoom("one", office.firm.database, office.name, False), "two": FirmRoom("two", y.database, other.name, False)})
    keys = {one: secrets_store.make(settings.secrets_dir, room.database, "door.key") for one, room in plan.firms.items()}
    door = Door(settings, plan, QuotingModel(), WordEmbedder(), desks=2, wait=30)
    web = TestClient(create_app(door))
    yield {"one": Caller(web, keys["one"], "one"), "two": Caller(web, keys["two"], "two"), "door": door, "office": office, "other": other, "world": world}
    other.store.drop()
    other.con.close()
    other.chat.close()


def test_a_signed_question_gets_an_answer_with_its_page(house):
    got = house["one"].ask("slab thickness of the terrace")
    assert got.status_code == 200, got.text
    reply = got.json()
    assert reply["status"] == "answered" and reply["parts"][0]["source"]["page"] == 1 and "150 mm" in reply["text"]
    assert reply["answer"] > 0


def test_unsigned_wrong_and_old_requests_all_get_the_same_refusal(house):
    one, body = house["one"], {"readers": [{"user": "1", "groups": [], "shut": []}], "question": "slab"}
    raw = json.dumps(body).encode()
    good = sign(one.key, "one", "/v1/ask", raw)
    tries = [
        {}, {**good, SIGN: "0" * 64}, {**good, SIGN: "ü"}, sign("wrong key", "one", "/v1/ask", raw), sign(one.key, "two", "/v1/ask", raw), sign(one.key, "nobody", "/v1/ask", raw),
        sign(one.key, "one", "/v1/page", raw), sign(one.key, "one", "/v1/ask", raw + b" "), sign(one.key, "one", "/v1/ask", raw, at=1), sign(one.key, "one", "/v1/ask", raw, once="short"),
    ]
    answers = {(r.status_code, r.text) for r in (one.web.post("/v1/ask", content=raw, headers={k: v.encode() for k, v in h.items()}) for h in tries)}
    assert answers == {(401, '{"detail":"not let in"}')}


def test_a_copied_request_works_only_once(house):
    one, body = house["one"], {"readers": [{"user": "1", "groups": ["staff"], "shut": []}], "question": "slab"}
    headers = sign(one.key, "one", "/v1/ask", json.dumps(body).encode())
    assert one.send("/v1/ask", body, headers=headers).status_code == 200
    assert one.send("/v1/ask", body, headers=headers).status_code == 401


def test_an_old_request_is_refused_also_after_the_memory_is_cleaned():
    clock = [1000.0]
    gate = Gate(lambda firm: "k", now=lambda: clock[0])
    headers = sign("k", "one", "/x", b"", at=1000)
    assert gate.check(headers, "/x", b"") == "one"
    for later in (1000, 1080, 1091, 5000):
        clock[0] = later
        with pytest.raises(Refused):
            gate.check(headers, "/x", b"")


def test_two_firms_with_the_same_user_project_and_question_never_mix(house):
    for name, right, wrong in (("one", "150 mm", "999 mm"), ("two", "999 mm", "150 mm")):
        got = house[name].ask("slab thickness of the terrace", project="app-1").json()
        assert right in got["text"] and wrong not in json.dumps(got)


def test_a_page_of_another_firm_or_reader_can_not_be_opened(house):
    with admin(house["other"].firm.settings, house["other"].firm.database) as con:
        top = con.execute("SELECT max(id) FROM piece").fetchone()[0]
    readers = [{"user": "77", "groups": [], "shut": []}]
    for piece in range(1, top + 1):
        assert house["one"].send("/v1/page", {"readers": readers, "origin": "office", "piece": piece}).status_code == 404


def test_the_page_picture_comes_only_from_the_folders_of_the_originals(house, tmp_path):
    import pypdfium2 as pdfium

    inside, outside = tmp_path / "originals", tmp_path / "elsewhere"
    office, door = house["office"], house["door"]
    piece = next(p["piece"] for b in range(64) for _, p in office.store.points(b) if p.get("h") == office.a)
    ask = {"readers": [{"user": "1", "groups": ["staff"], "shut": []}], "origin": "office", "piece": piece}
    for folder in (inside, outside):
        folder.mkdir()
        doc = pdfium.PdfDocument.new()
        doc.new_page(300, 400)
        doc.save(str(folder / "a.pdf"))
    door.originals = [inside.resolve()]
    results = {}
    for name, path in (("inside", inside / "a.pdf"), ("outside", outside / "a.pdf"), ("trick", inside / ".." / "elsewhere" / "a.pdf"), ("gone", inside / "b.pdf")):
        with admin(office.firm.settings, office.firm.database) as con:
            con.execute("UPDATE original SET place = %s WHERE hash = %s", (str(path), office.a))
        got = house["one"].send("/v1/page", ask)
        results[name] = (got.status_code, got.content[:4] == b"\x89PNG")
    assert results == {"inside": (200, True), "outside": (404, False), "trick": (404, False), "gone": (404, False)}
    assert house["one"].send("/v1/page", {**ask, "readers": [*ask["readers"], {"user": "9", "groups": [], "shut": []}]}).status_code == 404, "all who look must be allowed"
    assert house["one"].send("/v1/page", {**ask, "page": 2}).status_code == 404


def test_an_original_on_the_office_drive_is_opened_by_the_app(house):
    office = house["office"]
    piece = next(p["piece"] for b in range(64) for _, p in office.store.points(b) if p.get("h") == office.a)
    ask = {"readers": [{"user": "1", "groups": ["staff"], "shut": []}], "origin": "office", "piece": piece}
    with admin(office.firm.settings, office.firm.database) as con:
        con.execute("UPDATE original SET place = 'DRIVE1/Work/Lake house/a b.pdf', media = 'pdf' WHERE hash = %s", (office.a,))
    got = house["one"].send("/v1/page", ask)
    assert got.status_code == 200 and got.json() == {"file": {"server": "DRIVE1", "path": "/Work/Lake house/a b.pdf", "page": 1}}
    assert house["one"].send("/v1/page", {**ask, "readers": [{"user": "9", "groups": [], "shut": []}]}).status_code == 404, "nobody learns where a closed file lies"


def test_a_group_talk_shows_only_what_all_may_see(house):
    alone = house["one"].ask("slab thickness of the terrace", "2", groups=())
    assert "200 mm" in alone.text
    assert "200 mm" not in house["one"].ask("slab thickness of the terrace", "2", "1", groups=()).text


def test_a_project_not_everyone_may_see_is_not_known(house):
    assert house["one"].ask("slab", "1", project="app-2").status_code == 404
    assert house["one"].ask("slab", "2", "1", project="app-2").status_code == 404
    assert house["one"].ask("slab", "1", project="no-such").status_code == 404


def test_a_group_with_special_powers_can_not_be_claimed(house):
    assert house["one"].ask("slab", "1", groups=("staff", "checkers")).status_code == 403


def test_a_name_can_not_carry_a_second_one(house):
    for user in ("1,group:staff", "1|9", "", "a b"):
        assert house["one"].ask("slab", user).status_code == 422
    assert house["one"].ask("slab", "1", groups=("x,user:2",)).status_code in (403, 422)


def test_a_rule_question_asks_for_the_place_and_the_talk_keeps_it(house):
    first = house["one"].ask("what does the rule say about the front setback").json()
    assert first["status"] == "ask" and first["missing"] == "place"
    with admin(house["world"].lib.settings, house["world"].lib.database) as con:
        name = con.execute("SELECT name FROM thing WHERE id = %s", (house["world"].state,)).fetchone()[0]
    second = house["one"].ask("what does the rule say about the front setback", place={"name": name}).json()
    assert second["place"]["number"] == house["world"].state and {p["source"]["origin"] for p in second["parts"]} >= {"law"}
    third = house["one"].ask("rule for front setback metres", place=dict(second["place"])).json()
    assert third["place"] == second["place"]
    assert house["one"].ask("rule for front setback", place={"number": 10 ** 9}).status_code == 404


def test_two_hundred_mixed_questions_over_two_desks_never_mix(house):
    world = house["world"]  # noqa: F811
    want = {"state": (world.state, {world.new, world.change, world.city_rule}), "other": (world.other, {world.elsewhere})}

    def one(n: int) -> bool:
        firm, where = ("one", "two")[n % 2], ("state", "other")[n // 2 % 2]
        got = house[firm].ask("rule for front setback metres and slab thickness of the terrace", place={"number": want[where][0]})
        reply = got.json()
        with admin(world.lib.settings, world.lib.database) as con:
            files = {con.execute("SELECT r.hash FROM piece p JOIN reading r ON r.id = p.reading_id WHERE p.id = %s", (p["source"]["piece"],)).fetchone()[0]
                     for p in reply["parts"] if p["source"]["origin"] == "law"}
        office = [p["text"] for p in reply["parts"] if p["source"]["origin"] == "office"]
        return bool(files) and files <= want[where][1] and bool(office) and all(("999" in text) == (firm == "two") for text in office)

    with ThreadPoolExecutor(8) as pool:
        assert all(pool.map(one, range(200)))


def test_a_mark_can_be_given_only_to_ones_own_answer(house):
    answer = house["one"].ask("slab thickness of the terrace").json()["answer"]
    mine, his = {"user": "1", "groups": ["staff"], "shut": []}, {"user": "2", "groups": ["staff"], "shut": []}
    assert house["one"].send("/v1/mark", {"reader": mine, "answer": answer, "good": True}).status_code == 200
    assert house["one"].send("/v1/mark", {"reader": his, "answer": answer, "good": False}).status_code == 404


def test_a_desk_with_a_broken_line_is_replaced(house):
    door = house["door"]
    with door.law.desk() as law, door.firms["one"].desk() as own:
        law.chat.close()
        own.chat.close()
    codes = [house["one"].ask("slab thickness of the terrace").status_code for _ in range(5)]
    assert codes[-1] == 200 and codes.count(500) <= 2


def test_too_long_and_unknown_fields_are_refused_and_nothing_inside_is_told(house):
    assert house["one"].ask("x" * 70_000).status_code == 413
    assert house["one"].ask("slab", firm="two").status_code == 422
    assert house["one"].web.get("/docs").status_code == 404


def test_a_long_question_gets_a_ticket_and_only_the_asker_can_use_it(house):
    one, two = house["one"], house["two"]
    body = {"readers": [{"user": "1", "groups": ["staff"], "shut": []}], "question": "slab thickness of the terrace"}
    given = one.send("/v1/start", body)
    assert given.status_code == 202
    ticket = given.json()["ticket"]
    for _ in range(200):
        got = one.send("/v1/look", {"user": "1", "ticket": ticket}).json()
        if got["state"] in ("done", "failed"):
            break
        time.sleep(0.05)
    assert got["state"] == "done" and "150 mm" in got["reply"]["text"] and got["reply"]["answer"] > 0
    assert one.send("/v1/look", {"user": "2", "ticket": ticket}).status_code == 404
    assert two.send("/v1/look", {"user": "1", "ticket": ticket}).status_code == 404
    assert one.web.post("/v1/look", content=b"{}").status_code == 401


def test_a_refusal_comes_back_also_with_a_ticket(house):
    one = house["one"]
    ticket = one.send("/v1/start", {"readers": [{"user": "1", "groups": ["staff"], "shut": []}], "question": "slab", "project": "no such project"}).json()["ticket"]
    for _ in range(200):
        got = one.send("/v1/look", {"user": "1", "ticket": ticket}).json()
        if got["state"] in ("done", "failed"):
            break
        time.sleep(0.05)
    assert got["state"] == "failed" and got["code"] == 404 and "reply" not in got


def test_the_app_is_told_when_we_hold_nothing_for_a_state(house):
    assert house["one"].ask("slab thickness of the terrace").json()["held"] is True
    law = house["door"].law
    with law.desk() as desk:
        empty = [n for n, (_, up, _) in desk.places.by_id.items() if up is not None and not any(desk.places.by_id[i][2] for i in desk.places.inside(desk.places.state_above(n)).values())]
        assert not empty or desk.places.holds(desk.places.place(empty[0])) is False


class OneLook:
    name, dims = "one look", 3

    def words(self, texts):
        return np.ones((len(texts), 3), dtype=np.float32)


def test_a_picture_is_handed_out_only_to_those_who_may_see_its_folder_and_never_to_another_firm(settings, house):
    office = house["office"]
    shut = office.file("Pictures in this folder", "x.jpg", ["user:11"])
    with admin(office.firm.settings, office.firm.database) as con:
        source = con.execute("SELECT id FROM source WHERE kind = 'office_drive'").fetchone()[0]
        item = con.execute("SELECT item_id FROM item_version WHERE hash = %s", (shut,)).fetchone()[0]
        con.execute("INSERT INTO item_place (item_id, source_id, source_key) VALUES (%s, %s, 'nas/Accounts')", (item, source))
        one = con.execute("INSERT INTO picture (place, folder, hash, name, changed, wide, high, state, small, meaning, model) VALUES ('nas/Accounts/x.jpg', 'nas/Accounts', repeat('a', 64), 'x.jpg', current_date, 9, 9, 'seen', 'small copy', 'm', 'one look') RETURNING id").fetchone()[0]
    stores = [IndexStore(office.store.client, f"{firm.database}__{BUILD}", home_of(own)) for firm, own in ((office.firm, office.con), (house["other"].firm, house["other"].con))]
    for store in stores:
        see.make(store, 3)
    door = Door(settings, house["door"].plan, QuotingModel(), WordEmbedder(), desks=1, wait=30, eyes=OneLook())
    web = TestClient(create_app(door))
    own, other = Caller(web, house["one"].key, "one"), Caller(web, house["two"].key, "two")
    ask = lambda caller, *users: caller.send("/v1/picture", {"readers": [{"user": user, "groups": ["staff"], "shut": []} for user in users], "picture": one})  # noqa: E731
    good = ask(own, "11")
    assert good.status_code == 200 and good.content == b"small copy" and good.headers["content-type"] == "image/jpeg"
    assert [ask(own, "12").status_code, ask(own, "11", "12").status_code, ask(other, "11").status_code] == [404, 404, 404], "nobody else, not in a group, not in another firm"
    for store in stores:
        store.drop()
    with admin(office.firm.settings, office.firm.database) as con:
        con.execute("DELETE FROM picture")
        con.execute("DELETE FROM item_place WHERE source_key = 'nas/Accounts'")
    assert house["one"].send("/v1/picture", {"readers": [{"user": "11", "groups": ["staff"], "shut": []}], "picture": one}).status_code == 404, "a door without eyes shows no pictures"


def test_a_folder_that_the_app_shuts_is_never_read_for_that_person(house):
    office, one = house["office"], house["one"]
    piece = next(p["piece"] for b in range(64) for _, p in office.store.points(b) if p.get("h") == office.a)
    shut = [{"server": "DRIVE1", "folder": "/Work/Lake house"}]
    may, may_not = {"user": "1", "groups": ["staff"], "shut": []}, {"user": "1", "groups": ["staff"], "shut": shut}
    with admin(office.firm.settings, office.firm.database) as con:
        before = con.execute("SELECT place, media FROM original WHERE hash = %s", (office.a,)).fetchone()
        con.execute("UPDATE original SET place = 'DRIVE1/Work/Lake house/a b.pdf', media = 'pdf' WHERE hash = %s", (office.a,))
    try:
        question, page = "slab thickness of the terrace", {"origin": "office", "piece": piece}
        assert "150 mm" in one.send("/v1/ask", {"readers": [may], "question": question}).text
        assert one.send("/v1/page", {"readers": [may], **page}).status_code == 200
        for readers in ([may_not], [may, may_not], [{"user": "1", "groups": ["staff"]}]):  # shut, shut for one of two, and not said at all
            assert "150 mm" not in one.send("/v1/ask", {"readers": readers, "question": question}).text
            assert "150 mm" not in one.send("/v1/files", {"readers": readers, "question": question}).text
            assert one.send("/v1/page", {"readers": readers, **page}).status_code == 404
            assert one.send("/v1/passage", {"readers": readers, **page}).status_code == 404
    finally:
        with admin(office.firm.settings, office.firm.database) as con:
            con.execute("UPDATE original SET place = %s, media = %s WHERE hash = %s", (*before, office.a))
