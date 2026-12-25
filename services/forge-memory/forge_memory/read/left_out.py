"""Where does a rulebook itself say it does NOT count? "They apply to the whole State excluding the Sampleton Municipal Area": Sampleton then gets no answer from it.
Only places the library knows are kept, and only when the sentence speaks of the whole paper. "This table does not apply in Sampleton" is no such sentence.

    python -m forge_memory.read.left_out forge_law"""

from __future__ import annotations

import argparse
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from psycopg.types.json import Jsonb

from ..config import Settings
from ..db import login
from .where import AUTHORITIES

OPENING = 60  # pieces from the start in which a paper says where it counts
WHOLE = re.compile(
    r"\b(?:it|they|(?:these|the|this|said)\s+(?:\w+\s+){0,3}?(?:rules|regulations|bye-?\s?laws|act|ordinance|code|order|policy|notification|provisions))\s+(?:shall|will|may|is|are|also)?\s*(?:be\s+)?"
    r"(?:extends?|appl(?:y|ies|icable)|(?:come\s+)?in(?:to)?\s+force)\b(?P<where>[^;.\n]{0,260}?)\b(?:except(?:ing)?|excluding|other than|save|but not)\b(?P<out>[^;.\n]{3,400})|"
    r"^\W*applicable\s+to\s+all\b(?P<where2>[^;.\n]{0,160}?)\b(?:except|excluding|other than)\b(?P<out2>[^;.\n]{3,400})", re.I | re.M)
UNLESS = re.compile(r"\b(?:provided that|as (?:otherwise )?(?:provided|prescribed|specified|mentioned)|in (?:accordance|respect of)|with the (?:previous|prior)|unless|to the extent|activities|section|rule|clause)\b", re.I)


@dataclass(frozen=True)
class LeftOut:
    place: int
    page: int
    words: str


def _names(known: Mapping[str, int]) -> list[tuple[re.Pattern[str], int]]:
    """Towns by their name, and by the short name of the authority that bears the town's name: "except GHMC area" leaves Hyderabad out."""
    low = {name.lower(): number for name, number in known.items()}
    out = [(re.compile(rf"(?<!\w){re.escape(name)}(?!\w)", re.I), number) for name, number in sorted(known.items(), key=lambda pair: -len(pair[0])) if len(name) > 3]
    for short, (full, _) in AUTHORITIES.items():
        if "|" not in full and "Corporation" in full and (town := next((name for name in low if len(name) > 3 and re.search(rf"\b{re.escape(name)}\b", full.lower())), None)):
            out.append((re.compile(rf"\b{short.upper()}\b"), low[town]))
    return out


def left_out(pieces: Iterable[tuple[int, str]], known: Mapping[str, int]) -> list[LeftOut]:
    """pieces: page and text of the opening. known: the places inside the place of the paper, by name."""
    names, found = _names(known), {}
    for page, body in pieces:
        for hit in WHOLE.finditer(body):
            said = hit["out"] or hit["out2"]
            cut = UNLESS.search(said)
            rest = said[:cut.start()] if cut else said
            for pattern, number in names:
                if pattern.search(rest):
                    rest = pattern.sub(" ", rest)
                    found.setdefault(number, LeftOut(number, page, re.sub(r"\s+", " ", hit[0]).strip()[:400]))
    return list(found.values())


def write(settings: Settings, database: str) -> int:
    kept = 0
    with login(settings, database, "worker", autocommit=True) as con:
        inside: dict[int, dict[str, int]] = defaultdict(dict)
        for up, name, number in con.execute("SELECT u.up, t.name, t.id FROM thing t CROSS JOIN LATERAL unnest(place_up(t.id)) AS u(up) WHERE t.kind = 'place' AND u.up <> t.id"):
            inside[up][name] = number
        parts = con.execute("SELECT id, hash, page_from, page_to, place_id FROM paper_part WHERE newer IS NULL AND stage = 'final' AND role IN ('main', 'consolidated')").fetchall()
        for part, paper, first, last, place in parts:
            if place not in inside:
                continue
            pieces = con.execute(
                "SELECT l.page, p.body FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live AND r.hash = %s JOIN LATERAL (SELECT min(page) AS page FROM piece_place WHERE piece_id = p.id) l ON TRUE "
                "WHERE p.kind = 'clause' AND l.page BETWEEN %s AND %s ORDER BY p.seq LIMIT %s", (paper, first, last, OPENING)).fetchall()
            rows = left_out(pieces, inside[place])
            if rows:
                kept += con.execute("SELECT save_not_in(%s, %s)", (part, Jsonb([vars(row) for row in rows]))).fetchone()[0]
    return kept


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    args = parser.parse_args()
    print(f"LEFT OUT: {write(Settings.from_env(), args.database)} new places in which a rulebook says it does not count")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
