"""Numbered migrations with a recorded fingerprint. One command makes or upgrades a database."""

from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass
from pathlib import Path

import psycopg
from psycopg import sql

from . import roles
from .config import Settings, check_name, kind_of
from .db import admin, ident

FOLDER = Path(__file__).resolve().parent.parent / "migrations"
FILE_NAME = re.compile(r"^\d{4}_[a-z0-9_]+\.sql$")
LOCK = 741_001

LEDGER = """
CREATE SCHEMA IF NOT EXISTS setup;
CREATE TABLE IF NOT EXISTS setup.migration_log (
  name text PRIMARY KEY,
  fingerprint text NOT NULL,
  ms int NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
)
"""


class MigrationError(RuntimeError):
    """The database and the migration files do not agree."""


@dataclass(frozen=True)
class Step:
    name: str
    text: str

    @property
    def fingerprint(self) -> str:
        return hashlib.sha256(self.text.encode("utf8")).hexdigest()


def steps_for(kind: str, folder: Path = FOLDER) -> list[Step]:
    """Every database has the core tables; the law library and the firms have their own on top."""
    parts = ["core", "law" if kind == "law" else "firm"]
    found = []
    for part in parts:
        for path in sorted((folder / part).glob("*.sql")):
            if not FILE_NAME.match(path.name):
                raise MigrationError(f"bad migration name {path.name}")
            text = path.read_text(encoding="utf8").replace("\r\n", "\n")
            found.append(Step(f"{part}/{path.name}", text))
    numbers = [step.name[: step.name.index("_")] for step in found]
    if len(numbers) != len(set(numbers)):
        raise MigrationError("two migrations have the same number")
    return found


def pending(con: psycopg.Connection, steps: list[Step]) -> list[Step]:
    done = dict(con.execute("SELECT name, fingerprint FROM setup.migration_log ORDER BY name").fetchall())
    known = {step.name for step in steps}
    unknown = sorted(set(done) - known)
    if unknown:
        raise MigrationError(f"the database has steps this code does not know: {', '.join(unknown)}")
    waiting = []
    for step in steps:
        if step.name not in done:
            waiting.append(step)
        elif done[step.name] != step.fingerprint:
            raise MigrationError(f"{step.name} was edited after it was used; add a new file instead")
        elif waiting and waiting[-1].name.split("/")[0] == step.name.split("/")[0]:
            raise MigrationError(f"{waiting[-1].name} was added before a step that is already used")
    return waiting


def apply(con: psycopg.Connection, owner: str, steps: list[Step]) -> list[str]:
    """Each file is one transaction: it is there fully or not at all."""
    names = []
    for step in steps:
        began = time.monotonic()
        with con.transaction():
            con.execute(sql.SQL("SET LOCAL ROLE {}").format(ident(owner)))
            con.execute("SET LOCAL search_path = public, pg_temp")
            con.execute(step.text)
            con.execute("RESET ROLE")
            con.execute(
                "INSERT INTO setup.migration_log (name, fingerprint, ms) VALUES (%s, %s, %s)",
                (step.name, step.fingerprint, int((time.monotonic() - began) * 1000)),
            )
        names.append(step.name)
    return names


def upgrade(settings: Settings, database: str, folder: Path = FOLDER) -> list[str]:
    """Make the database when it is new, then bring it to the newest step."""
    check_name(database)
    with admin(settings, autocommit=True) as con:
        con.execute("SELECT pg_advisory_lock(%s)", (LOCK,))
        roles.make_groups(con)
        owner = roles.make_owner(con, database)
        if con.execute("SELECT 1 FROM pg_database WHERE datname = %s", (database,)).fetchone() is None:
            con.execute(sql.SQL("CREATE DATABASE {} OWNER {} TEMPLATE template0").format(ident(database), ident(owner)))
        roles.make_logins(con, settings, database)
        with admin(settings, database, autocommit=True) as inner:
            inner.execute(LEDGER)
            inner.execute("REVOKE ALL ON SCHEMA setup FROM PUBLIC")
            done = apply(inner, owner, pending(inner, steps_for(kind_of(database), folder)))
            # A function added by hand is closed too, until someone opens it.
            inner.execute("ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC")
            return done
