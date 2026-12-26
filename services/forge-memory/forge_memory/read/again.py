"""Which later papers print a sentence of a rule again? A change often names no clause in a way a program understands: it prints the clause anew, with another figure.

    python -m forge_memory.read.again forge_law            all changing papers
    python -m forge_memory.read.again forge_law --only ab12cd34ef ...

Runs after read.links, on the live readings. Safe to run again: the new pairs of a paper replace its old ones at once."""

from __future__ import annotations

import argparse
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from typing import Any

from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from ..phrases import SAME_PHRASES, phrases
from .anchors import Piece
from .labels import tidy
from .links import Card, Library, read_library

IN_A_RULE = 3  # a sentence that stands in more passages of the rule than this points at none of them
IN_FAMILIES = 4  # and one that stands without a clause number in more laws than this is a letterhead, a signature or a phrase of office
HALF = 0.5  # when another passage of the rule has more than this of the same words, nobody can say which one is meant
PLACES = 6  # one passage of a change may print several clauses again
SURE_ROWS = 5
MAINS = 2
SAME_TEXT = 0.85  # so much of both passages in common and no other figure: the later paper changes nothing here


def _head_of_paper(piece: Piece, card: Card) -> bool:
    """The gazette lines, the number and the subject on the first page: every paper of an office has the same ones."""
    return not piece.key and piece.page <= card.first


def _same_text(rule: Piece, change: Piece) -> bool:
    ours, theirs = phrases(rule.body), phrases(change.body)
    return len(ours & theirs) >= SAME_TEXT * max(len(ours), len(theirs)) and Counter(re.findall(r"\d+", rule.body)) == Counter(re.findall(r"\d+", change.body))


def _places(held: Mapping[tuple[str, ...], set[int]]) -> list[tuple[int, int]]:
    """The passages of the rule that these rows of words come from, the clearest first, each with its count. A row speaks for one passage only."""
    out: list[tuple[int, int]] = []
    left = dict(held)
    while len(out) < PLACES:
        count = Counter(one for some in left.values() for one in some)
        if not count or (best := max(count.items(), key=lambda pair: (pair[1], -pair[0])))[1] < SAME_PHRASES:
            break
        own = [row for row, some in left.items() if best[0] in some]
        also = Counter(one for row in own for one in left[row] if one != best[0])
        if not also or max(also.values()) <= HALF * len(own):
            out.append(best)
        left = {row: some for row, some in left.items() if best[0] not in some}
    return out


class Again:
    def __init__(self, lib: Library) -> None:
        self.lib = lib
        self._of_rule: dict[Card, dict[tuple[str, ...], set[int]]] = {}
        self._common = self._in_many_laws()
        self._piece = {piece.id: piece for pieces in lib.pieces.values() for piece in pieces}
        self._key = {piece.id: tidy("clause", piece.key) if piece.key else "" for pieces in lib.pieces.values() for piece in pieces}

    def _in_many_laws(self) -> set[int]:
        """The rows of words that stand in many different laws, outside their numbered clauses. The clauses themselves may be copies: many towns take over one model rule."""
        laws: dict[int, set[str]] = defaultdict(set)
        for cards in self.lib.cards.values():
            for card in cards:
                if card.role in ("main", "consolidated"):
                    for row in {row for piece in self.lib.of(card.hash, card)[1] if piece.kind != "page" and not piece.key for row in phrases(piece.body)}:
                        if len(laws[hash(row)]) <= IN_FAMILIES:
                            laws[hash(row)].add(f"{card.family}|{card.place}")
        return {key for key, some in laws.items() if len(some) > IN_FAMILIES}

    def _rule(self, law: Card) -> dict[tuple[str, ...], set[int]]:
        if law not in self._of_rule:
            found: dict[tuple[str, ...], set[int]] = defaultdict(set)
            for piece in self.lib.of(law.hash, law)[1]:
                if piece.kind != "page" and not _head_of_paper(piece, law):
                    for row in phrases(piece.body):
                        found[row].add(piece.id)
            self._of_rule[law] = {row: some for row, some in found.items() if len(some) <= IN_A_RULE and hash(row) not in self._common}
        return self._of_rule[law]

    def pairs(self, card: Card) -> list[dict[str, Any]]:
        out = []
        laws = self.lib.mains(card)[:MAINS]
        for piece in self.lib.of(card.hash, card)[1] if laws else ():
            if piece.kind == "page" or _head_of_paper(piece, card):
                continue
            rows = phrases(piece.body)
            for law in laws:
                rule = self._rule(law)
                for to, count in _places({row: rule[row] for row in rows if row in rule}):
                    if not _same_text(self._piece[to], piece):
                        same_number = bool(self._key[piece.id]) and self._key[piece.id] == self._key[to]
                        out.append({"piece": piece.id, "to": to, "shared": count, "sure": same_number and count >= SURE_ROWS and bool(self.lib.cites(card, law))})
        return out


def write(settings: Settings, database: str, only: Iterable[str] = ()) -> Counter[str]:
    count: Counter[str] = Counter()
    start = tuple(only)
    with login(settings, database, "worker", autocommit=True) as con:
        lib = read_library(con)
        again = Again(lib)
        for paper in sorted(p for p, cards in lib.cards.items() if p in lib.pieces and any(c.role == "change" for c in cards) and (not start or p.startswith(start))):
            pairs = [pair for card in lib.cards[paper] if card.role == "change" for pair in again.pairs(card)]
            con.execute("SELECT save_printed_again(%s, %s)", (paper, Jsonb(pairs)))
            count["changing papers"] += 1
            count["papers with a pair"] += bool(pairs)
            count["pairs"] += len(pairs)
            count["sure pairs"] += sum(pair["sure"] for pair in pairs)
    return count


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--only", nargs="*", default=(), help="beginnings of fingerprints; empty means all papers")
    args = parser.parse_args()
    print("AGAIN: " + "; ".join(f"{name} {n}" for name, n in write(Settings.from_env(), args.database, args.only).items()), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
