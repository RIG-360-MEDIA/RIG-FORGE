"""Links inside the library, piece by piece: what a passage points at, and what a changing paper alters in its main rule.

    python -m forge_memory.read.links forge_law            all papers
    python -m forge_memory.read.links forge_law --only ab12cd34ef ...

The links hang on the live reading. A copy of the database carries them along with all numbers of the pieces, so building a search copy does not touch them.
Reading a paper again gives its pieces new numbers and takes the old links away; this program then writes them again, a few minutes for the whole library.
So it runs after reading and after the cards, and before the search copy is made. Safe to run again at any time: a paper's new links replace its old ones at once."""

from __future__ import annotations

import argparse
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .anchors import Anchors, Piece, Place, anchors_of
from .refers import Pointer, pointers, targets
from .ties import ties_of

ACT = re.compile(r"\b(?:act|ordinance|adhiniyam|sanhita|bill)\b")
UNNAMED = {"the Act", "another law", "a national standard"}  # nothing says which paper is meant
FIRST = {True: 6, False: 3}  # pieces that come along: a long table whole, an annexure or a rule with its beginning


@dataclass(frozen=True)
class Card:
    hash: str
    first: int
    last: int
    family: str
    place: int | None
    role: str
    day: date | None
    latest: bool
    item: int | None = None


@dataclass
class Library:
    cards: Mapping[str, Sequence[Card]]
    pieces: Mapping[str, Sequence[Piece]]
    anchors: dict[str, Anchors]
    families: Mapping[str, str]  # a law as a paper names it -> its short name here

    def there(self, paper: str) -> Anchors:
        if paper not in self.anchors:
            self.anchors[paper] = anchors_of(self.pieces.get(paper, ()))
        return self.anchors[paper]

    def card_at(self, paper: str, page: int) -> Card | None:
        return next((c for c in self.cards.get(paper, ()) if c.first <= page <= c.last), None)

    def mains(self, card: Card) -> list[Card]:
        """The main texts a change belongs to: the one that counts today first, then the newest."""
        same = [c for some in self.cards.values() for c in some if c.role in ("main", "consolidated") and c.family == card.family and c.place == card.place and c.hash != card.hash]
        return sorted(same, key=lambda c: (not c.latest, -(c.day or date.min).toordinal()))

    def named(self, law: str, card: Card | None) -> list[Card]:
        """The one law with this name. Two laws with one name in two places: only the one of the same place."""
        family = self.families.get(law)
        same = [c for some in self.cards.values() for c in some if family and c.family == family and c.role in ("main", "consolidated")]
        if len({c.place for c in same}) > 1:
            same = [c for c in same if card and c.place == card.place]
        return sorted(same, key=lambda c: (not c.latest, -(c.day or date.min).toordinal()))


def _spread(places: Sequence[Place], table: bool) -> list[list[int]]:
    return [[piece, n] for n, place in enumerate(places[:4]) for piece in place.pieces[:FIRST[table]]]


def _pointer(piece: Piece, one: Pointer, paper: str, card: Card | None, lib: Library) -> dict[str, Any] | None:
    row = {"piece": piece.id, "said": one.said, "label": str(one.label), "to": [], "other": False, "item": None}
    table = one.label.kind == "table"
    if not one.law:
        found = targets(piece, one.label, lib.there(paper))
        if found:
            return {**row, "to": _spread(found, table)}
    if one.law in UNNAMED:
        return None
    if card and card.role == "change" and (not one.law or one.law == "the main rule"):
        laws = lib.mains(card)[:1]
    else:
        laws = lib.named(one.law, card)[:1] if one.law else []
    for law in laws:
        found = lib.there(law.hash).find(one.label)
        if found:
            return {**row, "to": _spread(found, table), "other": True}
    if one.law and one.law != "the main rule":
        row["said"] = f"{one.said} of {one.law}"
        if laws:
            return {**row, "item": laws[0].item}
    return row


