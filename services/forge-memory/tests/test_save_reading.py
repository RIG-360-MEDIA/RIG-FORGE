"""A read paper goes into the database whole, or not at all."""

from __future__ import annotations

import itertools

import psycopg
import pytest

pytest.importorskip("forge_ingest")

from forge_ingest.layout import TEXT, Block  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.read import save  # noqa: E402
from forge_memory.read.cut import cut, keep_lost_text  # noqa: E402
from forge_memory.read.paper import Page  # noqa: E402
from test_cut import table  # noqa: E402
from test_law_mends import Library  # noqa: E402

COUNT = itertools.count(1)


@pytest.fixture(scope="module")
def lib(settings, library) -> Library:
    return Library(settings, library)


@pytest.fixture
def paper(lib, tmp_path):
    file = tmp_path / "rules.pdf"
    file.write_bytes(b"%PDF made up " + str(next(COUNT)).encode())
    with lib.login("loader") as con:
        return save.add_paper(con, file, title="Made up rules", address="https://rules.example/a.pdf")


PAGES = (Page(1, "text", "5.1 Front setback is 3 m"), Page(2, "scan_read", "a table", 0.91), Page(3, "not_read", ""))


def pieces():
    return cut([Block(TEXT, 1, "5.1 Front setback is 3 m", (1.0, 2.0, 3.0, 4.0)), table(2, 3)])


def test_the_same_file_is_one_paper(lib, tmp_path):
    one, two = tmp_path / "a.pdf", tmp_path / "b.pdf"
    one.write_bytes(b"%PDF the very same"), two.write_bytes(b"%PDF the very same")
    with lib.login("loader") as con:
        first = save.add_paper(con, one, title="A", address="https://rules.example/1")
        assert save.add_paper(con, two, title="B", address="https://rules.example/2") == first
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT count(*) FROM item_version WHERE hash = %s", (first,)).fetchone()[0] == 1


def test_a_reading_is_saved_with_pages_boxes_and_table_cells(lib, paper):
    with lib.login("worker") as con:
        reading = save.save_reading(con, paper, PAGES, pieces())
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT live, pages_in_file FROM reading WHERE id = %s", (reading,)).fetchone() == (True, 3)
        assert con.execute("SELECT how FROM page WHERE reading_id = %s ORDER BY n", (reading,)).fetchall() == [("text",), ("scan_read",), ("not_read",)]
        rows = con.execute("SELECT kind, clause_key FROM piece WHERE reading_id = %s ORDER BY seq", (reading,)).fetchall()
        assert rows == [("clause", "5.1"), ("table", "5.1")]
        assert con.execute("SELECT p.box FROM piece_place p JOIN piece q ON q.id = p.piece_id WHERE q.reading_id = %s AND q.seq = 1", (reading,)).fetchone()[0] == [1, 2, 3, 4]
        grid = con.execute("SELECT id FROM grid WHERE reading_id = %s", (reading,)).fetchone()[0]
        assert con.execute("SELECT raw, num FROM grid_cell WHERE grid_id = %s AND r = 2 AND c = 2", (grid,)).fetchone() == ("2.5", 2.5)
        assert con.execute("SELECT header_path FROM grid_col WHERE grid_id = %s AND n = 2", (grid,)).fetchone()[0] == ["Front (m)"]


def test_reading_again_replaces_the_old_reading_in_one_step(lib, paper):
    with lib.login("worker") as con:
        first = save.save_reading(con, paper, PAGES, pieces())
        second = save.save_reading(con, paper, PAGES, pieces())
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT id FROM reading WHERE hash = %s AND live", (paper,)).fetchall() == [(second,)]
        assert first != second


def test_a_failure_in_the_middle_leaves_the_old_reading_in_use(lib, paper):
    with lib.login("worker") as con:
        first = save.save_reading(con, paper, PAGES, pieces())
        broken = [*pieces(), pieces()[0].__class__("clause", None)]
        with pytest.raises(psycopg.Error):
            save.save_reading(con, paper, PAGES, broken)
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT id FROM reading WHERE hash = %s", (paper,)).fetchall() == [(first,)]


def test_search_entries_name_the_law_and_the_clause(lib, paper):
    with lib.login("worker") as con:
        save.save_reading(con, paper, PAGES, pieces())
        made = save.make_views(con, paper, label="Made up town | Made up rules 2020")
        again = save.make_views(con, paper, label="Made up town | Made up rules 2020")
    assert made == 1 + 1 + 3 and again == 0  # clause, whole table, three rows
    with admin(lib.settings, lib.database) as con:
        bodies = [r[0] for r in con.execute("SELECT w.body FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s", (paper,))]
    assert all(b.startswith("Made up town | Made up rules 2020") for b in bodies)
    assert any("Plot area = 200 to 299; Front (m) = 2.5" in b for b in bodies)


def test_a_new_card_renews_the_entries_and_a_file_with_two_papers_has_two_labels(lib, paper):
    with lib.login("worker") as con:
        save.save_reading(con, paper, PAGES, pieces())
        save.make_views(con, paper, label="old name")
        made = save.make_views(con, paper, label={1: "Town | Rules", 2: "Town | Rules | change"})
    with admin(lib.settings, lib.database) as con:
        rows = con.execute("SELECT w.kind, w.body FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s",
                           (paper,)).fetchall()
    assert made == len(rows) == 5 and not any("old name" in body for _, body in rows)
    assert all(body.startswith("Town | Rules | change") == (kind != "text") for kind, body in rows)
