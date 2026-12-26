"""Signing keys. They live in files and are loaded at start into tables that Postgres leaves out of its copies."""

from __future__ import annotations

import psycopg

from . import secrets_store
from .config import Settings, check_name
from .db import admin

SEAL = "seal.{n}.key"


def firm_id(database: str) -> str:
    return check_name(database).removeprefix("forge_")


def load(settings: Settings, database: str) -> None:
    """Run after every start of the server: after a crash these tables are empty and every door stays shut."""
    pass_secret = secrets_store.make(settings.secrets_dir, database, "pass.key")
    first_seal = secrets_store.make(settings.secrets_dir, database, SEAL.format(n=1))
    with admin(settings, database) as con:
        con.execute(
            "INSERT INTO firm_info (firm_id, core_version) VALUES (%s, 1) ON CONFLICT (one) DO NOTHING",
            (firm_id(database),),
        )
        _put_pass(con, pass_secret)
        con.execute(
            "INSERT INTO seal_key (k, secret) VALUES (1, %s) ON CONFLICT (k) DO NOTHING", (first_seal,)
        )


def change_pass_key(settings: Settings, database: str) -> None:
    """Every pass made before this moment stops working. Done after each restore."""
    secret = secrets_store.make(settings.secrets_dir, database, "pass.key", replace=True)
    with admin(settings, database) as con:
        _put_pass(con, secret)


def _put_pass(con: psycopg.Connection, secret: str) -> None:
    con.execute(
        "INSERT INTO pass_key (secret) VALUES (%s) ON CONFLICT (one) DO UPDATE SET secret = EXCLUDED.secret",
        (secret,),
    )
