"""How fast is opening passages when the library is full? Makes its own made-up library, measures, and takes it away again.

    python speed/passages.py [passages] [--keep]

Pass mark (plan, A10): 12 passages open in under 50 ms for 95 of 100 questions at 600,000 passages."""

from __future__ import annotations

import random
import sys
import time

from psycopg import sql

from forge_memory import keys, migrate
from forge_memory.config import Settings
from forge_memory.db import admin, login

DATABASE = "forge_law_speed"
PER_PAPER = 240
WORDS = "building open space setback plot width road height floor area ratio parking stair exit fire tank rain water solar gate wall"

FILL = """
SET session_replication_role = replica;
INSERT INTO thing (kind, name) SELECT 'place', 'Place ' || n FROM generate_series(1, 800) n;
INSERT INTO place_in (place_id, inside) SELECT id, CASE WHEN id - m <= 36 THEN m ELSE m + 1 + (id - m) % 36 END
  FROM thing, (SELECT min(id) m FROM thing WHERE name = 'Place 1') q WHERE name LIKE 'Place %' AND id > m;
INSERT INTO pack VALUES ('speed', 1); INSERT INTO item_type VALUES ('speed.paper', 'speed', 'Paper', 'record', NULL);
INSERT INTO recipe (step, name, version, settings_hash) VALUES ('sort', 'speed', '1', 'x');
INSERT INTO original (hash, place, media) SELECT md5('p' || n) || md5('q' || n), 'x', 'pdf' FROM generate_series(1, %(papers)s) n;
INSERT INTO item (type_id, title) SELECT 'speed.paper', 'Paper ' || n FROM generate_series(1, %(papers)s) n;
INSERT INTO item_version (item_id, hash) SELECT i.id, md5('p' || split_part(i.title, ' ', 2)) || md5('q' || split_part(i.title, ' ', 2)) FROM item i WHERE type_id = 'speed.paper';
INSERT INTO item_access (item_id, who, allow, given_by) SELECT id, 'group:everyone', true, 'speed' FROM item WHERE type_id = 'speed.paper';
INSERT INTO reading (hash, reader, reader_version, pages_in_file, live) SELECT hash, 'speed', '1', 80, true FROM original;
INSERT INTO page (reading_id, n, how) SELECT r.id, n, 'text' FROM reading r, generate_series(1, 80) n;
INSERT INTO piece (reading_id, seq, kind, clause_key, heading, body)
  SELECT r.id, n, CASE WHEN n %% 5 = 0 THEN 'table' ELSE 'clause' END, (n / 3 + 1)::text, 'Rule ' || (n / 3 + 1), n || ' ' || repeat(%(words)s || ' ', 6)
  FROM reading r, generate_series(1, %(each)s) n;
INSERT INTO piece_place (piece_id, page) SELECT id, seq / 3 + 1 FROM piece;
INSERT INTO paper_part (hash, page_from, page_to, place_id, family, role, stage, title, dated, proof, agreed, recipe_id)
  SELECT v.hash, 1, 81, (SELECT min(id) FROM thing WHERE name = 'Place 1') + (n / 4) %% 800, 'family ' || n / 4,
    CASE n %% 4 WHEN 0 THEN 'main' ELSE 'change' END, CASE WHEN n %% 11 = 0 THEN 'draft' ELSE 'final' END, 'Paper ' || n,
    date '2010-01-01' + ((n %% 4) * 900 + n %% 300)::int, '[{"page": 1, "words": "x"}]', true, (SELECT max(id) FROM recipe)
  FROM (SELECT hash, row_number() OVER (ORDER BY id) n FROM item_version) v;
INSERT INTO part_touch (part_id, clause, action, page) SELECT id, c::text, 'replace', c FROM paper_part, generate_series(1, 80, 9) c WHERE role = 'change';
SET session_replication_role = origin;
"""


def fill(settings: Settings, passages: int) -> None:
    with admin(settings, autocommit=True) as con:
        con.execute(sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(DATABASE)))
    migrate.upgrade(settings, DATABASE)
    keys.load(settings, DATABASE)
    with admin(settings, DATABASE, autocommit=True) as con:
        for step in FILL.strip().split(";\n"):
            con.execute(sql.SQL(step.replace("%(papers)s", str(passages // PER_PAPER)).replace("%(each)s", str(PER_PAPER))
                                .replace("%(words)s", "'" + WORDS + "'").replace("%%", "%")))
        con.execute("ANALYZE")
        print("size:", con.execute("SELECT pg_size_pretty(pg_database_size(current_database())), (SELECT count(*) FROM piece)").fetchone())


def timed(times: list[float]) -> str:
    times.sort()
    return f"middle {times[len(times) // 2]:.0f} ms, 95 of 100 under {times[int(len(times) * 0.95)]:.0f} ms, slowest {times[-1]:.0f} ms"


def measure(settings: Settings, how_many: int, tries: int = 200) -> None:
    random.seed(7)
    with login(settings, DATABASE, "app", autocommit=True) as app, login(settings, DATABASE, "chat", autocommit=True) as con, admin(settings, DATABASE) as look:
        papers = look.execute("SELECT r.id, p.place_id, p.hash FROM paper_part p JOIN reading r ON r.hash = p.hash WHERE p.role = 'main' AND p.stage = 'final'").fetchall()
        opened, changes, drafts, got = [], [], [], 0
        for _ in range(tries):
            seal = app.execute("SELECT make_pass('{user:1,group:everyone}', 5)").fetchone()[0]
            reading, place, _ = random.choice(papers)
            ids = [r[0] for r in look.execute("SELECT id FROM piece WHERE reading_id BETWEEN %s AND %s ORDER BY random() LIMIT %s", (reading, reading + 5, how_many)).fetchall()]
            start = time.perf_counter()
            rows = con.execute("SELECT * FROM open_rules(%s, %s, %s)", (seal, ids, place)).fetchall()
            opened.append((time.perf_counter() - start) * 1000)
            got += len(rows)
            start = time.perf_counter()
            con.execute("SELECT * FROM rule_changes(%s, %s)", (seal, ids[:12])).fetchall()
            changes.append((time.perf_counter() - start) * 1000)
            start = time.perf_counter()
            con.execute("SELECT * FROM known_drafts(%s, %s)", (seal, place)).fetchall()
            drafts.append((time.perf_counter() - start) * 1000)
    print(f"open {how_many} passages: {timed(opened)} (rows back {got / tries:.0f})\n  their later changes: {timed(changes)}\n  known drafts: {timed(drafts)}")


def main() -> None:
    settings, passages = Settings.from_env(), int(next((a for a in sys.argv[1:] if a.isdigit()), 600_000))
    if "--again" not in sys.argv:
        start = time.monotonic()
        fill(settings, passages)
        print(f"filled in {time.monotonic() - start:.0f} s")
    for how_many in (12, 60, 80):
        measure(settings, how_many)
    if "--keep" not in sys.argv:
        with admin(settings, autocommit=True) as con:
            con.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(DATABASE)))


if __name__ == "__main__":
    main()
