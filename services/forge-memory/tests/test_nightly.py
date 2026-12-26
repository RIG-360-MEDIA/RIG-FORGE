"""The nightly job says "fine" only for what it really looked at."""

from __future__ import annotations

import json

import pytest

from forge_memory import nightly
from forge_memory.backup import BackupError
from forge_memory.db import admin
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


def test_every_forge_database_is_looked_at_and_builds_without_a_live_one_are_reported(x, y):
    names = nightly.all_databases(x.settings)
    assert {x.database, y.database} <= set(names) and not {"postgres", "template1"} & set(names)
    pytest.importorskip("qdrant_client")
    with admin(x.settings, y.database) as con:
        if not con.execute("SELECT count(*) FROM index_build").fetchone()[0]:  # other tests may have made some
            assert "nothing to compare" in nightly.compare_live(x.settings, y.database)
        con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES ('try', 'm', 'x')")
    with pytest.raises(NotFine, match="none is live"):
        nightly.compare_live(x.settings, y.database)


def test_the_names_of_towns_are_counted_for_the_library_and_skipped_for_a_firm(x):
    assert "no list of towns" in nightly.refresh_names(x.settings, x.database)


def test_the_keys_of_every_database_are_loaded_with_one_command(x, monkeypatch, capsys):
    """After a crash the key tables are empty. One command at the start of the server must open every door again."""
    from forge_memory import __main__ as command
    from forge_memory.db import admin

    monkeypatch.setattr(command.Settings, "from_env", staticmethod(lambda: x.settings))
    monkeypatch.setattr(command, "all_databases", lambda settings, wait=0: [x.database])
    with admin(x.settings, x.database) as con:
        con.execute("DELETE FROM pass_key")
    with pytest.raises(Exception, match="signing key is not loaded"):
        x.make_pass("user:1")
    assert command.main(["keys", "--all"]) == 0
    assert x.make_pass("user:1").startswith("user:1|")


def test_a_command_without_a_database_does_nothing(x):
    from forge_memory import __main__ as command

    with pytest.raises(SystemExit):
        command.main(["keys"])
