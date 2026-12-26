"""Read only the pages of a paper that could not be read before. The new reading holds the old one as it was, with the found pages in their places.

A book of two thousand pages with five lost ones needs minutes this way and not hours. A found page is cut by itself: a clause that began on the page before it
has no number here, and says so by having none."""

from __future__ import annotations

import tempfile
from collections.abc import Collection, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any

import psycopg

from . import save
from .carry import labels_before, looks
from .cut import Piece, cut, keep_lost_text
from .paper import READER, READER_VERSION, Page, read_pdf

PIECES = "SELECT id, parent_id, kind, coalesce((SELECT min(page) FROM piece_place l WHERE l.piece_id = p.id), 0) FROM piece p WHERE reading_id = %s ORDER BY seq"
COPY = ("INSERT INTO piece (reading_id, parent_id, seq, kind, clause_key, heading, body, cells, picture, lang, read_quality, shape, at, by_whom) "
        "SELECT %s, %s, %s, kind, clause_key, heading, body, cells, picture, lang, read_quality, shape, at, by_whom FROM piece WHERE id = %s RETURNING id")
MAP = "(SELECT * FROM unnest(%s::bigint[], %s::bigint[]) AS m (old, new)) m"


def runs(pages: Sequence[int]) -> list[list[int]]:
    """Neighbours together: a table may go on over the page turn. Pages from different places must never be joined."""
    out: list[list[int]] = []
    for n in sorted(pages):
        if out and out[-1][-1] == n - 1:
            out[-1].append(n)
        else:
            out.append([n])
    return out


def _moved(piece: Piece, by: int, first: int) -> Piece:
    """The piece at its place in the paper. A stitched table is one object for all its pieces, so its pages are moved once, by the caller."""
    return replace(piece, spots=tuple((page + by, box) for page, box in piece.spots), parent=None if piece.parent is None else piece.parent + first)


def read_only(file: Path, wanted: Sequence[int], threads: int) -> tuple[list[Page], list[Piece], list[str]]:
    import pypdfium2 as pdfium

    pages: list[Page] = []
    pieces: list[Piece] = []
    problems: list[str] = []
    for run in runs(wanted):
        with tempfile.TemporaryDirectory(prefix="forge-pages-") as folder:
            part = Path(folder) / "pages.pdf"
            source, some = pdfium.PdfDocument(str(file)), pdfium.PdfDocument.new()
            try:
                some.import_pages(source, [n - 1 for n in run])
                some.save(str(part))
            finally:
                some.close()
                source.close()
            paper = read_pdf(part, threads=threads)
        by = run[0] - 1
        found, _ = keep_lost_text(cut(paper.blocks), {page.n: page.text for page in paper.pages})
        for table in {id(piece.table): piece.table for piece in found if piece.table is not None}.values():
            table.page_start, table.page_end = table.page_start + by, table.page_end + by
            table.boxes = [(page + by, box) for page, box in table.boxes]
        pieces += [_moved(piece, by, len(pieces)) for piece in found]
        pages += [replace(page, n=page.n + by) for page in paper.pages]
        problems += [f"pages {run[0]}-{run[-1]}: {problem}" for problem in paper.problems]
    return pages, pieces, problems


def _order(old: Sequence[tuple[int, int | None, str, int]], new: Sequence[Piece]) -> list[tuple[str, int]]:
    """Every new piece stands before the first old one of a later page. The whole pages that were kept at the end of the old reading stay at the end."""
    out: list[tuple[str, int]] = []
    waiting = sorted(range(len(new)), key=lambda n: (min(new[n].pages, default=0), n))
    for place, (_, _, kind, page) in enumerate(old):
        while waiting and (kind == "page" or page > min(new[waiting[0]].pages, default=0)):
            out.append(("new", waiting.pop(0)))
        out.append(("old", place))
    return out + [("new", n) for n in waiting]


