"""Reads the ready figures out of the papers that count today.

    python -m forge_memory.figures.run <database> [--place "Uttar Pradesh"] [--dry-run]

It can be stopped and started at any time: a paper is written whole or not at all, one that has not moved since is left out, and what the model said of a table is kept, so it is
asked only once. FORGE_MODEL_URL says where the model stands (FORGE_MODEL_KEY and FORGE_MODEL_SERVED when that server wants a key and a name).
A dry run asks the model as well, but writes nothing; with --no-model only answers that are kept are used."""

from __future__ import annotations

import argparse
import hashlib
import sys
import time
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from typing import Any

from ..read.ask import Model, NoAnswer, _Unusable
from . import labels, sentence
from .cells import Table
from .labels import NotOfTheForm
from .paper import Found, as_rows, read_paper
from .source import WHOLE, Paper, Shelf, papers, shelf

MOST_MISSES = 3  # papers one after the other for which no model was there


def way() -> str:
    """The fingerprint of the program: with other rules a paper is read again."""
    here = Path(__file__).parent
    others = [here.parent / "answer" / name for name in ("fits.py", "measures.py", "uses.py")] + [here.parent / "search" / "schemes.py", here.parent / "read" / "numbers.py"]
    code = b"".join(path.read_bytes().replace(b"\r\n", b"\n") for path in [*sorted(path for path in here.glob("*.py") if path.name not in ("run.py", "draw.py")), *others])
    return "figures-" + hashlib.sha256(code).hexdigest()[:12]


def question_of(one: Any) -> str:
    return labels.asked(one) if isinstance(one, Table) else sentence.asked(one)


def ask(model: Model, one: Any) -> Any:
    """None when the model answered but gave nothing usable. A model that is away is no answer: that stops the paper."""
    try:
        return labels.ask_model(model, one) if isinstance(one, Table) else sentence.ask_model(model, one)
    except (NotOfTheForm, _Unusable):
        return None


def answers(con: Any, paper: Paper, found: Shelf, model: Model | None, *, again: bool, write: bool, at_once: int) -> tuple[dict[int, Any], dict[int, str], int]:
    """What the model says of every table and passage: the kept answer when the question is the same, else a new one. The number says how many were asked now."""
    from psycopg.types.json import Jsonb

    kept = {row[0]: row[1:] for row in con.execute("SELECT piece_id, asked, said FROM figure_run WHERE hash = %s", (paper.hash,)).fetchall()}
    items = {one.piece: one for one in (*found.tables, *found.passages)}
    questions = {piece: question_of(one) for piece, one in items.items()}
    said = {piece: kept[piece][1] for piece in items if piece in kept and kept[piece][0] == questions[piece] and not (again and kept[piece][1] is None)}
    open_ones = [piece for piece in items if piece not in said]
    if model is None or not open_ones:
        return said, questions, 0
    with ThreadPoolExecutor(at_once) as pool:
        for piece, answer in zip(open_ones, pool.map(lambda piece: ask(model, items[piece]), open_ones), strict=True):
            said[piece] = answer
            if write:
                con.execute("SELECT keep_labels(%s, %s, %s, %s)", (paper.hash, piece, questions[piece], None if answer is None else Jsonb(answer)))
    return said, questions, len(open_ones)


def up_to_date(con: Any, paper: Paper, found: Shelf, rules: str) -> bool:
    """Read to its end and not touched since, the same pieces on the same ground, and the same doubtful tables on the list."""
    if con.execute("SELECT 1 FROM figure_paper WHERE hash = %s AND done AND way = %s AND mark = %s", (paper.hash, rules, found.mark)).fetchone() is None:
        return False
    done = {row[0]: row[1] for row in con.execute("SELECT piece_id, ground FROM figure_run WHERE hash = %s AND done AND way = %s", (paper.hash, rules)).fetchall()}
    told = {(row[0], row[1]) for row in con.execute("SELECT piece_id, why FROM figure_gap WHERE hash = %s AND NOT gone", (paper.hash,)).fetchall() if row[1].startswith(WHOLE)}
    return done == {piece: found.grounds[piece].mark for piece in found.pieces} and told == {(one.piece, one.why) for one in found.gaps}


def save(con: Any, paper: Paper, found: Shelf, said: Mapping[int, Any], questions: Mapping[int, str], got: Found, rules: str) -> tuple[int, int, int]:
    from psycopg.types.json import Jsonb

    entries, gaps = as_rows(found, got)
    runs = [{"piece": piece, "ground": found.grounds[piece].mark, "asked": questions[piece], "said": said.get(piece)} for piece in found.pieces]
    return con.execute("SELECT made, kept, ready FROM save_figures(%s, %s, %s, %s, %s, %s)", (paper.hash, Jsonb(runs), Jsonb(entries), Jsonb(gaps), rules, found.mark)).fetchone()


