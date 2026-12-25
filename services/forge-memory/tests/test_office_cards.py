"""Cards, projects, versions and the search that uses them, against a real database and search engine. All names are made up."""

from __future__ import annotations

import hashlib
import json
import time

import pytest

pytest.importorskip("forge_ingest")
pytest.importorskip("qdrant_client")

from conftest import Firm  # noqa: E402
from made_office import Office  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.office import cards, cards_ai_run, cards_check  # noqa: E402
from forge_memory.office.batch import Line  # noqa: E402
from forge_memory.office.listing import Entry  # noqa: E402
from forge_memory.office.readers import Page, Read  # noqa: E402
from forge_memory.office.rules import Rules  # noqa: E402
from forge_memory.office.save import Saver  # noqa: E402
from forge_memory.office.settle import settle  # noqa: E402

PROJECTS = {"version": 1, "projects": [
    {"ref": "app:1", "name": "Lake Villa for Verma", "codes": ["LV-01"], "client": "Asha Verma", "town": "Gurugram", "plot": "45", "who": ["group:staff"]},
    {"ref": "app:2", "name": "Hill Tower", "codes": ["HT-07"], "who": ["group:staff"]}]}
RULES = Rules(("group:staff",), {("one", ("work", "accounts")): ()})
BLOCK = "DRAWING TITLE : GROUND FLOOR PLAN\nDRG NO : A-101\nSCALE 1:100\nThe slab thickness of the terrace is "


class Drive:
    def __init__(self, firm: Firm, client) -> None:
        self.firm, self.office = firm, Office(firm, client)
        self.entries: dict[str, Entry] = {}

    def put(self, path: str, words: str, day: int = 1) -> str:
        entry = Entry("one", path, len(words) + 1, 1_700_000_000 + day * 86_400)
        self.entries[path] = entry
        file_hash = hashlib.sha256(f"{path}|{words}".encode()).hexdigest()
        with self.firm.login("loader") as loader, self.firm.login("worker") as worker:
            saver = Saver(loader, worker, RULES, frozenset(e.place for e in self.entries.values()))
            return saver.save(Line(entry, (), ("group:staff",), file_hash, int(time.time()), Read("ok", (Page(1, "typed", words),))))

    def build(self, tmp_path, projects=PROJECTS) -> dict:
        file = tmp_path / "projects.json"
        file.write_text(json.dumps(projects), encoding="utf8")
        counts = cards.build(self.firm.settings, self.firm.database, file, tmp_path / "left.jsonl", lambda line: None)
        self.office.index()
        return counts

    def rows(self, sql: str, *values) -> list[tuple]:
        with admin(self.firm.settings, self.firm.database) as con:
            return con.execute(sql, values).fetchall()

    def card(self, path: str, *names: str) -> dict[str, tuple[str, str, bool]]:
        item = self.rows("SELECT item_id FROM item_place WHERE source_key = %s", "one" + path)[0][0]
        with self.firm.login("chat") as chat:
            rows = chat.execute("SELECT name, value, source, guess FROM office_card_of(%s, %s)", (self.office.person(*names).seal, [item])).fetchall()
        return {name: (value, source, guess) for name, value, source, guess in rows}

    def titles(self, question: str, *names: str) -> list[str]:
        return [hit.paper for hit in self.office.finder.find([self.office.person(*(names or ("user:1", "group:staff")))], question)]


@pytest.fixture(scope="module")
def drive(make_database, settings, tmp_path_factory):
    import os
    from pathlib import Path

    from qdrant_client import QdrantClient

    url = os.environ.get("FORGE_QDRANT_URL")
    if not url:
        pytest.skip("no test search engine is set")
    client = QdrantClient(url=url, api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(), check_compatibility=False, timeout=60)
    one = Drive(Firm(settings, make_database("firm_cd")), client)
    with admin(settings, one.firm.database) as con:
        con.execute("UPDATE special_group SET open = TRUE WHERE who = 'group:checkers'")
    one.put("/Work/Lake Villa/Working drawings/A-101 ground plan R1.pdf", BLOCK + "150 mm.", 1)
    one.put("/Work/Lake Villa/Working drawings/A-101 ground plan R2.pdf", BLOCK + "160 mm.", 2)
    one.put("/Work/Hill Tower/notes.pdf", "The slab thickness of the terrace is 200 mm.")
    one.put("/Work/Mixed Set HT-07 LV-01/x.pdf", "The slab thickness of the terrace is 90 mm.")
    one.put("/Work/general/standard.pdf", "Usual slab thickness of a terrace is 125 mm.")
    one.put("/Work/accounts/secret.pdf", "The slab thickness of the terrace costs much.")
    one.put("/Work/general/aadhaar card.pdf", "slab thickness")
    one.build(tmp_path_factory.mktemp("cards"))
    yield one
    one.office.store.drop()
    one.office.con.close()
    one.office.chat.close()


