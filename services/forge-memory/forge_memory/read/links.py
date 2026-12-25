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
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .anchors import Anchors, Piece, Place, anchors_of
from .labels import Label
from .refers import Pointer, pointers, targets
from .ties import Tie, ties_of

ACT = re.compile(r"\b(?:act|ordinance|adhiniyam|sanhita|bill)\b")
UNNAMED = {"the Act", "another law", "a national standard"}  # nothing says which paper is meant
NAMED_LAW = re.compile(r"(?:\b(?:of|to|in) (?:the |‘the )?|\|\s*(?:The\s+)?)([A-Z][A-Za-z.]*(?:[\s,&()-]+(?:[A-Z][A-Za-z.]*|and|of|for|the|in|as)){1,14}?[\s-]+(?:Act|Code|Rules|Regulations?|Bye-?\s?[Ll]aws|Ordinance))\b")
EMPTY = {"the", "and", "for", "said", "principal", "amendment", "act", "rules", "regulations", "regulation", "code", "ordinance", "section"}
MOST_OF_CHANGE = 12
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
    final: bool = True
    item: int | None = None


@dataclass
class Library:
    cards: Mapping[str, Sequence[Card]]
    pieces: Mapping[str, Sequence[Piece]]
    anchors: dict[str, Anchors]
    families: Mapping[str, str]  # a law as a paper names it -> its short name here
    altered: dict[Card, list[Tie]] = field(default_factory=dict)

    def ties(self, card: Card) -> list[Tie]:
        """What a changing paper alters, worked out once."""
        if card not in self.altered:
            some = [p for p in self.pieces.get(card.hash, ()) if self.card_at(card.hash, p.page) is card]
            self.altered[card] = [tie for tie in ties_of(some, own_act=bool(ACT.search(card.family))) if not _names_another_law(tie, card.family)]
        return self.altered[card]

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

    def earlier(self, card: Card) -> list[Card]:
        """Changes of the same rule before this one, newest first."""
        same = [c for some in self.cards.values() for c in some if c.role == "change" and c.family == card.family and c.place == card.place and c.hash != card.hash]
        return sorted((c for c in same if c.final and c.day and card.day and c.day <= card.day), key=lambda c: -c.day.toordinal())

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
        if lib.there(paper).only_itself(one.label, piece.id):
            return None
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


def _of_main(tie: Tie, there: Anchors) -> list[Place]:
    """Clause 2.15 that the main rule does not hold is not chapter 2; rule 2(15) is in rule 2."""
    label = tie.label
    if label.kind == "clause" and (point := re.search(r"(?<![\d.])(\d{1,3}(?:\s?\.\s?\d{1,3})+)", tie.said)) and label not in there.at:
        whole = Label("clause", re.sub(r"\s", "", point[1]))
        if label.number.startswith(whole.number) and not any(Label("clause", whole.number.rsplit(".", n)[0]) in there.at for n in range(whole.number.count("."))):
            return []
    places = [place for place in there.find(label) if not place.inside][:4]
    if not places and tie.action == "insert":  # "insertion of new rule 112", "section 18-C": it goes behind the one before
        places = next((found for one in _before(label) if (found := [p for p in there.at.get(one, ()) if not p.inside][:2])), [])
    return places


def _before(label: Label) -> list[Label]:
    if label.kind != "clause" or not (hit := re.match(r"^(\d+)([a-z]?)$", label.number)):
        return []
    number, letter = int(hit[1]), hit[2]
    return [Label("clause", f"{number}{chr(c)}") for c in range(ord(letter) - 1, 96, -1)] + [Label("clause", str(number))] if letter else [Label("clause", str(number - 1))]


def _names_another_law(tie: Tie, family: str) -> bool:
    """A paper that changes several laws at once: "section 3A of the Indian Stamp Act" is not section 3A of this one."""
    named = NAMED_LAW.search(tie.said)
    words = {w for w in re.findall(r"[a-z]{3,}", named[1].lower().replace("bye-laws", "byelaws").replace("bye laws", "byelaws"))} - EMPTY if named else set()
    return len(words) > 1 and len(words & set(family.split())) < 0.6 * len(words)


def _of_earlier_change(tie: Tie, card: Card, lib: Library) -> list[int]:
    """A rule 19-A that an earlier change put in, or a rule it wrote anew, is not in the main text. A bare "3." there is only the third point of that change."""
    top = tie.label.number.split(".")[0] if tie.label.kind == "clause" and not re.search(r"\d\.\d", tie.said) else tie.label.number
    for law in lib.earlier(card):
        own = tie.label.kind != "clause" or top[-1:].isalpha()
        if own and (places := lib.there(law.hash).at.get(Label(tie.label.kind, top), ())):
            return [piece for place in places[:2] for piece in place.pieces]
        if same := [one.piece for one in lib.ties(law) if one.label.kind == tie.label.kind and one.label.number.split(".")[0] == top and one.action in ("replace", "insert", "new_text")]:
            return same[:MOST_OF_CHANGE]
    return []


def _tie(tie: Tie, card: Card, lib: Library) -> dict[str, Any]:
    to = [piece for law in lib.mains(card)[:3] for place in _of_main(tie, lib.there(law.hash)) for piece in place.pieces] or _of_earlier_change(tie, card, lib)
    return {"piece": tie.piece, "kind": tie.label.kind, "number": tie.label.number, "action": tie.action, "said": tie.said, "to": to}


def links_of(paper: str, lib: Library) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """All pointers of a paper, and for a changing paper what it alters."""
    points, ties = [], []
    pieces = lib.pieces[paper]
    for piece in pieces:
        card = lib.card_at(paper, piece.page)
        if piece.kind != "page":
            found = pointers(piece, own_act=bool(card and ACT.search(card.family)), change=bool(card and card.role == "change"))
            points += [row for one in found if (row := _pointer(piece, one, paper, card, lib))]
    for card in lib.cards.get(paper, ()):
        ties += [_tie(tie, card, lib) for tie in lib.ties(card)] if card.role == "change" else []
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
            "SELECT p.hash, p.page_from, p.page_to, COALESCE(p.family, ''), p.place_id, p.role, COALESCE(p.text_date, p.dated, p.starts), s.code = 'latest', p.stage = 'final', "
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
