"""A table that runs over a page turn is stored in several pieces, and only the first has its title and headings (law/0037).

A later piece gets the title and the headings of the first one here, so that everybody who reads it knows what its columns mean.
Two tables that only stand one below the other are never joined: in doubt they stay as they are."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

import psycopg

_RULER = re.compile(r"[|\s:-]*-[|\s:-]*")
_AGAIN = re.compile(r"\bcont(?:d|inued|inuation)?\b", re.I)
_SERIAL = re.compile(r"\(?(\d{1,3})\s*[.)]?")
_FIGURE = re.compile(r"[\d०-९]")
AT_ONCE = 400  # as many as the database lets through


@dataclass(frozen=True)
class Piece:
    id: int
    step: int  # how far it stands from the piece that was asked about
    first_page: int
    last_page: int
    body: str


@dataclass(frozen=True)
class _Parts:
    above: str
    heads: tuple[str, ...]
    rows: tuple[str, ...]
    below: str

    @property
    def width(self) -> int:
        return len(_cells(self.heads[0])) if self.heads else 0


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().removeprefix("|").removesuffix("|").split("|")]


def _parts(body: str) -> _Parts | None:
    lines = body.strip("\n").split("\n")
    start = next((n for n, line in enumerate(lines) if line.startswith("|")), None)
    if start is None:
        return None
    end = next((n for n in range(start, len(lines)) if not lines[n].startswith("|")), len(lines))
    table = lines[start:end]
    ruler = next((n for n, line in enumerate(table) if _RULER.fullmatch(line)), None)
    if not ruler:
        return None
    return _Parts("\n".join(lines[:start]).strip(), tuple(table[:ruler]), tuple(table[ruler + 1:]), "\n".join(lines[end:]).strip())


def _plain(text: str) -> str:
    return re.sub(r"\W+", "", text).casefold()


def _firsts(rows: Sequence[str]) -> list[int]:
    return [int(m[1]) for row in rows if (m := _SERIAL.fullmatch(_cells(row)[0]))]


def _goes_on(first: _Parts, later: _Parts) -> bool:
    """The later piece is the rest of the first one. Its own first row stands where the headings should be."""
    if first.width != later.width or first.width < 2 or first.below:
        return False
    if later.above and _plain(later.above) != _plain(first.above) and not (_AGAIN.search(later.above) and _plain(_AGAIN.sub("", later.above)) in _plain(first.above)):
        return False
    if [_plain(line) for line in later.heads] == [_plain(line) for line in first.heads]:
        return True
    top = _cells(later.heads[0])
    serial, firsts = _SERIAL.fullmatch(top[0]), _firsts(first.rows)
    if serial and firsts:
        if len(firsts) > 1 and firsts[-1] - firsts[-2] > 1:  # no numbers of rows but values: heights of 24, 36 and then 48
            return int(serial[1]) > firsts[-1] and _alike(first, top)
        return int(serial[1]) in (firsts[-1], firsts[-1] + 1)
    if not any(_FIGURE.search(cell) for cell in top):  # words alone may be the headings of another table
        return not top[0] and any(top) and len(later.heads) == 1 and bool(firsts)
    return not serial and (not top[0] or not firsts and bool(_FIGURE.search(" ".join(top[1:]))) and _alike(first, top))


def _alike(first: _Parts, top: Sequence[str]) -> bool:
    """Where the first piece has figures in a column, the row has one there too, and the other way round, but for one column."""
    if not first.rows:
        return False
    before = _cells(first.rows[-1])
    return len(before) == len(top) and sum(bool(_FIGURE.search(one)) != bool(_FIGURE.search(two)) for one, two in zip(before, top)) <= 1


def _carried(row: str, before: Sequence[str]) -> str:
    """Empty cells at the start of the first row belong to a cell that began on the page before."""
    cells = _cells(row)
    empty = next((n for n, cell in enumerate(cells) if cell), 0)
    last = next((_cells(line) for line in reversed(before) if _cells(line)[0]), None)
    if not empty or last is None or len(last) != len(cells):
        return row
    return "| " + " | ".join([*last[:empty], *cells[empty:]]) + " |"


def joined(first: str, later: str) -> str | None:
    """The later piece under the title and the headings of the first one, or None when it is another table."""
    one, two = _parts(first), _parts(later)
    if one is None or two is None or not _goes_on(one, two):
        return None
    again = [_plain(line) for line in two.heads] == [_plain(line) for line in one.heads]
    rows = [*(() if again else two.heads), *two.rows]
    if rows:
        rows[0] = _carried(rows[0], one.rows)
    ruler = "|" + "---|" * one.width
    return "\n".join(part for part in (one.above, *one.heads, ruler, *rows, two.below) if part)


def whole(run: Sequence[Piece], asked: int) -> tuple[str | None, int, list[int]]:
    """Of the tables around one piece: its words with the headings put back (None: it has its own), the page where the table begins, and the other pieces of the same table in their order."""
    pieces = sorted(run, key=lambda one: one.step)
    at = next((n for n, one in enumerate(pieces) if one.id == asked), None)
    if at is None:
        return None, 0, []
    bodies: dict[int, str] = {}  # by its place in the run: the words with the headings put back
    chain = [0]  # where the table of each piece begins
    for n in range(1, len(pieces)):
        near = pieces[n].first_page - pieces[n - 1].last_page in (0, 1)
        body = joined(bodies.get(n - 1, pieces[n - 1].body), pieces[n].body) if near else None
        if body is not None:
            bodies[n] = body
        chain.append(chain[-1] if body is not None else n)
    same = [one.id for n, one in enumerate(pieces) if chain[n] == chain[at] and n != at]
    return bodies.get(at), pieces[chain[at]].first_page, same


def runs(con: psycopg.Connection, seal: str, tables: Sequence[int]) -> dict[int, list[Piece]]:
    """The tables around each of these. A library from before 0037 gives nothing."""
    out: dict[int, list[Piece]] = {}
    ids = list(dict.fromkeys(tables))
    try:
        for start in range(0, len(ids), AT_ONCE):
            for piece, *other in con.execute("SELECT for_piece, piece_id, step, page_from, page_to, body FROM table_run(%s, %s)", (seal, ids[start:start + AT_ONCE])):
                out.setdefault(piece, []).append(Piece(*other))
    except psycopg.errors.UndefinedFunction:
        return {}
    return out


__all__ = ["Piece", "joined", "runs", "whole"]