R1, R2 = "/Work/Lake Villa/Working drawings/A-101 ground plan R1.pdf", "/Work/Lake Villa/Working drawings/A-101 ground plan R2.pdf"


def test_each_field_says_where_it_came_from(drive):
    card = drive.card(R2, "user:1", "group:staff")
    assert card["sheet_number"] == ("A-101", "title block", True)
    assert card["project"] == ("Lake Villa for Verma", "folder", False)
    assert card["client"] == ("Asha Verma", "app list", False)
    assert card["newest_or_old"][0] == "newest" and drive.card(R1, "group:staff")["newest_or_old"][0] == "older"
    assert card["stage"] == ("working drawing", "folder", True)
    assert card["read_how"][0] == "read" and card["fingerprint"][1] == "fingerprint"


def test_private_papers_are_held_back(drive):
    assert not drive.rows("SELECT 1 FROM item_place WHERE source_key ILIKE '%%accounts%%' OR source_key ILIKE '%%aadhaar%%'")
    assert not drive.rows("SELECT 1 FROM office_field WHERE value ILIKE '%%secret%%' OR value ILIKE '%%aadhaar%%'")
    assert not {"secret.pdf", "aadhaar card.pdf"} & set(drive.titles("slab thickness of the terrace"))


def test_nothing_is_shut_out_when_no_project_is_named(drive):
    found = drive.titles("slab thickness of the terrace")
    assert {"A-101 ground plan R1.pdf", "A-101 ground plan R2.pdf", "notes.pdf", "standard.pdf", "x.pdf"} <= set(found)


def test_a_named_project_and_newest_filter(drive):
    assert drive.titles("Hill Tower terrace slab thickness")[0] == "notes.pdf"
    assert drive.titles("latest terrace slab thickness of Lake Villa for Verma")[0] == "A-101 ground plan R2.pdf"
    finder, person = drive.office.finder, drive.office.person("group:staff")
    strict = finder._found([person], "latest slab thickness", (), None, 8, finder._named([person], "Lake Villa for Verma"), True)
    assert {hit.paper for hit in strict} == {"A-101 ground plan R2.pdf"}


def test_a_person_who_may_not_see_a_file_gets_no_card(drive):
    assert drive.card(R2, "user:7") == {}


def test_another_firm_sees_no_card(drive, y):
    seal = y.make_pass("user:1", "group:staff")
    with drive.firm.login("chat") as chat:
        with pytest.raises(Exception, match="pass"):
            chat.execute("SELECT * FROM office_card_of(%s, %s)", (seal, [1]))
    with admin(y.settings, y.database) as con:
        assert con.execute("SELECT count(*) FROM office_card").fetchone()[0] == 0


def test_a_folder_in_doubt_waits_for_a_person(drive, tmp_path):
    with drive.firm.login("checker") as checker:
        open_ = checker.execute("SELECT id, folder, files FROM decisions_open(%s)", (drive.office.person("user:9", "group:checkers").seal,)).fetchall()
        assert [(folder, files) for _, folder, files in open_] == [("one/Work/Mixed Set HT-07 LV-01", 1)]
        checker.execute("SELECT decide(%s, %s, %s)", (drive.office.person("user:9", "group:checkers").seal, open_[0][0], '{"refs": ["app:2"]}'))
    drive.build(tmp_path)
    assert drive.card("/Work/Mixed Set HT-07 LV-01/x.pdf", "group:staff")["project"] == ("Hill Tower", "a person", False)
    assert not drive.rows("SELECT 1 FROM office_decision WHERE state = 'open'")


def test_a_deleted_and_a_closed_file_vanish(drive, tmp_path):
    listed = frozenset(e.place for path, e in drive.entries.items() if not path.endswith("notes.pdf"))
    closed = Rules(("group:staff",), {("one", ("work", "accounts")): (), ("one", ("work", "general")): ()})
    with drive.firm.login("loader") as loader:
        settle(loader, closed, listed, many_gone_is_right=True)
    found = drive.titles("slab thickness of the terrace")
    assert "notes.pdf" not in found and "standard.pdf" not in found and found
    assert drive.build(tmp_path)["cards taken away"] >= 2
    assert not drive.rows("SELECT 1 FROM office_field WHERE value IN ('notes.pdf', 'standard.pdf')")


