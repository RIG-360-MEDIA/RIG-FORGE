"""The nightly job says "fine" only for what it really looked at."""

from __future__ import annotations

import json

import pytest

from forge_memory import nightly
from forge_memory.backup import BackupError
from forge_memory.index.compare import Report
from forge_memory.nightly import Line, NotFine, run, say, write


def broken() -> str:
    raise BackupError("the copy is damaged: base.tar.gz")


def test_one_broken_part_does_not_hide_the_others():
    lines = run([("backup", broken), ("odd", lambda: 1 / 0), ("search copy", lambda: "all the same")])
    assert [line.ok for line in lines] == [False, False, True]
    assert "damaged" in lines[0].words and "ZeroDivisionError" in lines[1].words


@pytest.mark.parametrize("report, words", [
    (Report(files=5, points=50, waiting=2), "2 of 5 files still wait"),
    (Report(files=5, points=50, missing=["a"], different=["b"]), "2 files differ"),
    (Report(stopped="a person must look"), "a person must look"),
])
def test_anything_not_the_same_is_not_fine(report, words):
    with pytest.raises(NotFine, match=words):
        say(report)


def test_the_same_is_fine():
    assert say(Report(files=5, points=50)).startswith("5 files and 50 passages")


def test_the_result_file_is_whole_and_an_empty_night_is_not_a_good_night(tmp_path):
    file = tmp_path / "work" / "nightly.json"
    write([Line("backup", True, "x"), Line("search copy", False, "y")], file)
    got = json.loads(file.read_text("utf-8"))
    assert got["ok"] is False and [part["part"] for part in got["parts"]] == ["backup", "search copy"]
    write([], file)
    assert json.loads(file.read_text("utf-8"))["ok"] is False
    assert not list(file.parent.glob("*.new"))


def test_every_forge_database_is_looked_at_and_one_without_a_search_copy_is_reported(x, y):
    names = nightly.all_databases(x.settings)
    assert {x.database, y.database} <= set(names) and not {"postgres", "template1"} & set(names)
    pytest.importorskip("qdrant_client")
    with pytest.raises(NotFine, match="no search copy is live"):
        nightly.compare_live(x.settings, y.database)
