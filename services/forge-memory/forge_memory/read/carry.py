"""What was known about a paper goes over to its new reading.

A new reading starts bare: without search entries nobody finds the paper, and without the second looks its tables are doubtful again. The name of the place and
the law comes from the entries of the reading before. A look or a filled copy goes over when the same table stands on the same page word for word.

    python -m forge_memory.read.carry forge_law            papers whose reading in use has no search entries
"""

from __future__ import annotations

import argparse

import psycopg

from ..config import Settings
from ..db import login
from . import save
from .entries_again import labels_of

BEFORE = ("SELECT r.id FROM reading r WHERE r.hash = %s AND EXISTS (SELECT 1 FROM view w JOIN piece p ON p.id = w.piece_id WHERE p.reading_id = r.id) "
          "ORDER BY r.live DESC, r.id DESC LIMIT 1")
ROWS = ("SELECT w.body, coalesce(p.heading, ''), p.body, (SELECT min(page) FROM piece_place l WHERE l.piece_id = p.id) "
        "FROM view w JOIN piece p ON p.id = w.piece_id WHERE p.reading_id = %s AND w.kind = 'text' ORDER BY p.seq")
SAME = ("WITH t AS (SELECT p.id, p.reading_id, p.body, (SELECT min(page) FROM piece_place l WHERE l.piece_id = p.id) AS page, "
        "row_number() OVER (PARTITION BY p.reading_id, p.body ORDER BY p.seq) AS n FROM piece p WHERE p.reading_id IN (%s, %s) AND p.kind = 'table') "
        "SELECT a.id, b.id FROM t a JOIN t b ON a.reading_id = %s AND b.reading_id = %s AND a.body = b.body AND a.page = b.page AND a.n = b.n")
BARE = ("SELECT r.hash FROM reading r WHERE r.live AND EXISTS (SELECT 1 FROM piece p WHERE p.reading_id = r.id) AND EXISTS (SELECT 1 FROM reading o WHERE o.hash = r.hash "
        "AND NOT o.live) AND NOT EXISTS (SELECT 1 FROM view w JOIN piece p ON p.id = w.piece_id WHERE p.reading_id = r.id) ORDER BY 1")
MAP = "(SELECT * FROM unnest(%s::bigint[], %s::bigint[]) AS m (old, new)) m"


def labels_before(con: psycopg.Connection, file_hash: str) -> dict[int, str]:
    """Which name of place and law counts from which page on, as the last reading with search entries had it."""
    found = con.execute(BEFORE, (file_hash,)).fetchone()
    return labels_of(con.execute(ROWS, found).fetchall()) if found else {}


def looks(con: psycopg.Connection, new_of: dict[int, int]) -> int:
    """The second looks, the filled copies and the marks of broken text, from the old passages to the new ones."""
    pairs = (list(new_of), list(new_of.values()))
    con.execute(f"INSERT INTO filled_table (piece_id, body, way, at) SELECT m.new, f.body, f.way, f.at FROM filled_table f JOIN {MAP} ON m.old = f.piece_id "
                "ON CONFLICT DO NOTHING", pairs)
    con.execute(f"INSERT INTO broken_text (piece_id, kind, way, at) SELECT m.new, b.kind, b.way, b.at FROM broken_text b JOIN {MAP} ON m.old = b.piece_id "
                "ON CONFLICT DO NOTHING", pairs)
    return con.execute(
        "INSERT INTO table_look (piece_id, state, title, only_for, unit, intro, notes, readers, why, faults, part_of, body, cells, way, at) "
        "SELECT m.new, k.state, k.title, k.only_for, k.unit, k.intro, k.notes, k.readers, k.why, k.faults, h.new, k.body, k.cells, k.way, k.at "
        f"FROM table_look k JOIN {MAP} ON m.old = k.piece_id LEFT JOIN (SELECT * FROM unnest(%s::bigint[], %s::bigint[]) AS m (old, new)) h ON h.old = k.part_of "
        "WHERE k.part_of IS NULL OR h.new IS NOT NULL ON CONFLICT DO NOTHING", (*pairs, *pairs)).rowcount


def carry(con: psycopg.Connection, file_hash: str) -> str:
    """Words for the list: how much went over. A paper that was never sorted has no entries to take a name from: the sorter makes them."""
    before = con.execute(BEFORE, (file_hash,)).fetchone()
    live = con.execute("SELECT id FROM reading WHERE hash = %s AND live", (file_hash,)).fetchone()
    if before is None or live is None:
        return "not sorted yet"
    labels = labels_before(con, file_hash)
    if not labels:
        return "NO NAME in its old entries: sort it again"
    with con.transaction():
        same = {} if before == live else dict(con.execute(SAME, (before[0], live[0], before[0], live[0])).fetchall())
        taken = looks(con, same)
        entries = save.make_views(con, file_hash, label=labels)
    return f"entries {entries} looks {taken}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    args = parser.parse_args()
    bad = 0
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        for file_hash, in con.execute(BARE).fetchall():
            said = carry(con, file_hash)
            bad += said.startswith("NO NAME")
            print(f"carried {file_hash[:10]} {said}", flush=True)
        left = len(con.execute(BARE).fetchall())
    print(f"DONE papers without search entries: {left}", flush=True)
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