class Tally:
    """What the run found: by state and subject, and why something is not ready."""

    def __init__(self) -> None:
        self.papers: Counter[str] = Counter()
        self.figures: Counter[tuple[str, str, bool]] = Counter()
        self.reasons: Counter[str] = Counter()

    def add(self, paper: Paper, got: Found) -> None:
        for one in got.entries:
            self.figures[paper.state, one.type.removeprefix("rules."), not one.why] += 1
            self.reasons.update(one.why)
        self.reasons.update(f"no entry: {one.why.split(':')[0]}" for one in got.gaps)
        self.papers["passages that a later paper replaced"] += got.replaced

    def lines(self) -> list[str]:
        names = sorted({key[:2] for key in self.figures})
        return ["", *(f"{name}: {count}" for name, count in sorted(self.papers.items())), "", f"{'state':28}{'figure':16}{'ready':>7}{'not ready':>11}",
                *(f"{state[:27]:28}{kind:16}{self.figures[state, kind, True]:7}{self.figures[state, kind, False]:11}" for state, kind in names), "", "why not ready",
                *(f"{count:7}  {why}" for why, count in self.reasons.most_common())]


def run(con: Any, model: Model | None, *, place: str = "", dry: bool = False, again: bool = False, at_once: int = 1, most: int = 0, tell: Callable[[str], None] = print) -> Tally:
    """con: a login of the worker that writes at once (autocommit)."""
    from psycopg.errors import SerializationFailure

    rules, tally, misses = way(), Tally(), 0
    chosen = papers(con, place)
    for n, paper in enumerate(chosen[:most or None], 1):
        found, started = shelf(con, paper), time.monotonic()
        tally.papers["tables that wait for their second look"] += found.waiting
        if not again and up_to_date(con, paper, found, rules):
            tally.papers["papers that have not moved"] += 1
            if dry:
                tally.add(paper, read_paper(found, answers(con, paper, found, None, again=False, write=False, at_once=1)[0]))
            continue
        try:
            said, questions, asked = answers(con, paper, found, model, again=again, write=not dry, at_once=at_once)
        except NoAnswer as problem:
            misses += 1
            tally.papers["papers left for later: no model"] += 1
            tell(f"{n}/{len(chosen)} {paper.title[:60]}: {problem}")
            if misses >= MOST_MISSES:
                tell("STOPPED: no model answers. Start again when it is there; what is done is kept.")
                break
            continue
        misses = 0
        if len(said) < len(found.pieces):
            tally.papers["tables and passages the model was not asked about"] += len(found.pieces) - len(said)
            if not dry:  # half a paper is never written
                tally.papers["papers left for later: no model"] += 1
                continue
        got = read_paper(found, said)
        try:
            made, kept, ready = (0, 0, sum(not one.why for one in got.entries)) if dry else save(con, paper, found, said, questions, got, rules)
        except SerializationFailure:
            tally.papers["papers that moved while they were read"] += 1
            continue
        tally.papers["papers read"] += 1
        tally.add(paper, got)
        tell(f"{n}/{len(chosen)} {paper.title[:60]}: {len(found.tables)} tables, {len(found.passages)} passages, {asked} asked, {ready} ready of {len(got.entries)}, {made} new, {kept} kept, "
             f"{len(got.gaps)} gaps, {time.monotonic() - started:.0f} s")
    return tally


def main(argv: Sequence[str] | None = None) -> int:
    from ..config import Settings
    from ..db import login
    from ..read.ask import OwnModel

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("--place", default="", help="a town or a state by its name, or its number")
    parser.add_argument("--dry-run", action="store_true", help="write nothing")
    parser.add_argument("--no-model", action="store_true", help="use only answers that are kept")
    parser.add_argument("--again", action="store_true", help="also papers that have not moved, and questions that got no usable answer")
    parser.add_argument("--at-once", type=int, default=1, help="questions at the same time")
    parser.add_argument("--most", type=int, default=0, help="stop after so many papers")
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
    with closing(login(Settings.from_env(), args.database, "worker", autocommit=True)) as con:
        tally = run(con, None if args.no_model else OwnModel.from_env(), place=args.place, dry=args.dry_run, again=args.again, at_once=max(1, args.at_once), most=args.most)
    print("\n".join(tally.lines()), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
