"""Real logins, not role switching. What one firm's programs may do, and what they can never do."""

from __future__ import annotations

import psycopg
import pytest

from forge_memory import keys
from forge_memory.db import GROUPS, admin, login, login_name

DENIED = psycopg.errors.InsufficientPrivilege


@pytest.mark.parametrize("group", GROUPS)
def test_a_login_cannot_even_connect_to_another_database(settings, x, y, library, group):
    for other in (y.database, library, "postgres", "template1"):
        with pytest.raises(psycopg.OperationalError, match="permission denied for database"):
            login(settings, x.database, group, target=other)


def test_a_wrong_password_is_refused(settings, x):
    with pytest.raises(psycopg.OperationalError, match="password authentication failed"):
        psycopg.connect(host=settings.pg_host, port=settings.pg_port, user=login_name(x.database, "chat"),
                        password="wrong", dbname=x.database)
    with pytest.raises(psycopg.OperationalError):
        psycopg.connect(host=settings.pg_host, port=settings.pg_port, user=settings.admin_user, dbname="postgres", password="")


@pytest.mark.parametrize("group", GROUPS)
def test_a_login_is_only_its_own_group(x, group):
    with x.login(group) as con:
        assert con.execute("SELECT current_user::text").fetchone()[0] == f"forge_{group}"
        for other in GROUPS:
            if other != group:
                with pytest.raises(DENIED):
                    con.execute(f"SET ROLE forge_{other}")
        con.execute("SET ROLE NONE")
        with pytest.raises(DENIED):
            con.execute("SELECT 1 FROM item LIMIT 1")


@pytest.mark.parametrize("group", GROUPS)
def test_no_login_can_read_a_key_delete_rows_or_make_tables(x, group):
    with x.login(group) as con:
        for table in ("pass_key", "seal_key", "special_group", "signature_never"):
            with pytest.raises((DENIED, psycopg.errors.UndefinedTable)):
                con.execute(f"SELECT * FROM {table}")
        tables = [r[0] for r in con.execute("SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace")]
        assert len(tables) > 50
        for table in tables:
            with pytest.raises(DENIED):
                con.execute(f'DELETE FROM "{table}" WHERE false')
            with pytest.raises(DENIED):
                con.execute(f'TRUNCATE "{table}"')
        for making in ("CREATE TABLE mine (x int)", "CREATE TEMP TABLE mine (x int)", "CREATE FUNCTION f() RETURNS int LANGUAGE sql AS 'SELECT 1'"):
            with pytest.raises(DENIED):
                con.execute(making)


@pytest.mark.parametrize("group", GROUPS)
def test_no_program_can_say_a_paper_is_checked(x, group):
    file_hash, item = x.add_file(f"checked by {group}", "words", ["group:staff"])
    with x.login(group) as con:
        for forbidden in (
            f"UPDATE item_version SET status = 'current' WHERE item_id = {item}",
            f"INSERT INTO item_version (item_id, hash, status) VALUES ({item}, '{file_hash}', 'current')",
            "UPDATE fact SET status = 'approved'",
            "INSERT INTO fact (type_id, about_thing, num, printed, unit, status, said_by) VALUES ('a', 1, 1, '1', 'm', 'approved', 'x')",
        ):
            with pytest.raises(psycopg.Error):
                con.execute(forbidden)


@pytest.mark.parametrize("group", GROUPS)
def test_no_program_can_write_a_signature_in_the_library(settings, library, group):
    with login(settings, library, group, autocommit=True) as con:
        for table in ("signature", "law_status", "review", "place_list_signed", "law_over"):
            with pytest.raises(DENIED):
                con.execute(f"INSERT INTO {table} DEFAULT VALUES")
        with pytest.raises(DENIED):
            con.execute("UPDATE law_event SET ok_by = '{a,b}'")
        with pytest.raises(DENIED):
            con.execute("UPDATE law SET by_itself = 'yes'")


@pytest.mark.parametrize("special", ["group:checkers", "group:erasers", "group:admins"])
def test_special_groups_are_shut_until_a_person_opens_them(x, special):
    with pytest.raises(psycopg.Error, match="not open"):
        x.make_pass("user:1", special)


