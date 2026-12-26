"""What is read for the ready figures: the papers that count today, and in them only settled tables and plain clauses. A doubtful table or a page with broken letters is told, never read."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from ..read.leads import OPENS
from ..read.look.decide import GOOD, NO_TABLE
from ..read.numbers import UNCLEAR
from .cells import Gap, Table
from .doubt import subjects_in
from .sentence import Passage, never_read, worth_asking
from .subjects import ANY

COUNTS = ("latest", "change")
NOT_SETTLED, BROKEN, NOT_CLEAR = "the reading of this table is not certain", "the letters of this page are broken", "a figure of this table is not clear on the page"
WAITS, TOO_MUCH = "this table waits for its second look", "this passage is too long or not clear enough to be read"
WHOLE = (NOT_SETTLED, BROKEN, NOT_CLEAR, WAITS, TOO_MUCH)  # reasons for a whole table or passage


@dataclass(frozen=True)
class Paper:
    hash: str
    place: str
    state: str
    title: str


@dataclass(frozen=True)
class Ground:
    """On what an entry of this piece stands (figure_grounds in law/0033)."""

    piece: int
    code: str
    place: int | None
    from_day: date | None
    to_day: date | None
    own_tie: str
    changes: Sequence[Mapping[str, Any]]
    mark: str


@dataclass(frozen=True)
class Shelf:
    """Everything of one paper that is worth reading."""

    tables: Sequence[Table] = ()
    passages: Sequence[Passage] = ()
    gaps: Sequence[Gap] = ()
    grounds: Mapping[int, Ground] = field(default_factory=dict)
    bodies: Mapping[int, str] = field(default_factory=dict)  # the first reading of the page, and the words of the changing passages
    proofs: Mapping[int, tuple[str, int]] = field(default_factory=dict)  # piece -> file and page
    clauses: Mapping[int, str | None] = field(default_factory=dict)
    waiting: int = 0  # tables that have not been looked at a second time yet
    mark: str = ""  # figure_paper_mark before the first piece was read

    @property
    def pieces(self) -> list[int]:
        return sorted([*(one.piece for one in self.tables), *(one.piece for one in self.passages)])


def papers(con: Any, place: str = "") -> list[Paper]:
    """place: the name of a town or a state, or its number."""
    rows = con.execute("SELECT hash, place, state, title FROM figure_papers(%s)", (int(place) if place.isdigit() else None,)).fetchall()
    wanted = "" if place.isdigit() else place.casefold().strip()
    found: dict[str, Paper] = {}
    for one in rows:
        if not wanted or wanted in (one[1].casefold(), one[2].casefold()):
            found.setdefault(one[0], Paper(*one))
    return list(found.values())


PIECES = """
SELECT p.id, p.seq, p.kind, p.clause_key, COALESCE(p.heading, ''), p.body, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id),
  k.state, k.title, k.only_for, k.unit, k.intro, k.notes, k.part_of, k.cells, k.why, COALESCE(b.kind, 'none')
FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live
  LEFT JOIN table_look k ON k.piece_id = p.id LEFT JOIN broken_text b ON b.piece_id = p.id
WHERE r.hash = %s AND p.kind <> 'page' ORDER BY p.seq"""


def grounds_of(con: Any, pieces: Sequence[int]) -> dict[int, Ground]:
    if not pieces:
        return {}
    return {row[0]: Ground(*row) for row in con.execute("SELECT piece_id, code, place_id, from_day, to_day, own_tie, changes, ground FROM figure_grounds(%s)", (list(pieces),)).fetchall()}


def shelf(con: Any, paper: Paper) -> Shelf:
    mark = con.execute("SELECT figure_paper_mark(%s)", (paper.hash,)).fetchone()[0]
    rows = [row for row in con.execute(PIECES, (paper.hash,)).fetchall() if row[6] is not None]
    tables, passages, gaps, waiting = [], [], [], 0
    lead = (0, "")  # where the last words before a table stand, and what they say
    for piece, seq, kind, _, heading, body, _, state, title, only_for, unit, intro, notes, part_of, cells, why, broken in rows:
        if kind != "table":
            lead = (seq, body[-600:] if OPENS.search(body.strip()[-200:]) else "")
            unread = never_read(Passage(piece, body, heading))
            gaps += [Gap(piece, BROKEN if broken != "none" else TOO_MUCH, about=subjects_in(unread))] if unread else []
            if worth_asking(Passage(piece, body, heading)):
                gaps += [Gap(piece, BROKEN, about=subjects_in(body))] if broken != "none" else []
                passages += [Passage(piece, body, heading, paper.title)] if broken == "none" else []
            continue
        look = {"title": title, "only_for": only_for, "unit": unit, "intro": intro, "notes": notes, "part_of": part_of, "cells": cells}
        if state == NO_TABLE or not ANY.search("\n".join([body, title or "", heading, str((cells or {}).get("rows", ""))])):
            continue
        about = subjects_in("\n".join([body, title or "", heading, str((cells or {}).get("rows", ""))]))
        if state is None:
            waiting += 1
            gaps.append(Gap(piece, WAITS, about=about))
            continue
        clear = UNCLEAR.strip() not in str((cells or {}).get("rows", ""))
        if state == GOOD and broken == "none" and clear:
            tables.append(Table.from_look(piece, look, heading=heading, lead=lead[1] if seq - lead[0] <= 6 else "", paper=paper.title))
        else:
            gaps.append(Gap(piece, NOT_CLEAR if state == GOOD and broken == "none" else BROKEN if state == GOOD else f"{NOT_SETTLED}: {why}"[:300], about=about))
    grounds = grounds_of(con, [one.piece for one in (*tables, *passages, *gaps)])
    counts = {piece for piece, one in grounds.items() if one.code in COUNTS and one.place is not None}
    tables, passages, gaps = ([one for one in kind if one.piece in counts] for kind in (tables, passages, gaps))
    known = {row[0]: row for row in rows}
    chosen = [one.piece for one in (*tables, *passages)]
    later = {change["piece"] for piece in chosen for change in grounds[piece].changes}
    words = con.execute("SELECT p.id, COALESCE(NULLIF(k.body, ''), p.body), r.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id) FROM piece p JOIN reading r ON r.id = p.reading_id "
                        "LEFT JOIN table_look k ON k.piece_id = p.id AND k.state = 'good' WHERE p.id = ANY(%s)", (sorted(later),)).fetchall() if later else []
    return Shelf(tables, passages, gaps, {piece: grounds[piece] for piece in chosen}, {**{piece: body for piece, body, *_ in words}, **{piece: known[piece][5] for piece in chosen}},
                 {**{piece: (file, page or 1) for piece, _, file, page in words}, **{piece: (paper.hash, known[piece][6]) for piece in chosen}}, {piece: known[piece][3] for piece in chosen}, waiting, mark)
