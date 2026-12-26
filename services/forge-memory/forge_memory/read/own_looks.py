"""A second look at a table without the large picture model: our own small reader of cut-out tables stands in its place, against the first reader and the words of the page.

    python -m forge_memory.read.own_looks <database> --eyes eyes.jsonl [more.jsonl ...] --words <folder>

The rules of read/look are used as they are, and two more are held here, since this reader never says which rows are headings and sometimes stops in the middle of a cell:
headings come from the first reader, where both have the same words there; a cell in which the first reader has more than this one stays open.
Only what helps is kept: a sure table, or one with single open cells. Where our reader doubts more than that, the table stays as it was, not looked at: this reader alone
is too weak to shut a table. A look of the large model is never written over. A later one of the large model writes over ours."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from functools import partial
from itertools import groupby
from pathlib import Path
from typing import Any

from ..search.looked import only_cells_open
from .lines import cells_of
from .look.chain import Page, finished
from .look.damage import faults
from .look.decide import DIFFERS, GOOD, Decision, _figures, _laid
from .look.eyes import kept, seen_in
from .look.names import with_group_names
from .look.seen import Seen
from .look.sources import PageWords
from .look.store import FIRST, GROUP, Look, chained, in_groups, safely, save_looks
from .look.store import way as rules
from .look.words import parts

OWN = "own-"  # a look with this mark in "way" was made without the large model
NO_HEADINGS = "nobody could say which rows are its headings"
MORE = 1.15  # so much longer is the text of the first reader in a cell that ours cut off
Spots = list[tuple[int, tuple[float, float, float, float]]]
_READER: Any = None


def way() -> str:
    code = Path(__file__).read_bytes().replace(b"\r\n", b"\n")
    return OWN + hashlib.sha256(code + rules().encode()).hexdigest()[:12]


def _flat(cell: str) -> str:
    return "".join(parts(cell))


def with_heads(seen: Seen, stored: Seen | None) -> Seen:
    """The headings of the first reader, when both have as many columns and the same words in those rows."""
    if seen.heads or stored is None or not 0 < stored.heads < len(seen.rows) or stored.width != seen.width:
        return seen
    same = all(_flat(own) == _flat(first) for line, other in zip(seen.rows[:stored.heads], stored.rows[:stored.heads], strict=True) for own, first in zip(line, other, strict=True))
    return replace(seen, heads=stored.heads) if same else seen


def cut_short(table: Seen, stored: Seen) -> set[tuple[int, int]]:
    """Cells that are empty or shorter here than with the first reader."""
    out = set()
    for (r, c), (s, d) in _laid(table, stored):
        own, first = _flat(table.rows[r][c]), _flat(stored.rows[s][d])
        if first and not own or own and len(first) > MORE * len(own) and first.startswith(own) or own and set(_figures(stored.rows[s][d])) - set(_figures(table.rows[r][c])):
            out.add((r, c))
    return out


def strict(got: Decision, stored: Seen | None) -> Decision:
    """What this reader alone can not carry is taken back."""
    if got.state != GOOD or got.table is None:
        return got
    if not got.table.heads:
        return replace(got, state=DIFFERS, why=NO_HEADINGS)
    spots = cut_short(got.table, stored) if stored else set()
    return replace(got, state=DIFFERS, open=tuple(sorted(spots)), why=f"{len(spots)} cells differ or are not proved") if spots else got


def helps(one: Look) -> bool:
    got = one.decision
    return got.state == GOOD or got.table is not None and only_cells_open(got.state, got.why, len(got.readers), {"open": got.open, "heads": got.table.heads})


def look(file: str, sheets: Any, how: Mapping[int, str], cut: Mapping[int, Any], keep: str, reader: Any, body: str, spots: Spots, wrong: list[str]) -> Decision:
    """sheets: gives the page of a number. cut: page -> what was said of its cut-out tables."""
    above, heads, rows = cells_of(body)
    stored = Seen(FIRST, spots[0][0], tuple(map(tuple, rows)), heads, above) if rows and len({len(row) for row in rows}) == 1 else None
    decisions = []
    for page, box in spots:
        sheet = sheets(page)
        width, height = sheet.get_size()
        one = Page(PageWords(file, page, lambda sheet=sheet: sheet, Path(keep), reader, typed=how.get(page) != "font_fixed", scanned=how.get(page) == "scan_read"), sheet,
                   (box[0] / width, 1 - box[3] / height, box[2] / width, 1 - box[1] / height), body)
        first = stored if len(spots) == 1 else None
        decisions.append(strict(one.decide([with_heads(seen, first) for seen in seen_in(cut.get(page, ()), box, page)], first), first))
    whole = finished(decisions)
    wrong.extend(faults([stored] if stored else [], whole, None))
    return replace(whole, table=with_group_names(whole.table)) if whole.table else whole


def _looked(job: tuple[str, list[tuple[int, str, Spots]], dict[int, str], dict[int, Any], str]) -> list[tuple[int, int, int, Decision, tuple[str, ...]]]:
    import pypdfium2 as pdfium

    from .numbers import PictureReader

    global _READER
    _READER = _READER or PictureReader()
    file, pieces, how, cut, keep = job
    doc = pdfium.PdfDocument(file)
    pages: dict[int, Any] = {}
    got = []
    try:
        for piece, body, spots in pieces:
            wrong: list[str] = []
            decision = safely(partial(look, file, lambda n: pages.setdefault(n, doc[n - 1]), how, cut, keep, _READER, body, spots, wrong), piece)
            got.append((piece, spots[0][0], spots[-1][0], decision, tuple(wrong)))
    finally:
        doc.close()
    return got


def _frames(spots: Sequence[Any]) -> Spots:
    first: dict[int, tuple[float, ...]] = {}
    for page, box in spots or []:
        if box and len(box) == 4:
            first.setdefault(page, tuple(map(float, box)))
    return sorted(first.items())  # type: ignore[arg-type]


OPEN = ("SELECT p.id, p.body, p.reading_id, (SELECT json_agg(json_build_array(l.page, l.box) ORDER BY l.page, l.id) FROM piece_place l WHERE l.piece_id = p.id), t.way "
        "FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live JOIN original o ON o.hash = r.hash LEFT JOIN table_look t ON t.piece_id = p.id "
        "WHERE p.kind = 'table' AND o.place = %s ORDER BY p.seq")


def jobs_of(con: Any, cut: Mapping[str, dict[int, Any]], keep: str, mark: str, total: Counter[str]) -> list[tuple[Any, ...]]:
    jobs = []
    for file, heard in cut.items():
        pieces, how = [], {}
        for piece, body, reading, places, made in con.execute(OPEN, (file,)).fetchall():
            spots = _frames(places)
            if made and not made.startswith(OWN):
                total["looked at by the large model"] += 1
            elif made == mark:
                total["done before"] += 1
            elif not spots or not all(any(frame == box for frame, _ in heard.get(page, ())) for page, box in spots):
                total["not read yet"] += 1
            else:
                how |= dict(con.execute("SELECT n, how FROM page WHERE reading_id = %s AND n = ANY(%s)", (reading, [page for page, _ in spots])).fetchall())
                pieces.append((piece, body, spots))
        if pieces:
            jobs.append((file, pieces, how, heard, keep))
    return in_groups(jobs, GROUP)


def main(argv: Sequence[str] | None = None) -> int:
    from ..config import Settings
    from ..db import login

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--eyes", type=Path, nargs="+", required=True)
    parser.add_argument("--words", type=Path, required=True, help="folder for what the scan readers saw")
    parser.add_argument("--workers", type=int, default=max(1, min(8, (os.cpu_count() or 2) // 4)))
    args = parser.parse_args(argv)
    cut: dict[str, dict[int, Any]] = defaultdict(dict)
    for path in args.eyes:
        for (name, page), heard in kept(path).items():
            cut[name].setdefault(page, []).extend(heard)
    mark, total = way(), Counter[str]()
    with login(Settings.from_env(), args.database, "worker", autocommit=True) as con:
        jobs = jobs_of(con, cut, str(args.words), mark, total)
        print(json.dumps({"way": mark, "groups": len(jobs), **total}), flush=True)
        with ProcessPoolExecutor(args.workers) as pool:
            seen = zip((job[0] for job in jobs), pool.map(_looked, jobs), strict=True)
            for n, (_, some) in enumerate(groupby(seen, key=lambda one: one[0]), 1):
                got = [one for _, part in some for one in part]
                wrong = {piece: faulty for piece, _, _, _, faulty in got}
                looks: list[Look] = [replace(one, faults=wrong[one.piece]) for one in chained([one[:4] for one in got])]
                save_looks(con, [one for one in looks if helps(one)], mark)
                total.update(one.decision.state if one.decision.state == GOOD else "single open cells" if helps(one) else f"not kept: {one.decision.state}" for one in looks)
                if n % 20 == 0:
                    print(f"paper {n}: {dict(total)}", flush=True)
    print(f"LOOKED with {mark}: {dict(total)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
