"""One database that is not ours, or one that is broken, must never keep the server and the keys of all others down."""

from __future__ import annotations

import pytest

pytest.importorskip("psycopg")

import psycopg  # noqa: E402

from forge_memory import __main__ as command  # noqa: E402
from forge_memory import keys  # noqa: E402

NAMES = ["forge_firm_a", "forge_law_app", "forge_law_b", "forge_law_c"]


@pytest.fixture
def loaded(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    done: list[str] = []

    def load(_settings: object, database: str) -> None:
        if database == "forge_law_b":
            raise psycopg.OperationalError("broken")
        done.append(database)

    monkeypatch.setattr(command, "all_databases", lambda _settings, wait=0: NAMES)
    monkeypatch.setattr(command.Settings, "from_env", classmethod(lambda cls: object()))
    monkeypatch.setattr(keys, "ours", lambda _settings, database: database != "forge_law_app")
    monkeypatch.setattr(keys, "load", load)
    return done


def test_all_others_get_their_keys(loaded: list[str], capsys: pytest.CaptureFixture[str]) -> None:
    assert command.main(["keys", "--all"]) == 1  # one is broken: said, and seen by whoever starts it
    assert loaded == ["forge_firm_a", "forge_law_c"]
    said = capsys.readouterr()
    assert "forge_law_app" in said.out and "forge_law_b" in said.err


def test_a_database_that_is_not_ours_is_no_fault(loaded: list[str], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(command, "all_databases", lambda _settings, wait=0: ["forge_firm_a", "forge_law_app"])
    assert command.main(["keys", "--all"]) == 0


def test_a_database_that_was_named_must_work(loaded: list[str]) -> None:
    with pytest.raises(psycopg.OperationalError):
        command.main(["keys", "forge_law_b"])


def test_ours_is_known_by_its_core(settings, library: str) -> None:
    assert keys.ours(settings, library)
    assert not keys.ours(settings, "postgres")