def test_the_lists_for_checking_by_hand_hide_our_answers(drive, tmp_path):
    listed = tmp_path / "files.jsonl"
    listed.write_text("".join(json.dumps([e.server, e.path, e.size, e.modified]) + "\n" for e in drive.entries.values()), encoding="utf8")
    rules = tmp_path / "rules.json"
    rules.write_text(json.dumps({"default": ["group:staff"], "rules": [{"server": "one", "prefix": "/Work/accounts", "who": "nobody"}]}), encoding="utf8")
    drive.build(tmp_path)
    from forge_memory.config import Settings

    before = Settings.from_env
    Settings.from_env = staticmethod(lambda: drive.firm.settings)
    try:
        assert cards_check.main([drive.firm.database, "--list", str(listed), "--rules", str(rules), "--out", str(tmp_path / "out")]) == 0
    finally:
        Settings.from_env = before
    out = tmp_path / "out"
    form = (out / "card_form.jsonl").read_text(encoding="utf8")
    assert '"source"' not in form and '"sure"' not in form and "slab thickness" in form
    keys = [json.loads(line)["answer"] for line in (out / "hidden_key.jsonl").read_text(encoding="utf8").splitlines()]
    assert {"closed folder", "identity or private paper", "searchable"} <= set(keys)
    assert "answer" not in (out / "hidden_form.jsonl").read_text(encoding="utf8").replace("Answer yes", "")


def test_a_models_answers_are_guesses_that_copies_share(drive, tmp_path, monkeypatch):
    def model_at(url, name):
        def ask(messages):
            words = messages[1]["content"]
            if words.startswith("PATH (a folder)"):
                return '{"town": {"value": "Work", "quote": "Work", "certainty": 0.9}}'
            return '{"project_line": {"value": "Ground Floor", "quote": "GROUND FLOOR PLAN", "certainty": 1}}' if "GROUND FLOOR" in words else "{}"
        return ask

    monkeypatch.setattr(cards_ai_run, "model_at", model_at)
    drive.put("/Work/Lake Villa/copy/plan sheet.pdf", BLOCK + "160 mm.", 2)
    first = cards_ai_run.run(drive.firm.settings, drive.firm.database, "http://nowhere/v1", "m", 2, tell=lambda line: None, folders_only=True)
    assert first["folders asked"] >= 1 and first["files asked"] == 0
    drive.build(tmp_path)
    assert drive.rows("SELECT DISTINCT guess, quote FROM office_field WHERE source = 'from the folder'") == [(True, "Work")]
    counts = cards_ai_run.run(drive.firm.settings, drive.firm.database, "http://nowhere/v1", "m", 2, tell=lambda line: None)
    assert counts["files asked"] >= 1 and counts["folders asked"] == 0
    again = cards_ai_run.run(drive.firm.settings, drive.firm.database, "http://nowhere/v1", "m", 2, tell=lambda line: None)
    assert again["files asked"] == 0 and again["folders asked"] == 0
    drive.build(tmp_path)
    assert drive.card(R2, "group:staff")["doc_type"][2] is True or drive.card(R2, "group:staff")["doc_type"][1] != "ai guess"
    assert drive.rows("SELECT count(*) FROM office_field WHERE source = 'ai guess' AND NOT guess")[0][0] == 0
    assert drive.rows("SELECT count(*) FROM office_field WHERE source = 'ai guess' AND quote <> ''")[0][0] > 0


def test_a_reply_is_linked_and_only_shown_to_who_may_read_both(drive, tmp_path):
    drive.put("/Work/letters/one.pdf", "Ref: AB/2024/17\nDear Sir, please send the plans.")
    drive.put("/Work/letters/two.pdf", "Dear Sir,\nWith reference to your letter no. AB/2024/17 the plans are enclosed.", 2)
    assert drive.build(tmp_path)["links between papers"] == 1
    item = drive.rows("SELECT item_id FROM item_place WHERE source_key = 'one/Work/letters/two.pdf'")[0][0]
    with drive.firm.login("chat") as chat:
        ask = "SELECT kind, reference FROM office_links_of(%s, %s)"
        assert chat.execute(ask, (drive.office.person("group:staff").seal, item)).fetchall() == [("answers", "ab/2024/17")]
        assert chat.execute(ask, (drive.office.person("user:7").seal, item)).fetchall() == []
