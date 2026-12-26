"""How sure a table is (law 0024): it was read a second time from the picture of its page. A table that could not be read for certain is still found and shown,
but its values are taken out here, before anybody reads it: so no answer, no sum and no line beside a rule can hold a figure from it."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import replace
from typing import TYPE_CHECKING, Any

import psycopg

from ..read.numbers import UNCLEAR

if TYPE_CHECKING:
    from .found import Hit

BROKEN = "broken"  # law 0032: typed text of a broken font, of any kind of passage
GOOD, DIFFERS, DOUBTFUL, NO_TABLE = "good", "differs", ("differs", "picture only", BROKEN), "no table"
PARTLY = "partly"  # two readers agree on the table and on its headings, only named cells are open: those stand as "(unclear)", the others count
_ONLY_CELLS = re.compile(r"(?:\d+ cells (?:differ or are not proved|have a word that the readers spell differently)|some cells are open|cells at the page turn are open|the readers differ in some cells)")
HIDDEN = "(only on the page)"
_FIGURE = re.compile(r"[\d०-९][\d०-९.,/]*(?: or [^|\n]{1,40}?(?=" + re.escape(UNCLEAR) + r"))?(?:" + re.escape(UNCLEAR) + ")?")
_NUMBER = re.compile(r"\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakhs?|crores?|half|one-third)\b"
                     r"|(?<![\u0900-\u097f])(?:एक|दो|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ|दस|आधा|सौ|हजार|हज़ार|लाख|करोड़)(?![\u0900-\u097f])", re.I)
_VALUE = re.compile(r"^\W*(?:nil|no|not|none|yes|na|n\.a\.?|allowed|permitted|permissible|prohibited|required|exempt\w*|free|नहीं|शून्य|हाँ|अनुमत\w*)\b", re.I)
_RULER = re.compile(r"^\s*\|(?:\s*:?-+:?\s*\|)+\s*$")
_LABEL = re.compile(r"[^\W\d_]{2,}\W+(?:.*\W)?[^\W\d_]{2,}|[^\W\d_]{5,}")


def states(con: psycopg.Connection, seal: str, tables: Sequence[int]) -> dict[int, str]:
    """The state of every table that was looked at. A later part of a torn table has its titles from the first part: it is no surer than that one."""
    if not tables:
        return {}
    try:
        rows = _read(con, seal, tables)
        first = {part_of for _, part_of in rows.values() if part_of} - set(rows)
        rows |= _read(con, seal, sorted(first)) if first else {}
    except psycopg.errors.UndefinedFunction:  # a library from before the second look
        return {}
    return {piece: _surest(piece, rows) for piece in tables if piece in rows}


def _read(con: psycopg.Connection, seal: str, tables: Sequence[int]) -> dict[int, tuple[str, int | None]]:
    rows = con.execute("SELECT piece_id, state, part_of, why, cardinality(readers), cells FROM table_looks(%s, %s)", (seal, list(tables)))
    return {piece: (PARTLY if only_cells_open(state, why, readers, cells) else state, part_of) for piece, state, part_of, why, readers, cells in rows}


def only_cells_open(state: str, why: str, readers: int, cells: Mapping[str, Any]) -> bool:
    """A table of which single cells are open, and nothing else. A missing or doubtful heading makes every figure under it doubtful: such a table stays shut as a whole."""
    spots, heads = cells.get("open") or [], cells.get("heads") or 0
    return state == DIFFERS and readers >= 2 and bool(spots) and all(row >= heads for row, _ in spots) and all(_ONLY_CELLS.fullmatch(one.strip()) for one in why.split(";"))


def _surest(piece: int, rows: Mapping[int, tuple[str, int | None]]) -> str:
    state, first = rows[piece]
    if state not in (GOOD, PARTLY) or first is None:
        return state
    before = rows.get(first, ("", None))[0]
    return before if before in DOUBTFUL else state if before in (GOOD, PARTLY) else ""  # the first part was not looked at: not checked


def with_states(hits: Iterable[Hit], known: Mapping[int, str]) -> list[Hit]:
    return [replace(hit, look=known[hit.piece], body=without_values(hit.body) if known[hit.piece] in DOUBTFUL else hit.body) if hit.piece in known else hit for hit in hits]


def without_values(body: str) -> str:
    """The table with its titles and the names of its rows, but without one figure or value."""
    lines, under = [], False
    for line in body.split("\n"):
        if _RULER.match(line):
            under = True
            lines.append(line)
        elif line.lstrip().startswith("|"):
            lines.append("|" + "|".join(f" {_cell(cell.strip(), under)} " for cell in line.strip().strip("|").split("|")) + "|")
        else:
            lines.append(_plain(line))
    return "\n".join(lines)


def _plain(text: str) -> str:
    return _NUMBER.sub(HIDDEN, _FIGURE.sub(HIDDEN, text))


def _cell(cell: str, under_the_titles: bool) -> str:
    if not cell or not under_the_titles:
        return _plain(cell)
    return cell if _LABEL.search(cell) and not _VALUE.match(cell) and _plain(cell) == cell else HIDDEN


def broken(con: psycopg.Connection, seal: str, pieces: Sequence[int]) -> set[int]:
    """The passages whose stored words came out of a broken font."""
    if not pieces:
        return set()
    try:
        return {piece for piece, _ in con.execute("SELECT piece_id, kind FROM broken_texts(%s, %s)", (seal, list(pieces)))}
    except psycopg.errors.UndefinedFunction:  # a library from before these marks
        return set()


def without_broken(hits: Iterable[Hit], marked: set[int]) -> list[Hit]:
    """Such a passage does not count as typed text: no figure of it is shown to anybody, only where it stands."""
    return [replace(hit, look=BROKEN, how="scan_read", body=without_values(hit.body), heading=_plain(hit.heading), lead=_plain(hit.lead))
            if hit.piece in marked else hit for hit in hits]
