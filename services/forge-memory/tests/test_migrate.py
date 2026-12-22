"""One command makes or upgrades a database, and nothing is ever half done."""

from __future__ import annotations

import shutil

import psycopg
import pytest

from forge_memory import migrate
from forge_memory.db import admin


@pytest.fixture
def folder(tmp_path):
    target = tmp_path / "migrations"
    shutil.copytree(migrate.FOLDER, target)
    return target


def _tables(settings, database) -> int:
    with admin(settings, database) as con:
        return con.execute("SELECT count(*) FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace").fetchone()[0]


def test_second_run_changes_nothing(settings, firm_x):
    before = _tables(settings, firm_x)
    assert before > 50
    assert migrate.upgrade(settings, firm_x) == []
    assert _tables(settings, firm_x) == before


def test_an_edited_old_file_is_refused(settings, firm_x, folder):
    file = folder / "core" / "0001_items.sql"
    file.write_text(file.read_text(encoding="utf8") + "\n-- edited\n", encoding="utf8")
    with pytest.raises(migrate.MigrationError, match="edited"):
        migrate.upgrade(settings, firm_x, folder)


def test_a_failing_step_leaves_nothing_behind(settings, firm_x, folder):
    before = _tables(settings, firm_x)
    (folder / "core" / "9001_bad.sql").write_text("CREATE TABLE half_done (x int); SELECT 1 / 0;", encoding="utf8")
    with pytest.raises(psycopg.errors.DivisionByZero):
        migrate.upgrade(settings, firm_x, folder)
    assert _tables(settings, firm_x) == before
    assert migrate.upgrade(settings, firm_x) == []


def test_a_database_newer_than_the_code_is_refused(settings, firm_x, folder):
    sorted((folder / "core").glob("*.sql"))[-1].unlink()
    with pytest.raises(migrate.MigrationError, match="does not know"):
        migrate.upgrade(settings, firm_x, folder)


def test_a_step_cannot_be_slipped_in_between(settings, firm_x, folder):
    (folder / "core" / "0002_slipped.sql").write_text("SELECT 1;", encoding="utf8")
    with pytest.raises(migrate.MigrationError):
        migrate.upgrade(settings, firm_x, folder)


def test_names_that_are_not_ours_are_refused(settings):
    for name in ("postgres", "forge_firm_x; drop table item", "forge_firm_X", ""):
        with pytest.raises(Exception, match="database name"):
            migrate.upgrade(settings, name)
