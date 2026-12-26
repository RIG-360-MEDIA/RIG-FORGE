"""One whole look at a made-up drive, into a made-up firm's database. All names are made up."""

from __future__ import annotations

import json

import pytest

pytest.importorskip("forge_ingest")
pytest.importorskip("qdrant_client")

import made_drive as made  # noqa: E402
from test_office_load import SLAB, one  # noqa: E402, F401

from forge_memory.office import intake  # noqa: E402


@pytest.fixture
def look(one, tmp_path, monkeypatch):  # noqa: F811
    asked: list[set[str]] = []
    monkeypatch.setattr(intake, "index", lambda settings, database, build, hashes, *rest: asked.append(set(hashes)) or 0)
    monkeypatch.setattr(intake.Settings, "from_env", staticmethod(lambda: one.firm.settings))
    one.put("/Work/House/Slab notes.pdf", made.pdf(SLAB))
    one.put("/Work/House/Old.txt", "An old note about the drive way.")
    one.both()
    baseline, _ = one.files()
    base = tmp_path / "baseline.jsonl"
    base.write_bytes(baseline.read_bytes())

    def run(*more: str) -> dict:
        _, rules = one.files()
        assert intake.main([one.firm.database, "--state", str(tmp_path / "state"), "--rules", str(rules), "--baseline", str(base),
                            "--connector", one.drive.address, "--workers", "1", *more]) == 0
        state = tmp_path / "state" / "status.json"
        return json.loads(state.read_text("utf8")) if state.exists() else {}

    run.asked = asked
    return run


def titles(one) -> list[str]:  # noqa: F811
    return [row[0] for row in one.ask("SELECT title FROM item WHERE type_id = 'office.file' AND deleted_at IS NULL ORDER BY 1")]


def test_a_dry_run_writes_nothing(one, look, tmp_path):  # noqa: F811
    one.put("/Work/House/New.txt", "The new stair is 1200 mm wide.")
    before = one.counts()
    look("--dry-run")
    assert one.counts() == before and not (tmp_path / "state" / "list.jsonl").exists()


def test_only_new_and_changed_files_are_fetched(one, look):  # noqa: F811
    one.put("/Work/House/New.txt", "The new stair is 1200 mm wide.")
    one.drive.asked.clear()
    status = look()
    assert [place[1] for place in one.drive.asked] == ["/Work/House/New.txt"]
    assert status["ok"] and status["taken"] == 1 and status["failed"] == 0
    assert "New.txt" in titles(one) and look.asked[-1]
    one.drive.asked.clear()
    assert look()["taken"] == 0 and one.drive.asked == []


def test_a_deleted_file_is_noticed_and_a_closed_folder_is_closed(one, look, tmp_path):  # noqa: F811
    look()
    del one.drive.files[one.server, "/Work/House/Old.txt"]
    one.rules.append(("/Work/House", "nobody"))
    look()
    assert one.who("Slab notes.pdf") == []
    assert one.ask("SELECT count(*) FROM item_place WHERE source_key LIKE '%%Old.txt' AND (gone_at IS NOT NULL OR missed > 0)")[0][0] == 1
