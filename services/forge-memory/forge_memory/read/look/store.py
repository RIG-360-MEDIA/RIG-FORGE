"""Writes the second look of every table beside its piece.

    python -m forge_memory.read.look.store <database> --answers answers.jsonl --words <folder> [--eyes eyes.jsonl]

answers: one line for each page that was asked, {"file", "page", "said"}. A table is written only when all of its pages have an answer.
eyes: what the reader of cut-out tables said (look/eyes.py); a table it has not seen is judged without it.
Nothing of a piece is changed, and a later run writes over what an earlier one said of the same piece."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import traceback
from collections import Counter
from collections.abc import Callable, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field, replace
from functools import partial
from itertools import groupby
from pathlib import Path
from typing import Any

from ..lines import cells_of, written
from ..numbers import UNCLEAR
from .ask import AGAIN
from .chain import Page, finished, smaller
from .damage import faults
from .decide import DIFFERS, GOOD, NO_TABLE, PICTURE_ONLY, Decision, places_of
from .eyes import kept, seen_in
from .join import together
from .names import with_group_names
from .seen import Seen
from .shape import CUT
from .sources import PageWords
from .written import tables_of

READER = "picture model"
FIRST = "first reader"
LONGEST = 60_000
GROUP = 8  # tables that one worker takes at a time
TURN = "cells at the page turn are open"
BROKE = "the program broke on this table"
NO_HEADS = "it goes on from another page, and the headings of that page were not found"


@dataclass(frozen=True)
class Look:
    piece: int
    decision: Decision
    part_of: int | None = None
    faults: Sequence[str] = field(default_factory=list)


def way() -> str:
    """The fingerprint of the rules, so that a look can be told from one of older rules."""
    folder = Path(__file__).parent
    code = b"".join(path.read_bytes().replace(b"\r\n", b"\n") for path in [*sorted(folder.glob("*.py")), folder.parent / "lines.py"])
    return "look-" + hashlib.sha256(code).hexdigest()[:12]


def _cell(text: str) -> str:
    return " ".join(text.split()).replace("|", "/")


def body_of(table: Seen, spots: Sequence[tuple[int, int]]) -> str:
    """The table in words. Title, case and unit in the first line, notes below them, then the rows. An open cell only says that it is not clear."""
    closed = {place for spot in spots for place in places_of(table, spot)}
    rows = [[UNCLEAR.strip() if (r, c) in closed else _cell(cell) for c, cell in enumerate(line)] for r, line in enumerate(table.rows)]
    title, case, unit = (_cell(text) for text in (table.title, table.only_for, table.unit))
    top = "; ".join(filter(None, (title, f"only for {case}" if case and case.lower() not in title.lower() else "", f"unit: {unit}" if unit and unit.lower() not in title.lower() else "")))
    return written("\n".join([top, *(_cell(note) for note in table.notes)]), rows[:table.heads], rows[table.heads:])


def _named(table: Seen) -> bool:
    return bool(table.heads) and any(cell.strip() for line in table.rows[:table.heads] for cell in line)


def _halves(first: Decision, later: Decision) -> tuple[Decision, Decision] | None:
    """Two parts of one table, stored apart: the later one with the headings of the first, and a row that the page end cut in two made whole in the first."""
    top = first.table
    fit = together([replace(top, unsure=()), later.table])
    if fit is None:
        return None
    whole, (_, where) = fit
    whole = with_group_names(whole)
    end, heads = len(top.rows), top.heads
    if len(whole.rows) == end:  # nothing of its own is left on the later page
        return None
    spots = {(where[r], c) for r, c in later.open if r in where} | set(whole.unsure)
    fresh = max(n for line in whole.groups for n in line) + 1
    group = whole.groups[:heads] + tuple(tuple(n + fresh for n in line) for line in whole.groups[end:])
    own = replace(later.table, rows=whole.rows[:heads] + whole.rows[end:], group=group, heads=heads, title=later.table.title or top.title, only_for=later.table.only_for or top.only_for,
                  unit=later.table.unit or top.unit, unsure=(), doubt="")
    return (_with(first, replace(top, rows=whole.rows[:end], group=whole.groups[:end]), {*first.open, *(spot for spot in spots if spot[0] < end)}),
            _with(later, own, {(r - end + heads, c) for r, c in spots if r >= end}))


def _with(decision: Decision, table: Seen, spots: set[tuple[int, int]]) -> Decision:
    if decision.state == DIFFERS and decision.why == CUT:  # the other half of the row is found
        decision = replace(decision, state=GOOD, why="")
    if decision.state == GOOD and spots:
        return replace(decision, state=DIFFERS, table=table, open=tuple(sorted(spots)), why=TURN)
    return replace(decision, table=table, open=tuple(sorted(spots)))


def chained(pieces: Sequence[tuple[int, int, int, Decision]]) -> list[Look]:
    """pieces: the tables of one paper in their order, each with its first and last page. A table over several pages is often stored in several pieces."""
    out: list[Look] = []
    end = None  # last page of the piece before
    for piece, start, last, decision in pieces:
        table, look = decision.table, Look(piece, decision)
        if table is not None and table.goes_on and decision.state not in (PICTURE_ONLY, NO_TABLE):
            before = out[-1] if out and end in (start - 1, start) else None
            first = before.decision.table if before and before.decision.state not in (PICTURE_ONLY, NO_TABLE) else None
            fits = first is not None and _named(first) and not first.doubt and first.width == table.width and not any(r < first.heads for r, _ in before.decision.open)
            halves = _halves(before.decision, decision) if fits else None
            if halves:
                out[-1] = replace(before, decision=halves[0])
                look = Look(piece, halves[1], before.part_of or before.piece)
            elif not _named(table):
                look = Look(piece, replace(decision, state=DIFFERS, why="; ".join(filter(None, (decision.why, NO_HEADS)))))
        out.append(look)
        end = last
    return out


def look_of(look: Look) -> dict[str, Any]:
    """One row for the database."""
    got, table = look.decision, look.decision.table
    out: dict[str, Any] = {"piece_id": look.piece, "state": got.state, "title": "", "only_for": "", "unit": "", "intro": "", "notes": [], "readers": list(got.readers),
                           "why": got.why, "faults": list(look.faults), "part_of": look.part_of, "body": "", "cells": {}}
    if table is None or got.state == NO_TABLE:
        return out
    body = "" if got.state == PICTURE_ONLY else body_of(table, got.open)
    if len(body) > LONGEST:
        return out | {"state": PICTURE_ONLY, "why": "the table is too long to be written down in one piece", "readers": []}
    return out | {"title": table.title, "only_for": table.only_for, "unit": table.unit, "intro": table.intro, "notes": list(table.notes), "body": body,
                  "cells": {"heads": table.heads, "rows": [list(line) for line in table.rows], "group": [list(line) for line in table.groups], "open": [list(spot) for spot in got.open]}}


def safely(work: Callable[[], Decision], piece: int) -> Decision:
    """One table on which the program breaks must not stop the reading of thousands: it is shown as a picture, and the error is told. A full disk or memory still stops the run."""
    try:
        return work()
    except (LookupError, ValueError, TypeError, ArithmeticError, AttributeError, AssertionError):
        print(f"BROKE on piece {piece}\n{traceback.format_exc()}", file=sys.stderr, flush=True)
        return Decision(PICTURE_ONLY, None, (), (), BROKE)


def row_of(look: Look) -> dict[str, Any]:
    out: dict[str, Any] = {}

    def write() -> Decision:
        out.update(look_of(look))
        return look.decision

    got = safely(write, look.piece)
    return out or look_of(replace(look, decision=got))


Spots = list[tuple[int, tuple[float, float, float, float]]]
_READER: Any = None


def tables_said(answer: str, page: int) -> list[Seen]:
    """An answer in a wrong shape is worth nothing: then the first reading stands alone, with its doubts."""
    try:
        return tables_of(answer, READER, page)
    except ValueError:
        return []


def in_groups(papers: Sequence[tuple[Any, ...]], size: int) -> list[tuple[Any, ...]]:
    """A long paper is shared out over the workers."""
    return [(file, pieces[n:n + size], *more) for file, pieces, *more in papers for n in range(0, len(pieces), size)]


def _seen_again(job: tuple[str, list[tuple[int, str, Spots]], dict[int, str], dict[int, str], set[int], dict[int, Any], str]) -> list[tuple[int, int, int, Decision, tuple[str, ...]]]:
    """Some tables of one paper, in their order: piece, first and last page, decision, faults of the first reading. how: page -> how its words were read; said: page -> answer of the picture reader; small: pages of which only a small picture was read; cut: page -> what was said of its cut-out tables."""
    import pypdfium2 as pdfium

    from ..numbers import PictureReader

    global _READER
    _READER = _READER or PictureReader()
    file, pieces, how, said, small, cut, keep = job
    doc = pdfium.PdfDocument(file)
    pages, got = {}, []

    def look(piece: int, body: str, spots: Spots, wrong: list[str]) -> Decision:
        above, heads, rows = cells_of(body)
        stored = Seen(FIRST, spots[0][0], tuple(map(tuple, rows)), heads, above) if rows and len({len(row) for row in rows}) == 1 else None
        decisions, verdict = [], None
        for page, box in spots:
            sheet = pages.setdefault(page, doc[page - 1])
            width, height = sheet.get_size()
            one = Page(PageWords(file, page, lambda sheet=sheet: sheet, Path(keep), _READER, typed=how.get(page) != "font_fixed", scanned=how.get(page) == "scan_read"), sheet,
                       (box[0] / width, 1 - box[3] / height, box[2] / width, 1 - box[1] / height), body)
            none = said[page].strip().upper().startswith("NO TABLE")
            decisions.append(one.decide(tables_said(said[page], page), stored if len(spots) == 1 or none else None, none=none, eyes=seen_in(cut.get(page, ()), box, page)))
            verdict = one.judge(stored) if stored and len(spots) == 1 and decisions[-1].state == PICTURE_ONLY else None
        whole = finished(decisions)
        wrong.extend(faults([stored] if stored else [], whole, verdict))
        whole = replace(whole, table=with_group_names(whole.table)) if whole.table else whole
        return smaller(whole) if small & {page for page, _ in spots} else whole

    try:
        for piece, body, spots in pieces:
            wrong: list[str] = []
            decision = safely(partial(look, piece, body, spots, wrong), piece)
            got.append((piece, spots[0][0], spots[-1][0], decision, tuple(wrong)))
    finally:
        doc.close()
    return got


def answers(path: Path) -> tuple[dict[str, dict[int, str]], dict[str, set[int]]]:
    """What was said of each page, and the pages of which only a small picture could be read."""
    out: dict[str, dict[int, str]] = {}
    small: dict[str, set[int]] = {}
    with path.open(encoding="utf-8") as lines:
        for line in lines:
            one = json.loads(line)
            if one.get("said"):
                tiny, before = one.get("dpi", AGAIN) < AGAIN, out.get(one["file"], {}).get(one["page"])
                if tiny and before is not None:  # a larger picture was read to its end
                    continue
                out.setdefault(one["file"], {})[one["page"]] = one["said"]
                (small.setdefault(one["file"], set()).add if tiny else small.get(one["file"], set()).discard)(one["page"])
    return out, small


COLUMNS = ("piece_id", "state", "title", "only_for", "unit", "intro", "notes", "readers", "why", "faults", "part_of", "body", "cells", "way")
WRITE = (f"INSERT INTO table_look ({', '.join(COLUMNS)}) VALUES ({', '.join('%s' for _ in COLUMNS)}) ON CONFLICT (piece_id) DO UPDATE SET "
         + ", ".join(f"{name} = excluded.{name}" for name in COLUMNS[1:]) + ", at = now()")


def save_looks(con: Any, looks: Sequence[Look], rules: str) -> None:
    from psycopg.types.json import Jsonb

    with con.transaction(), con.cursor() as cur:
        rows = [row_of(look) | {"way": rules} for look in looks]
        cur.executemany(WRITE, [tuple(Jsonb(row[name]) if name == "cells" else row[name] for name in COLUMNS) for row in rows])


def main(argv: Sequence[str] | None = None) -> int:
    from ...config import Settings
    from ...db import login

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("--answers", type=Path, required=True)
    parser.add_argument("--words", type=Path, required=True, help="folder for what the scan readers saw")
    parser.add_argument("--eyes", type=Path, help="answers of the reader of cut-out tables")
    parser.add_argument("--workers", type=int, default=max(1, min(8, (os.cpu_count() or 2) // 4)))
    parser.add_argument("--dry", action="store_true", help="write nothing, only count")
    args = parser.parse_args(argv)
    (told, small), rules, total, papers = answers(args.answers), way(), Counter(), 0
    cut: dict[str, dict[int, Any]] = {}
    for (name, page), heard in (kept(args.eyes) if args.eyes else {}).items():
        cut.setdefault(name, {})[page] = heard
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        jobs = []
        for file, said in told.items():
            pieces, how = [], {}
            for piece, body, reading, spots in con.execute(
                    "SELECT p.id, p.body, p.reading_id, (SELECT json_agg(json_build_array(l.page, l.box) ORDER BY l.page, l.id) FROM piece_place l WHERE l.piece_id = p.id) "
                    "FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live JOIN original o ON o.hash = r.hash WHERE p.kind = 'table' AND o.place = %s ORDER BY p.seq", (file,)).fetchall():
                first: dict[int, tuple[float, ...]] = {}
                for page, box in spots or []:
                    if box and len(box) == 4:
                        first.setdefault(page, tuple(map(float, box)))
                if not first or not set(first) <= set(said):
                    total["not asked yet"] += 1
                    continue
                how |= dict(con.execute("SELECT n, how FROM page WHERE reading_id = %s AND n = ANY(%s)", (reading, list(first))).fetchall())
                pieces.append((piece, body, sorted(first.items())))
            if pieces:
                jobs.append((file, pieces, how, said, small.get(file, set()), cut.get(file, {}), str(args.words)))
        jobs = in_groups(jobs, GROUP)
        with ProcessPoolExecutor(args.workers) as pool:
            seen = zip((job[0] for job in jobs), pool.map(_seen_again, jobs), strict=True)
            for n, (_, parts) in enumerate(groupby(seen, key=lambda one: one[0]), 1):
                got = [one for _, part in parts for one in part]
                wrong = {piece: faulty for piece, _, _, _, faulty in got}
                looks = [replace(look, faults=wrong[look.piece]) for look in chained([one[:4] for one in got])]
                if not args.dry:
                    save_looks(con, looks, rules)
                total.update(look.decision.state for look in looks)
                total["the program broke"] += sum(look.decision.why == BROKE for look in looks)
                total["later parts joined"] += sum(look.part_of is not None for look in looks)
                papers = n
                print(f"paper {n}: {dict(total)}", flush=True)
    print(f"LOOKED {papers} papers with {rules}: {dict(total)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
