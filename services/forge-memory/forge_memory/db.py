"""Connections. Each program uses its own login; only the runner uses the administrator."""

from __future__ import annotations

import time

import psycopg
from psycopg import sql

from . import secrets_store
from .config import DATABASE_NAME, Settings, check_name

# Group roles are shared by all databases on a server and can never log in.
GROUPS = ("chat", "loader", "worker", "tester", "checker", "app", "ai", "counter")


def admin(settings: Settings, database: str = "postgres", *, autocommit: bool = False) -> psycopg.Connection:
    return psycopg.connect(
        host=settings.pg_host,
        port=settings.pg_port,
        user=settings.admin_user,
        password=secrets_store.read_file(settings.admin_password_file),
        dbname=database,
        autocommit=autocommit,
        application_name="forge-runner",
    )


def all_databases(settings: Settings, *, wait: float = 0) -> list[str]:
    """Every Forge database on the server. wait: seconds to give a server that is still starting."""
    until = time.monotonic() + wait
    while True:
        try:
            with admin(settings, autocommit=True) as con:
                names = [row[0] for row in con.execute("SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname")]
            return [name for name in names if DATABASE_NAME.match(name)]
        except psycopg.OperationalError:
            if time.monotonic() > until:
                raise
            time.sleep(1)


def login_name(database: str, group: str) -> str:
    if group not in GROUPS:
        raise ValueError(f"unknown group {group}")
    return f"{check_name(database)}__{group}"


def login(settings: Settings, database: str, group: str, *, target: str | None = None,
          autocommit: bool = False) -> psycopg.Connection:
    """Log in as one program of one database. `target` lets a test try the wrong database."""
    return psycopg.connect(
        host=settings.pg_host,
        port=settings.pg_port,
        user=login_name(database, group),
        password=secrets_store.read(settings.secrets_dir, database, f"{group}.pw"),
        dbname=target or database,
        autocommit=autocommit,
        application_name=f"forge-{group}",
    )


def owner_name(database: str) -> str:
    return f"{check_name(database)}__owner"


def ident(name: str) -> sql.Identifier:
    return sql.Identifier(name)
