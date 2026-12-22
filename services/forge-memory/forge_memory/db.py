"""Connections. Each program uses its own login; only the runner uses the administrator."""

from __future__ import annotations

import psycopg
from psycopg import sql

from . import secrets_store
from .config import Settings, check_name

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
