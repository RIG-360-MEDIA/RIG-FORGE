"""The second look of a table in the library: who may write it, who may read it, and that everybody who reads tables gets it. Made-up papers."""

from __future__ import annotations

import itertools

import psycopg
import pytest

from forge_memory.db import admin, login
from forge_memory.read.look.decide import DIFFERS, GOOD, NO_TABLE, PICTURE_ONLY, Decision
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.store import Look, save_looks
from forge_memory.read.save import make_views

DENIED = psycopg.errors.InsufficientPrivilege
COUNT = itertools.count(1)
STORED = "Open space\n| Plot size | Front Rear |\n|---|---|\n| Up to 100 | 1.5 1.0 |"
TABLE = Seen("picture model", 1, (("Plot size", "Front", "Rear"), ("Up to 100", "1.5", "1.0")), 1, "Table 5: Open space", unit="metres")
TWO = ("picture model", "words of the page")


class Shelf:
    def __init__(self, settings, database) -> None:
        self.settings, self.database, self.hash = settings, database, f"look{next(COUNT)}"
        with admin(settings, database) as con:
            con.execute("UPDATE special_group SET open = true WHERE who = 'group:checkers'")
            con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", (self.hash,))
            item = con.execute("INSERT INTO item (type_id, title) VALUES ('rules.paper', 'Rule') RETURNING id").fetchone()[0]
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, self.hash))
            con.execute("SELECT source_access(%s, %s)", (item, ["group:checkers"]))
            reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '1', 1) RETURNING id", (self.hash,)).fetchone()[0]
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text')", (reading,))
            self.pieces = [con.execute("INSERT INTO piece (reading_id, seq, kind, body) VALUES (%s, %s, 'table', %s) RETURNING id", (reading, n, STORED)).fetchone()[0] for n in (1, 2, 3, 4)]
            for piece in self.pieces:
                con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, 1)", (piece,))
            con.execute("SELECT use_reading(%s)", (reading,))

    def login(self, group):
        return login(self.settings, self.database, group, autocommit=True)

    def person(self, *more) -> str:
        with self.login("app") as con:
            return con.execute("SELECT make_pass(%s, 5)", (["user:anna", *more],)).fetchone()[0]


@pytest.fixture
def shelf(settings, library):
    out = Shelf(settings, library)
    a, b, c, d = out.pieces
    with out.login("worker") as con:
        save_looks(con, [Look(a, Decision(GOOD, TABLE, (), TWO, ""), None, ["2 columns, the page has 3"]), Look(b, Decision(DIFFERS, TABLE, ((1, 2),), TWO, "1 cells differ")),
                         Look(c, Decision(PICTURE_ONLY, TABLE, (), (), "words are missing")), Look(d, Decision(NO_TABLE, None, (), (), "running text, no table"))], "look-1")
    return out


def test_a_second_run_writes_over_the_first_one_and_the_piece_stays(shelf):
    a = shelf.pieces[0]
    with shelf.login("worker") as con:
        save_looks(con, [Look(a, Decision(DIFFERS, TABLE, ((1, 1),), TWO, "1 cells differ"))], "look-2")
    with admin(shelf.settings, shelf.database) as con:
        assert con.execute("SELECT state, way FROM table_look WHERE piece_id = %s", (a,)).fetchone() == (DIFFERS, "look-2")
        assert con.execute("SELECT body FROM piece WHERE id = %s", (a,)).fetchone()[0] == STORED


@pytest.mark.parametrize("group", ["chat", "worker", "app", "loader"])
def test_no_program_can_delete_a_look(shelf, group):
    with shelf.login(group) as con, pytest.raises(DENIED):
        con.execute("DELETE FROM table_look WHERE false")


def test_the_chat_reads_looks_only_with_a_pass_that_may_see_the_paper(shelf):
    with shelf.login("chat") as con:
        with pytest.raises(DENIED):
            con.execute("SELECT 1 FROM table_look")
        got = {row[0]: row[1:] for row in con.execute("SELECT piece_id, state, title, unit, cells FROM table_looks(%s, %s)", (shelf.person("group:checkers"), shelf.pieces)).fetchall()}
        assert [got[piece][0] for piece in shelf.pieces] == [GOOD, DIFFERS, PICTURE_ONLY, NO_TABLE]
        assert got[shelf.pieces[0]][1:3] == ("Table 5: Open space", "metres") and got[shelf.pieces[1]][3]["open"] == [[1, 2]]
        assert not con.execute("SELECT 1 FROM table_looks(%s, %s)", (shelf.person(), shelf.pieces)).fetchall()
        assert not con.execute("SELECT 1 FROM doubtful_tables(%s)", (shelf.person(),)).fetchall()


def test_who_asks_for_the_filled_table_gets_the_settled_look(shelf):
    with shelf.login("chat") as con:
        got = dict(con.execute("SELECT piece_id, body FROM filled_tables(%s, %s)", (shelf.person("group:checkers"), shelf.pieces)).fetchall())
    a, b, c, d = shelf.pieces
    assert "| Up to 100 | 1.5 | 1.0 |" in got[a] and "| Up to 100 | 1.5 | (unclear) |" in got[b] and c not in got and d not in got


def test_the_named_list_holds_what_is_not_settled_page_by_page(shelf):
    with shelf.login("chat") as con:
        seal, last = shelf.person("group:checkers"), shelf.pieces[0]
        got = con.execute("SELECT piece_id, hash, page, state, why FROM doubtful_tables(%s, %s, 10)", (seal, last)).fetchall()
    assert got[:2] == [(shelf.pieces[1], shelf.hash, 1, DIFFERS, "1 cells differ"), (shelf.pieces[2], shelf.hash, 1, PICTURE_ONLY, "words are missing")]


def test_the_search_entries_are_made_from_the_look(shelf):
    with shelf.login("worker") as con:
        make_views(con, shelf.hash, label="Rule 1")
    with admin(shelf.settings, shelf.database) as con:
        rows = [body for body, in con.execute("SELECT body FROM view WHERE piece_id = %s AND kind = 'row'", (shelf.pieces[0],))]
    assert any("Front = 1.5" in body and "Rear = 1.0" in body for body in rows)


@pytest.mark.parametrize("change", ["readers = '{one}'", "body = ''", "cells = '{\"open\": [[1, 1]]}'", "state = 'fine'", "state = 'differs'"])
def test_good_can_not_be_written_without_two_readers_or_with_open_cells(shelf, change):
    with shelf.login("worker") as con, pytest.raises(psycopg.errors.CheckViolation):
        con.execute(f"UPDATE table_look SET {change} WHERE piece_id = %s", (shelf.pieces[0],))
