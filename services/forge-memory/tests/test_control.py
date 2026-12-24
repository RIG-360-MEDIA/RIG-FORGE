"""The control room never says fine about something it could not look at, and a failed exam is on top."""

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402
from forge_memory.door import control  # noqa: E402
from forge_memory.door.try_page import guarded  # noqa: E402

NOW = datetime(2026, 5, 2, 9, 0, tzinfo=timezone.utc)


def test_only_real_faults_call_somebody():
    signs = control.counted("rules library", [("files waiting", 5), ("half-done upgrades", 1), ("late jobs (backup, checks)", 0)])
    assert [sign.level for sign in signs] == ["look", "act", "fine"]


def test_a_night_without_a_report_or_too_long_ago_is_never_fine(tmp_path):
    assert [s.level for s in control.of_night(tmp_path / "none.json", NOW)] == ["not known"]
    file = tmp_path / "nightly.json"
    file.write_text(json.dumps({"when": (NOW - timedelta(hours=40)).isoformat(), "parts": [{"part": "backup", "ok": True, "words": "whole"}, {"part": "compare", "ok": False, "words": "2 missing"}]}))
    assert [s.level for s in control.of_night(file, NOW)] == ["act", "fine", "act"]


def test_exams_are_held_to_their_marks_and_practice_never_counts_as_passed(tmp_path):
    file = tmp_path / "scores.json"
    base = {"name": "North", "when": "1 May 2026", "asked": 100}
    file.write_text(json.dumps([{**base, "right": 95, "dangerous": 0}, {**base, "right": 95, "dangerous": 1}, {**base, "right": 80, "dangerous": 0}, {**base, "right": 99, "dangerous": 0, "practice": True}]))
    signs = control.of_scores(file)
    assert [s.level for s in signs] == ["fine", "act", "act", "look"] and "NOT passed" in signs[1].words and "passed" not in signs[3].words
    file.write_text("[{}]")
    assert control.of_scores(file)[0].level == "not known"


def test_a_program_that_is_away_needs_somebody():
    def away(*_, **__):
        raise httpx.ConnectError("no")

    assert control.of_service("the door", "http://x", away).level == "act"
    assert control.of_service("the door", "http://x", lambda *_, **__: httpx.Response(200)).level == "fine"


def test_the_page_puts_the_worst_first_and_writes_names_safely():
    page = control.page_of([control.Sign("a", "calm", "fine", "0"), control.Sign("b", "work", "look", "3"), control.Sign("c", "<b>fault</b>", "act", "1")], NOW)
    assert "1 thing needs somebody" in page and page.index("fault") < page.index("work") < page.index("calm") and "<b>fault" not in page
    assert "Not everything could be looked at" in control.page_of([control.Sign("a", "x", "not known", "")], NOW)


def test_the_page_opens_only_with_its_key():
    app = guarded("k" * 30)
    app.get("/")(lambda: "inside")
    page = TestClient(app)
    assert page.get("/").status_code == 403 and page.get("/?key=wrong").status_code == 403
    assert page.get("/?key=" + "k" * 30).text == '"inside"'
    with pytest.raises(ValueError):
        guarded("short")