def _tie(tie, card: Card, lib: Library) -> dict[str, Any]:
    to = [piece for law in lib.mains(card)[:3] for place in lib.there(law.hash).find(tie.label)[:4] for piece in place.pieces]
    return {"piece": tie.piece, "kind": tie.label.kind, "number": tie.label.number, "action": tie.action, "said": tie.said, "to": to}


def links_of(paper: str, lib: Library) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """All pointers of a paper, and for a changing paper what it alters."""
    points, ties = [], []
    pieces = lib.pieces[paper]
    changing: dict[Card, list[Piece]] = defaultdict(list)
    for piece in pieces:
        card = lib.card_at(paper, piece.page)
        if card and card.role == "change":
            changing[card].append(piece)
        if piece.kind != "page":
            found = pointers(piece, own_act=bool(card and ACT.search(card.family)), change=bool(card and card.role == "change"))
            points += [row for one in found if (row := _pointer(piece, one, paper, card, lib))]
    for card, some in changing.items():
        ties += [_tie(tie, card, lib) for tie in ties_of(some, own_act=bool(ACT.search(card.family)))]
    return points, ties


def read_library(con: psycopg.Connection) -> Library:
    pages = dict(con.execute("SELECT piece_id, min(page) FROM piece_place GROUP BY 1").fetchall())
    titles = dict(con.execute("SELECT piece_id, title FROM grid WHERE title IS NOT NULL AND piece_id IS NOT NULL").fetchall())
    pieces: dict[str, list[Piece]] = defaultdict(list)
    for paper, i, seq, kind, key, heading, body in con.execute(
            "SELECT r.hash, p.id, p.seq, p.kind, p.clause_key, COALESCE(p.heading, ''), p.body FROM reading r JOIN piece p ON p.reading_id = r.id WHERE r.live ORDER BY p.reading_id, p.seq"):
        pieces[paper].append(Piece(i, seq, kind, key, heading, body, pages.get(i, 0), titles.get(i, "")))
    cards: dict[str, list[Card]] = defaultdict(list)
    for row in con.execute(
            "SELECT p.hash, p.page_from, p.page_to, COALESCE(p.family, ''), p.place_id, p.role, COALESCE(p.text_date, p.dated, p.starts), s.code = 'latest', "
            "(SELECT min(v.item_id) FROM item_version v WHERE v.hash = p.hash) FROM paper_part p CROSS JOIN LATERAL part_standing(p.id) s WHERE p.newer IS NULL"):
        cards[row[0]].append(Card(*row))
    return Library(cards, pieces, {}, {})


def _families(con: psycopg.Connection, lib: Library) -> dict[str, str]:
    said = sorted({one.law for some in lib.pieces.values() for piece in some if piece.kind != "page" for one in pointers(piece) if one.law and one.law not in UNNAMED})
    return {law: family for law, family in con.execute("SELECT n, tidy_family(n) FROM unnest(%s::text[]) n", (said,)) if family}


def write(settings: Settings, database: str, only: Iterable[str] = ()) -> Counter[str]:
    count: Counter[str] = Counter()
    with login(settings, database, "worker", autocommit=True) as con:
        lib = read_library(con)
        lib.families = _families(con, lib)
        start = tuple(only)
        for paper in sorted(p for p in lib.pieces if not start or p.startswith(start)):
            points, ties = links_of(paper, lib)
            con.execute("SELECT save_links(%s, %s, %s)", (paper, Jsonb(points), Jsonb(ties)))
            count["papers"] += 1
            for row in points:
                count[f"{row['label'].split()[0]} pointers"] += 1
                count[f"{row['label'].split()[0]} joined"] += bool(row["to"])
            real = [t for t in ties if t["action"] != "new_text"]
            count["instructions"] += len(real)
            count["instructions tied"] += sum(bool(t["to"]) for t in real)
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--only", nargs="*", default=(), help="beginnings of fingerprints; empty means all papers")
    args = parser.parse_args()
    count = write(Settings.from_env(), args.database, args.only)
    print(f"LINKS: {count.pop('papers', 0)} papers; " + "; ".join(f"{name} {n}" for name, n in sorted(count.items())), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
