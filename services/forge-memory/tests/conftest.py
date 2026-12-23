"""Tests run against a real Postgres and a real Qdrant on a test server. All firms, files and people are made up.

Needed settings: FORGE_PG_PORT, FORGE_PG_ADMIN, FORGE_PG_ADMIN_FILE, and for index tests FORGE_QDRANT_URL and
FORGE_QDRANT_KEY_FILE. Without them the tests are skipped, never silently passed.
"""

from __future__ import annotations

import hashlib
import os
import secrets
import shutil
from pathlib import Path

import pytest

pytest.importorskip("psycopg")

from psycopg import sql  # noqa: E402

from forge_memory import keys, migrate  # noqa: E402
from forge_memory.config import Settings  # noqa: E402
from forge_memory.db import GROUPS, admin, login, login_name, owner_name  # noqa: E402


def _drop(settings: Settings, database: str) -> None:
    with admin(settings, autocommit=True) as con:
        con.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(database)))
        for name in [login_name(database, group) for group in GROUPS] + [owner_name(database)]:
            con.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(name)))


@pytest.fixture(scope="session")
def settings(tmp_path_factory: pytest.TempPathFactory) -> Settings:
    if not os.environ.get("FORGE_PG_PORT"):
        pytest.skip("no test server is set")
    base = Settings.from_env()
    folder = tmp_path_factory.mktemp("secrets")
    return Settings(base.pg_host, base.pg_port, base.admin_user, base.admin_password_file, Path(folder))


@pytest.fixture(scope="session")
def make_database(settings: Settings):
    made: list[str] = []
    tag = secrets.token_hex(3)

    def make(kind: str) -> str:
        name = f"forge_{kind}_t{tag}"
        made.append(name)
        migrate.upgrade(settings, name)
        keys.load(settings, name)
        return name

    yield make
    for name in made:
        _drop(settings, name)
    shutil.rmtree(settings.secrets_dir, ignore_errors=True)


@pytest.fixture(scope="session")
def firm_x(make_database) -> str:
    return make_database("firm_xx")


@pytest.fixture(scope="session")
def firm_y(make_database) -> str:
    return make_database("firm_yy")


@pytest.fixture(scope="session")
def library(make_database) -> str:
    return make_database("law")


class Firm:
    """Small helpers to load made-up files through the real logins."""

    def __init__(self, settings: Settings, database: str) -> None:
        self.settings, self.database = settings, database
        with admin(settings, database) as con:
            con.execute("INSERT INTO pack VALUES ('gen', 1) ON CONFLICT DO NOTHING")
            con.execute("INSERT INTO item_type VALUES ('gen.file', 'gen', 'File', 'record', NULL) ON CONFLICT DO NOTHING")
            con.execute("INSERT INTO source (kind, name) SELECT 'nas', 'drive' WHERE NOT EXISTS (SELECT 1 FROM source)")

    def login(self, group: str, **more):
        return login(self.settings, self.database, group, autocommit=True, **more)

    def make_pass(self, *names: str, minutes: int = 5) -> str:
        with self.login("app") as con:
            return con.execute("SELECT make_pass(%s, %s)", (list(names), minutes)).fetchone()[0]

    def add_file(self, title: str, body: str, who: list[str]) -> tuple[str, int]:
        file_hash = hashlib.sha256(f"{title}|{body}".encode()).hexdigest()
        with self.login("loader") as con:
            con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf') ON CONFLICT DO NOTHING", (file_hash,))
            item = con.execute("INSERT INTO item (type_id, title) VALUES ('gen.file', %s) RETURNING id", (title,)).fetchone()[0]
            con.execute("SELECT source_access(%s, %s)", (item, who))
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, file_hash))
        self.read_file(file_hash, body)
        return file_hash, item

    def read_file(self, file_hash: str, body: str, again: int = 0) -> int:
        """A new reading of a file: each line becomes a piece with one search entry."""
        with self.login("worker") as con, con.transaction():
            recipe = con.execute(
                "INSERT INTO recipe (step, name, version, settings_hash) VALUES ('enrich', 'plain', '1', 'x') "
                "ON CONFLICT DO NOTHING RETURNING id"
            ).fetchone() or con.execute("SELECT id FROM recipe WHERE name = 'plain'").fetchone()
            reading = con.execute(
                "INSERT INTO reading (hash, reader, reader_version, pages_in_file, again) VALUES (%s, 'r', '1', 1, %s) RETURNING id",
                (file_hash, again),
            ).fetchone()[0]
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text')", (reading,))
            for number, line in enumerate(body.splitlines(), 1):
                piece = con.execute(
                    "INSERT INTO piece (reading_id, seq, kind, body) VALUES (%s, %s, 'clause', %s) RETURNING id",
                    (reading, number, line),
                ).fetchone()[0]
                con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, 1)", (piece,))
                con.execute(
                    "INSERT INTO view (piece_id, kind, body, body_hash, recipe_id) VALUES (%s, 'text', %s, %s, %s)",
                    (piece, line, hashlib.sha256(line.encode()).hexdigest(), recipe[0]),
                )
            con.execute("SELECT use_reading(%s)", (reading,))
        return reading


@pytest.fixture(scope="session")
def x(settings: Settings, firm_x: str) -> Firm:
    return Firm(settings, firm_x)


@pytest.fixture(scope="session")
def y(settings: Settings, firm_y: str) -> Firm:
    return Firm(settings, firm_y)


@pytest.fixture(scope="session")
def office(x: Firm):
    pytest.importorskip("qdrant_client")
    from made_office import open_office

    yield from open_office(x)