def test_a_pass_of_one_firm_is_worth_nothing_in_another(settings, x, y):
    hash_x, _ = x.add_file("fee note of X", "The fee of X is 11 lakh", ["user:5"])
    hash_y, _ = y.add_file("fee note of Y", "The fee of Y is 22 lakh", ["user:5"])
    pass_x, pass_y = x.make_pass("user:5"), y.make_pass("user:5")
    for firm, right, wrong, words in ((x, pass_x, pass_y, "11 lakh"), (y, pass_y, pass_x, "22 lakh")):
        with firm.login("chat") as con:
            ids = list(range(1, 5000))
            rows = con.execute("SELECT body FROM get_pieces(%s, %s)", (right, ids)).fetchall()
            assert any(words in r[0] for r in rows)
            with pytest.raises(psycopg.Error, match="pass not valid"):
                con.execute("SELECT body FROM get_pieces(%s, %s)", (wrong, ids))


def test_even_with_the_same_key_the_firm_is_part_of_the_pass(settings, x, y):
    """If someone copies one key file into two firms by mistake, passes still do not cross."""
    with admin(settings, x.database) as con:
        secret = con.execute("SELECT secret FROM pass_key").fetchone()[0]
    with admin(settings, y.database) as con:
        con.execute("UPDATE pass_key SET secret = %s", (secret,))
    try:
        with y.login("chat") as con, pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM get_pieces(%s, '{1}')", (x.make_pass("user:5"),))
    finally:
        keys.load(settings, y.database)


def test_changed_old_or_made_up_passes_are_refused(settings, x):
    good = x.make_pass("user:5")
    names, until, mark = good.split("|")
    bad = [f"user:6|{until}|{mark}", f"{names}|{int(until) + 60}|{mark}", f"{names}|1|{mark}", "", "user:5", f"{names}|{until}|"]
    with x.login("chat") as con:
        for one in [*bad, None]:
            with pytest.raises(psycopg.Error):
                con.execute("SELECT * FROM get_pieces(%s, '{1}')", (one,))
        assert con.execute("SELECT count(*) FROM get_pieces(%s, '{1}')", (good,)).fetchone()
        keys.change_pass_key(settings, x.database)
        with pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM get_pieces(%s, '{1}')", (good,))


def test_without_its_key_the_door_is_shut(settings, x):
    good = x.make_pass("user:5")
    with admin(settings, x.database) as con:
        assert con.execute("SELECT relpersistence::text FROM pg_class WHERE relname = 'pass_key'").fetchone()[0] == "u"
        assert con.execute("SELECT relpersistence::text FROM pg_class WHERE relname = 'seal_key'").fetchone()[0] == "u"
        con.execute("DELETE FROM pass_key")
    try:
        with x.login("chat") as con, pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM get_pieces(%s, '{1}')", (good,))
        with pytest.raises(psycopg.Error, match="key is not loaded"):
            x.make_pass("user:5")
    finally:
        keys.load(settings, x.database)


def test_the_ai_login_can_never_write_a_fact(x):
    file_hash, _ = x.add_file("photo", "a wall", ["group:staff"])
    with admin(x.settings, x.database) as con:
        piece, reading = con.execute("SELECT p.id, p.reading_id FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s", (file_hash,)).fetchone()
        con.execute("INSERT INTO seen_name (name) VALUES ('width') ON CONFLICT DO NOTHING")
        fact = con.execute("INSERT INTO recipe (step, name, version, settings_hash, made) VALUES ('measure', 'ruler', '1', 'x', 'measured') RETURNING id").fetchone()[0]
    with x.login("ai") as con:
        with pytest.raises(psycopg.Error, match="cannot write facts"):
            con.execute("INSERT INTO seen (reading_id, piece_id, name, num, unit, recipe_id) VALUES (%s, %s, 'width', 3, 'm', %s)", (reading, piece, fact))


def test_the_library_holds_nothing_of_a_firm(settings, library, x):
    """Public rules only: no user, firm or project words in any text column."""
    with admin(settings, library) as con:
        columns = con.execute(
            "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' "
            "AND data_type IN ('text', 'jsonb', 'ARRAY')").fetchall()
        for table, column in columns:
            if table in ("firm_info", "special_group"):
                continue
            found = con.execute(f'SELECT 1 FROM "{table}" WHERE "{column}"::text ~* %s LIMIT 1', (x.database.removeprefix("forge_"),)).fetchone()
            assert found is None, f"{table}.{column}"
