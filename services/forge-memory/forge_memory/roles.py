"""Logins. One set per database, so a login of one firm cannot even connect to another firm's database."""

from __future__ import annotations

import psycopg
from psycopg import sql

from . import secrets_store
from .config import Settings, check_name
from .db import GROUPS, ident, login_name, owner_name


def _role_exists(con: psycopg.Connection, name: str) -> bool:
    return con.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (name,)).fetchone() is not None


def make_groups(con: psycopg.Connection) -> None:
    for group in GROUPS:
        name = f"forge_{group}"
        if not _role_exists(con, name):
            con.execute(sql.SQL("CREATE ROLE {} NOLOGIN").format(ident(name)))
    # The stock databases are not for programs.
    for stock in ("postgres", "template1"):
        con.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(ident(stock)))


def make_owner(con: psycopg.Connection, database: str) -> str:
    """The owner of the tables cannot log in and is not an administrator."""
    owner = owner_name(database)
    if not _role_exists(con, owner):
        con.execute(sql.SQL("CREATE ROLE {} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE").format(ident(owner)))
    return owner


def make_logins(con: psycopg.Connection, settings: Settings, database: str) -> list[str]:
    """Real logins with their own passwords. Each one becomes its group role at login and has nothing of its own."""
    check_name(database)
    con.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(ident(database)))
    made = []
    for group in GROUPS:
        name, role = login_name(database, group), f"forge_{group}"
        password = secrets_store.make(settings.secrets_dir, database, f"{group}.pw")
        # Only the scrambled form is sent, so a password can never reach a server log.
        hashed = con.pgconn.encrypt_password(password.encode(), name.encode(), b"scram-sha-256").decode()
        verb = "ALTER" if _role_exists(con, name) else "CREATE"
        con.execute(
            sql.SQL("{} ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD {} CONNECTION LIMIT 40")
            .format(sql.SQL(verb), ident(name), sql.Literal(hashed))
        )
        con.execute(sql.SQL("GRANT {} TO {} WITH INHERIT FALSE, SET TRUE, ADMIN FALSE").format(ident(role), ident(name)))
        con.execute(sql.SQL("ALTER ROLE {} SET role = {}").format(ident(name), sql.Literal(role)))
        con.execute(sql.SQL("ALTER ROLE {} SET search_path = public, pg_temp").format(ident(name)))
        con.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(ident(database), ident(name)))
        made.append(name)
    return made
