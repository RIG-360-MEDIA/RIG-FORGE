"""Make the search entries of papers again when the rule for making them has changed (save.with_leads), without sorting the papers again.

    python -m forge_memory.read.entries_again forge_law [--keep] [--only ab12 ...]
Without --keep it only counts. The name of the place and the law at the start of an entry is taken from the entries that are there. A paper whose plain
entries would change too is left alone and named: then something else is different, and somebody should look."""

from __future__ import annotations

import argparse
from collections import Counter
from collections.abc import Iterable, Sequence

import psycopg

from ..config import Settings
from ..db import login
from . import save

ROWS = ("SELECT w.body, coalesce(p.heading, ''), p.body, (SELECT min(page) FROM piece_place l WHERE l.piece_id = p.id) "
        "FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND r.live AND w.kind = 'text' ORDER BY p.seq")
PLAIN = ("SELECT w.piece_id, w.body_hash FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND r.live AND w.kind = 'text'")
ALL = "SELECT w.piece_id, w.kind, w.body_hash FROM view w JOIN piece p ON p.id = w.piece_id JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND r.live"


class NotTheSame(RuntimeError):
    """The plain entries would change too."""


def label_in(entry: str, heading: str, body: str) -> str | None:
    """"Punjab | Building Rules, 2021 | 2021-08-31" out of an entry that goes on with the heading and the words of its passage."""
    top = entry.removesuffix(f"\n{body}")
    if top == entry:
        return None
    if not heading:
        return top
    return top.removesuffix(heading).removesuffix(" | ") if top.endswith(heading) else None


def labels_of(rows: Iterable[Sequence]) -> dict[int, str]:
    """Which label counts from which page on."""
    out: dict[int, str] = {}
    last = None
    for entry, heading, body, page in rows:
        found = label_in(entry, heading, body or "")
        if found is not None and found != last:
            out.setdefault(page or 1, found)
            last = found
    if out:
        out[1] = out.get(1, out[min(out)])
    return out


def again(con: psycopg.Connection, file_hash: str, *, keep: bool) -> int:
    """How many entries are new. Nothing is written without keep, or when a plain entry would change."""
    labels = labels_of(con.execute(ROWS, (file_hash,)).fetchall())
    if not labels:
        return 0
    plain, before = set(con.execute(PLAIN, (file_hash,)).fetchall()), set(con.execute(ALL, (file_hash,)).fetchall())
    with con.transaction() as step:
        save.make_views(con, file_hash, label=labels)
        if set(con.execute(PLAIN, (file_hash,)).fetchall()) != plain:
            raise NotTheSame(file_hash)
        new = len(set(con.execute(ALL, (file_hash,)).fetchall()) - before)
        if not keep:
            raise psycopg.Rollback(step)
    return new


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--keep", action="store_true")
    parser.add_argument("--only", nargs="*", default=[], help="beginnings of fingerprints")
    args = parser.parse_args()
    count: Counter[str] = Counter()
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        files = [row[0] for row in con.execute("SELECT DISTINCT r.hash FROM reading r JOIN piece p ON p.reading_id = r.id WHERE r.live AND p.kind = 'table' ORDER BY 1")]
        for file_hash in files:
            if args.only and not file_hash.startswith(tuple(args.only)):
                continue
            try:
                new = again(con, file_hash, keep=args.keep)
            except NotTheSame:
                count["left alone"] += 1
                print(f"left alone, its plain entries would change: {file_hash[:10]}", flush=True)
                continue
            count["papers"] += 1
            count["papers with new entries"] += bool(new)
            count["new entries"] += new
    print(f"{'KEPT' if args.keep else 'ONLY COUNTED'} {dict(count)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
