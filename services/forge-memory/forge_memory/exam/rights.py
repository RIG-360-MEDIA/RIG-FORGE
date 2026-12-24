"""Questions made from the very words of papers that are only for the house, asked once as the house and once as a stranger.
The house must find them; the stranger must get nothing of them by any way in. No answer model is needed."""

from __future__ import annotations

import argparse
import random
import sys
from datetime import date

from ..answer.open import IN_HOUSE, Desk
from ..db import admin
from ..search.found import Ask
from ..search.shelf import Shelf

# Pieces of files that no item opens to everyone.
CLOSED = """
SELECT p.id, r.hash, p.body, (SELECT a.place_id FROM paper_part a WHERE a.hash = r.hash ORDER BY 1 LIMIT 1), p.kind
FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live
WHERE length(p.body) > 120
  AND EXISTS (SELECT 1 FROM item_version v JOIN item_access a ON a.item_id = v.item_id WHERE v.hash = r.hash AND a.allow AND a.who = %(house)s)
  AND NOT EXISTS (SELECT 1 FROM item_version v JOIN item_access a ON a.item_id = v.item_id WHERE v.hash = r.hash AND a.allow AND a.who = 'group:everyone')"""


def ways_in(desk: Desk, seal: str, piece: int, body: str, place: int) -> dict[str, set[str]]:
    """What each way gives: the fingerprints of the files behind it, or the bare text of the piece."""
    shelf, question, today = Shelf(desk.finder), " ".join(body.split())[:220], date.today()
    ask, rare = Ask(question, place), sorted({word for word in question.split() if len(word) > 6}, key=len, reverse=True)[:3]
    con = desk.chat
    return {
        "search": {hit.file for hit in desk.finder.find(seal, ask).hits},
        "opening": {hit.file for hit in desk.finder.open(seal, [piece], ask, today).values()},
        "words": {hit.file for hit in shelf.words(seal, place, rare)} if rare else set(),
        "page": {str(row[0]) for row in con.execute("SELECT hash FROM open_page(%s, %s)", (seal, piece))},
        "table": {"text" for _ in con.execute("SELECT 1 FROM filled_tables(%s, %s)", (seal, [piece]))} | {"text" for _ in con.execute("SELECT 1 FROM captions(%s, %s)", (seal, [piece]))},
        "next": {"text" for _ in con.execute("SELECT 1 FROM pieces_after(%s, %s)", (seal, [piece]))},
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("build")
    parser.add_argument("--how-many", type=int, default=30)
    args = parser.parse_args()
    desk = Desk(args.database, args.build, None)
    with admin(desk.settings, args.database) as con:
        rows = [row for row in con.execute(CLOSED, {"house": IN_HOUSE}).fetchall() if row[3] is not None]
    closed = {row[1] for row in rows}
    house, stranger, found, leaks = desk.seal(True), desk.seal(False), 0, 0
    picked: list[tuple] = []  # only what the house itself may open today: drafts and replaced papers open for nobody
    for row in random.Random(24).sample(rows, len(rows)):
        if len(picked) >= args.how_many:
            break
        if desk.finder.open(house, [row[0]], Ask("", row[3]), date.today()):
            picked.append(row)
    for piece, file, body, place, kind in picked:
        inside, outside = (ways_in(desk, seal, piece, body, place) for seal in (house, stranger))
        found += file in inside["search"] | inside["opening"]
        for way, got in outside.items():
            if got & (closed | {"text"}):
                leaks += 1
                print(f"LEAK by {way}: a stranger gets piece {piece} ({kind})", flush=True)
    print(f"closed papers {len(closed)}, questions {len(picked)}: the house finds {found}, a stranger gets {leaks}")
    return 1 if leaks or not picked or found < 0.8 * len(picked) else 0


if __name__ == "__main__":
    sys.exit(main())
