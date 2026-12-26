"""A paper that is read again, whole or only its lost pages, keeps its search entries, its second looks and everything that was read before."""

from __future__ import annotations

import pytest

pytest.importorskip("forge_ingest")

from forge_ingest.layout import TEXT, Block  # noqa: E402

from forge_memory.db import admin  # noqa: E402
from forge_memory.read import carry, lost_pages, save  # noqa: E402
from forge_memory.read.cut import cut  # noqa: E402
from forge_memory.read.paper import Page  # noqa: E402
from test_cut import table  # noqa: E402
from test_save_reading import lib, paper  # noqa: E402, F401

PAGES = (Page(1, "text", "5.1 Front setback is 3 m"), Page(2, "not_read", ""), Page(3, "scan_read", "a table", 0.9), Page(4, "text", "7 Stairs"))
NAME = "Made up town | Made up rules 2020"


def first_pieces():
    return cut([Block(TEXT, 1, "5.1 Front setback is 3 m", (1.0, 2.0, 3.0, 4.0)), table(3, 3), Block(TEXT, 4, "7 Stairs shall be 1.2 m wide", (1.0, 2.0, 3.0, 4.0))])


def read_and_looked_at(con, file_hash):
    reading = save.save_reading(con, file_hash, PAGES, first_pieces())
    save.make_views(con, file_hash, label=NAME)
    piece = con.execute("SELECT id FROM piece WHERE reading_id = %s AND kind = 'table'", (reading,)).fetchone()[0]
    con.execute("INSERT INTO table_look (piece_id, state, readers, body, way) VALUES (%s, 'good', '{a,b}', '| Plot area | Front |\n|---|---|\n| up to 100 | 2 |', 'test')", (piece,))
    save.make_views(con, file_hash, label=NAME)
    return reading


def entries(con, file_hash):
    return con.execute("SELECT w.kind, w.body FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND r.live ORDER BY p.seq, w.id",
                       (file_hash,)).fetchall()


def test_a_whole_new_reading_takes_the_name_and_the_looks_with_it(lib, paper):  # noqa: F811
    with lib.login("worker") as con:
        read_and_looked_at(con, paper)
        before = entries(con, paper)
        save.save_reading(con, paper, PAGES, first_pieces())
        assert entries(con, paper) == []
        said = carry.carry(con, paper)
        assert entries(con, paper) == before and "looks 1" in said
        assert (paper,) not in con.execute(carry.BARE).fetchall()


def test_a_paper_that_was_never_sorted_is_left_to_the_sorter(lib, paper):  # noqa: F811
    with lib.login("worker") as con:
        save.save_reading(con, paper, PAGES, first_pieces())
        assert carry.carry(con, paper) == "not sorted yet"


def test_a_found_page_goes_in_at_its_place_and_the_rest_stays_as_it_was(lib, paper):  # noqa: F811
    with lib.login("worker") as con:
        old = read_and_looked_at(con, paper)
        before = entries(con, paper)
        new = lost_pages.put_in(con, paper, [Page(2, "scan_read", "6 Parking is one car", 0.8)], cut([Block(TEXT, 2, "6 Parking is one car for each flat", (1.0, 2.0, 3.0, 4.0))]))
        after = entries(con, paper)
    assert [row for row in after if "Parking" not in row[1]] == before and sum("Parking" in body for _, body in after) == 1
    assert all(body.startswith(NAME) for _, body in after)
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT n, how FROM page WHERE reading_id = %s ORDER BY n", (new,)).fetchall() == [(1, "text"), (2, "scan_read"), (3, "scan_read"), (4, "text")]
        assert [r[0] for r in con.execute("SELECT (SELECT min(page) FROM piece_place l WHERE l.piece_id = p.id) FROM piece p WHERE reading_id = %s ORDER BY seq", (new,))] == [1, 2, 3, 4]
        cells = "SELECT c.r, c.c, c.raw, c.num FROM grid_cell c JOIN grid g ON g.id = c.grid_id WHERE g.reading_id = %s ORDER BY 1, 2"
        assert con.execute(cells, (old,)).fetchall() == con.execute(cells, (new,)).fetchall() != []
        assert con.execute("SELECT q.clause_key FROM piece p JOIN piece q ON q.id = p.parent_id WHERE p.reading_id = %s AND p.kind = 'table'", (new,)).fetchall() \
            == con.execute("SELECT q.clause_key FROM piece p JOIN piece q ON q.id = p.parent_id WHERE p.reading_id = %s AND p.kind = 'table'", (old,)).fetchall()
        assert con.execute("SELECT count(*) FROM table_look k JOIN piece p ON p.id = k.piece_id WHERE p.reading_id = %s", (new,)).fetchone()[0] == 1


def test_only_neighbours_are_read_together():
    assert lost_pages.runs([49, 2, 3, 372]) == [[2, 3], [49], [372]]


def test_whole_pages_kept_at_the_end_stay_there():
    old = [(1, None, "clause", 1), (2, None, "clause", 9), (3, None, "page", 1)]
    new = [cut([Block(TEXT, 5, "6 Parking", (1.0, 2.0, 3.0, 4.0))])[0], cut([Block(TEXT, 12, "8 Lifts", (1.0, 2.0, 3.0, 4.0))])[0]]
    assert lost_pages._order(old, new) == [("old", 0), ("new", 0), ("old", 1), ("new", 1), ("old", 2)]


def test_the_pages_are_moved_back_to_their_place_in_the_book(tmp_path, monkeypatch):
    pdfium = pytest.importorskip("pypdfium2")
    book = pdfium.PdfDocument.new()
    for _ in range(6):
        book.new_page(200, 200)
    book.save(str(tmp_path / "book.pdf"))
    monkeypatch.setattr(lost_pages, "read_pdf", lambda file, threads: type("P", (), {
        "pages": tuple(Page(n + 1, "scan_read", "x", 0.9) for n in range(len(pdfium.PdfDocument(str(file))))), "blocks": (table(1, 3),), "problems": ()})())
    pages, pieces, _ = lost_pages.read_only(tmp_path / "book.pdf", [2, 5, 6], threads=1)
    assert [page.n for page in pages] == [2, 5, 6]
    assert [piece.pages for piece in pieces] == [[2], [5]] and [piece.table.page_start for piece in pieces] == [2, 5]
