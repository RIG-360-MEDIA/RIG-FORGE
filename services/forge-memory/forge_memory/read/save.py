"""A read paper into the database: pages, pieces with their boxes, tables with their cells, and the search entries."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterator, Mapping, Sequence
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..search.torn import joined
from .cut import DIGITS, Piece, cut_rows_from_body
from .leads import definitions, lead_of, lines_on_top, on_top, title_again, words_above
from .look.damage import damage
from .look.seen import Seen
from .numbers import UNCLEAR
from .paper import READER, READER_VERSION, Page

DEVANAGARI = re.compile(r"[\u0900-\u097f]")
NUMBER = re.compile(r"^-?\d{1,3}(?:,\d{2,3})*(?:\.\d+)?$|^-?\d+(?:\.\d+)?$")
VIEW_RECIPE = ("enrich", "plain words", "1", "label+heading+body")


def fingerprint(file: Path) -> str:
    with file.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def add_paper(con: psycopg.Connection, file: Path, *, title: str, address: str, more: dict[str, str] | None = None,
              who: Sequence[str] = ("group:everyone",)) -> str:
    """The same bytes are the same paper, whatever the site calls them. Returns the fingerprint."""
    file_hash = fingerprint(file)
    with con.transaction():
        new = con.execute(
            "INSERT INTO original (hash, place, media, bytes) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING hash",
            (file_hash, str(file), file.suffix.lstrip(".").lower() or "unknown", file.stat().st_size)).fetchone()
        if new:
            item = con.execute("INSERT INTO item (type_id, title, details) VALUES ('rules.paper', %s, %s) RETURNING id",
                               (title[:500], Jsonb({"address": address, **(more or {})}))).fetchone()[0]
            con.execute("SELECT source_access(%s, %s)", (item, list(who)))
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, file_hash))
    return file_hash


def language(text: str) -> str:
    letters = sum(c.isalpha() for c in text)
    return "hi" if letters and len(DEVANAGARI.findall(text)) / letters > 0.3 else "en"


def _number(raw: str) -> Decimal | None:
    text = raw.translate(DIGITS).strip()
    if not NUMBER.match(text):
        return None
    try:
        return Decimal(text.replace(",", ""))
    except InvalidOperation:
        return None


def save_reading(con: psycopg.Connection, file_hash: str, pages: Sequence[Page], pieces: Sequence[Piece]) -> int:
    """All or nothing. The new reading takes over from the old one at the very end."""
    with con.transaction():
        again = con.execute("SELECT coalesce(max(again) + 1, 0) FROM reading WHERE hash = %s AND reader = %s AND reader_version = %s",
                            (file_hash, READER, READER_VERSION)).fetchone()[0]
        reading = con.execute(
            "INSERT INTO reading (hash, reader, reader_version, pages_in_file, again) VALUES (%s, %s, %s, %s, %s) RETURNING id",
            (file_hash, READER, READER_VERSION, len(pages), again)).fetchone()[0]
        scores = {page.n: page.score for page in pages}
        with con.cursor() as cur:
            cur.executemany("INSERT INTO page (reading_id, n, how, score) VALUES (%s, %s, %s, %s)",
                            [(reading, page.n, page.how, page.score) for page in pages])
        ids: list[int] = []
        for number, piece in enumerate(pieces, 1):
            ids.append(put_piece(con, reading, number, piece, ids[piece.parent] if piece.parent is not None else None, scores))
        put_places_and_tables(con, reading, pieces, ids)
        con.execute("SELECT use_reading(%s)", (reading,))
    return reading


def put_piece(con: psycopg.Connection, reading: int, number: int, piece: Piece, parent: int | None, scores: Mapping[int, float | None]) -> int:
    quality = [score for page in piece.pages if (score := scores.get(page)) is not None]
    return con.execute(
        "INSERT INTO piece (reading_id, parent_id, seq, kind, clause_key, heading, body, lang, read_quality) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
        (reading, parent, number, piece.kind, piece.clause_key, piece.heading or None, piece.body, language(piece.body or ""), min(quality) if quality else None)).fetchone()[0]


def put_places_and_tables(con: psycopg.Connection, reading: int, pieces: Sequence[Piece], ids: Sequence[int]) -> None:
    with con.cursor() as cur:
        cur.executemany("INSERT INTO piece_place (piece_id, page, box) VALUES (%s, %s, %s)",
                        [(ids[n], page, list(box) or None) for n, piece in enumerate(pieces) for page, box in piece.spots])
    _save_tables(con, reading, pieces, ids)


def damage_of(table: Any) -> list[str]:
    """What the reader itself complained about and what the damage check finds in the table as it stands."""
    rows = tuple(tuple(cell.replace(UNCLEAR, "") for cell in row) for row in (*table.header, *table.body))
    return [*map(str, table.issues), *damage(Seen("first reader", table.page_start, rows, len(table.header), table.caption or ""))]


def _save_tables(con: psycopg.Connection, reading: int, pieces: Sequence[Piece], ids: Sequence[int]) -> None:
    saved: dict[int, int] = {}  # one table may be shown in several pieces; its cells are stored once, with the first
    for number, piece in enumerate(pieces):
        table = piece.table
        if table is None or id(table) in saved or not table.ncols:
            continue
        found = damage_of(table)
        grid = con.execute(
            "INSERT INTO grid (reading_id, piece_id, title, page_from, page_to, checks_passed, problem) VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (reading, ids[number], table.caption or None, table.page_start, table.page_end, not found, "; ".join(found)[:500] or None)).fetchone()[0]
        saved[id(table)] = grid
        with con.cursor() as cur:
            cur.executemany("INSERT INTO grid_col (grid_id, n, header_path) VALUES (%s, %s, %s)", [
                (grid, c + 1, list(dict.fromkeys(row[c].strip() for row in table.header if row[c].strip())) or [f"column {c + 1}"])
                for c in range(table.ncols)])
            cur.executemany("INSERT INTO grid_cell (grid_id, r, c, raw, num, doubt, page) VALUES (%s, %s, %s, %s, %s, %s, %s)", [
                (grid, r, c + 1, cell.replace(UNCLEAR, ""), _number(cell), UNCLEAR in cell, table.page_start if table.page_start == table.page_end else None)
                for r, row in enumerate(table.body, 1) for c, cell in enumerate(row) if cell.strip()])


def make_views(con: psycopg.Connection, file_hash: str, *, label: str | Mapping[int, str]) -> int:
    """Search entries of the reading in use. Each one names the place and the law, so a bare clause can still be found.

    label: one for the whole file, or one per first page when a file holds several papers. Old entries go in the same step."""
    labels = {1: label} if isinstance(label, str) else dict(label)
    with con.transaction():
        con.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING", VIEW_RECIPE)
        recipe = con.execute("SELECT id FROM recipe WHERE (step, name, version, settings_hash) = (%s, %s, %s, %s)", VIEW_RECIPE).fetchone()[0]
        rows = con.execute(
            "SELECT p.id, p.kind, coalesce(p.heading, ''), coalesce(k.body, f.body, p.body), p.lang, (SELECT min(page) FROM piece_place l WHERE l.piece_id = p.id), "
            "(SELECT array_agg(l.box::float8[]) FROM piece_place l WHERE l.piece_id = p.id AND l.box IS NOT NULL) "
            "FROM piece p JOIN reading r ON r.id = p.reading_id LEFT JOIN filled_table f ON f.piece_id = p.id "
            "LEFT JOIN table_look k ON k.piece_id = p.id AND k.state IN ('good', 'differs') WHERE r.hash = %s AND r.live ORDER BY p.seq", (file_hash,)).fetchall()
        rows = with_leads(rows)
        entries = [(piece, kind, body, hashlib.sha256(body.encode("utf8")).hexdigest(), lang, recipe)
                   for row in rows for piece, kind, body, lang in _entries(row, labels)]
        there = {tuple(r) for r in con.execute(
            "SELECT w.piece_id, w.kind, w.body_hash FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id "
            "WHERE r.hash = %s AND r.live", (file_hash,))}
        if there == {(piece, kind, body_hash) for piece, kind, _, body_hash, _, _ in entries}:
            return 0
        con.execute("SELECT drop_views(%s)", (file_hash,))
        with con.cursor() as cur:
            cur.executemany("INSERT INTO view (piece_id, kind, body, body_hash, lang, recipe_id) VALUES (%s, %s, %s, %s, %s, %s) "
                            "ON CONFLICT DO NOTHING", entries)
    return len({entry[:2] + entry[3:4] for entry in entries})


def with_leads(rows: Sequence[Sequence[Any]]) -> list[tuple[Any, ...]]:
    """A table is searched together with the sentence above it: "corridor" may stand only there. A long table in several pieces has it in each,
    and its later pieces get the title and the headings of the first one: without them "Up to 12m = 4" is all that a search would know."""
    done, above, table, began, stood = [], "", "", 0, (0, None)
    tops = lines_on_top(row[3] or "" for row in rows if row[1] not in ("table", "page"))
    for piece, kind, heading, body, lang, page, *boxes in rows:
        box = boxes[0][0] if boxes and boxes[0] and (kind == "table" or len(boxes[0]) == 1) else None  # a passage over a page turn has no one place
        if kind == "table":
            if table and 0 <= (page or 0) - began <= 1:
                body = joined(table, body or "") or body
            lead = lead_of(words_above(above, stood[1], box) if stood[0] == page else above, heading)
            heading, table, began = "\n".join(part for part in (heading, lead) if part), body or "", page or 0
        elif kind != "page" and not title_again(body or "", table) and not on_top(body or "", tops):
            above, table, stood = body or "", "", (page, box)
        done.append((piece, kind, heading, body, lang, page))
    return done


def _entries(row: Sequence[Any], labels: Mapping[int, str]) -> Iterator[tuple[int, str, str, str]]:
    piece, kind, heading, body, lang, page = row
    label = next((labels[first] for first in sorted(labels, reverse=True) if first <= (page or 1)), "")
    top = " | ".join(part for part in (label, heading) if part)
    if kind != "table":
        yield piece, "text", f"{top}\n{body}", lang
        for words in definitions(body or "") if kind != "page" else ():
            yield piece, "row", f"{top}\n{words}", lang
        return
    yield piece, "table", f"{top}\n{body[:1500]}", lang
    for words in cut_rows_from_body(body):
        yield piece, "row", f"{top}\n{words}", lang