def put_in(con: psycopg.Connection, file_hash: str, pages: Sequence[Page], pieces: Sequence[Piece], out: Collection[int] = ()) -> int:
    """All or nothing: a new reading out of the old one and the found pages, with its search entries and its second looks.

    out: old pieces that the found pages take the place of. The old reading keeps them."""
    with con.transaction():
        old, in_file = con.execute("SELECT id, pages_in_file FROM reading WHERE hash = %s AND live", (file_hash,)).fetchone()
        labels = labels_before(con, file_hash)
        again = con.execute("SELECT coalesce(max(again) + 1, 0) FROM reading WHERE hash = %s AND reader = %s AND reader_version = %s",
                            (file_hash, READER, READER_VERSION)).fetchone()[0]
        reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file, again) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                              (file_hash, READER, READER_VERSION, in_file, again)).fetchone()[0]
        con.execute("INSERT INTO page (reading_id, n, how, score, picture) SELECT %s, n, how, score, picture FROM page WHERE reading_id = %s AND NOT n = ANY(%s)",
                    (reading, old, [page.n for page in pages]))
        for page in pages:
            con.execute("INSERT INTO page (reading_id, n, how, score) VALUES (%s, %s, %s, %s)", (reading, page.n, page.how, page.score))
        rows = [row for row in con.execute(PIECES, (old,)).fetchall() if row[0] not in out]
        new_of: dict[int, int] = {}
        ids = [0] * len(pieces)
        scores = {page.n: page.score for page in pages}
        for seq, (which, n) in enumerate(_order(rows, pieces), 1):
            if which == "old":
                number, parent, _, _ = rows[n]
                new_of[number] = con.execute(COPY, (reading, new_of.get(parent), seq, number)).fetchone()[0]
            else:
                ids[n] = save.put_piece(con, reading, seq, pieces[n], ids[pieces[n].parent] if pieces[n].parent is not None else None, scores)
        pairs: tuple[Any, ...] = (list(new_of), list(new_of.values()))
        con.execute("INSERT INTO piece_place (piece_id, page, box, sheet, cell_range, second_from, second_to) SELECT m.new, l.page, l.box, l.sheet, l.cell_range, l.second_from, "
                    f"l.second_to FROM piece_place l JOIN {MAP} ON m.old = l.piece_id ORDER BY l.id", pairs)
        _copy_grids(con, old, reading, new_of)
        save.put_places_and_tables(con, reading, pieces, ids)
        looks(con, new_of)
        con.execute("SELECT use_reading(%s)", (reading,))
        if labels:
            save.make_views(con, file_hash, label=labels)
    return reading


def _copy_grids(con: psycopg.Connection, old: int, reading: int, new_of: dict[int, int]) -> None:
    grids: dict[int, int] = {}
    for grid, piece, goes_on in con.execute("SELECT id, piece_id, continues FROM grid WHERE reading_id = %s ORDER BY id", (old,)).fetchall():
        if piece is not None and piece not in new_of:
            continue
        grids[grid] = con.execute(
            "INSERT INTO grid (reading_id, piece_id, title, notes, page_from, page_to, sheet, hidden, continues, checks_passed, problem) "
            "SELECT %s, %s, title, notes, page_from, page_to, sheet, hidden, %s, checks_passed, problem FROM grid WHERE id = %s RETURNING id",
            (reading, new_of.get(piece), grids.get(goes_on), grid)).fetchone()[0]
    pairs = (list(grids), list(grids.values()))
    con.execute("INSERT INTO grid_col (grid_id, n, header_path, means, unit, samples) SELECT m.new, g.n, g.header_path, g.means, g.unit, g.samples "
                f"FROM grid_col g JOIN {MAP} ON m.old = g.grid_id", pairs)
    con.execute("INSERT INTO grid_cell (grid_id, r, c, raw, num, rng, day, page, box, doubt, formula, span_r, span_c, hidden) SELECT m.new, g.r, g.c, g.raw, g.num, g.rng, g.day, "
                f"g.page, g.box, g.doubt, g.formula, g.span_r, g.span_c, g.hidden FROM grid_cell g JOIN {MAP} ON m.old = g.grid_id", pairs)


def find(con: psycopg.Connection, file_hash: str, file: Path, threads: int) -> str:
    """Words for the list. A page that is empty again stays marked as not read."""
    lost = [n for n, in con.execute("SELECT p.n FROM page p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND r.live AND p.how = 'not_read' ORDER BY p.n", (file_hash,))]
    pages, pieces, problems = read_only(file, lost, threads) if lost else ([], [], [])
    found = [page for page in pages if page.how != "not_read"]
    if not found or not pieces:
        return f"lost pages {len(lost)} found 0 problems {problems[:3]}"
    put_in(con, file_hash, found, pieces)
    return f"lost pages {len(lost)} found {len(found)} pieces {len(pieces)} tables {sum(piece.kind == 'table' for piece in pieces)} problems {problems[:3]}"
