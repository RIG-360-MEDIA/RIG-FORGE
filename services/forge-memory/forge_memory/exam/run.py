"""Sit an exam: ask every question of a file and mark what comes back.

Questions and answers go to the private work folder. Of a sealed exam only the totals are shown on the screen."""

from __future__ import annotations

import argparse
import json
import os
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from pathlib import Path
from typing import Any

from ..answer.engine import Place, Reply
from ..answer.open import Desk
from ..index.embed import OwnEmbedder
from ..read.ask import OwnModel
from ..search.found import Ask, Hit
from .score import Given, Mark, Proof, mark, summary


def proof_of(hit: Hit, words: str | None = None) -> Proof:
    pages = {hit.page, *(int(spot["page"]) for spot in hit.spots if "page" in spot)}
    return Proof(hit.file, tuple(sorted(pages)), words or f"{hit.heading}\n{hit.body}", hit.clause)


def from_reply(reply: Reply, seconds: float) -> Given:
    status = {"answered": "answered", "ask": "ask", "not_found": "not_found"}.get(reply.status, reply.status)
    text = "\n".join([reply.text, *(part.text for part in reply.parts), *reply.warnings])
    return Given(status, text, [proof_of(p.source, p.words) for p in reply.parts], [proof_of(hit) for hit in reply.closest], seconds)


def only_find(desk: Desk, question: dict[str, Any], here: Place, how_many: int) -> Given:
    """Search alone, with the town the question names. Used to see where a wrong answer comes from."""
    start = time.monotonic()
    named = desk.places.finder(here)(question["town"])
    strict = named is None and question["town"].strip().lower() not in ("", here.name.lower())
    found = desk.finder.find(desk.seal(), Ask(question["question"], (named or here).id, how_many=how_many, strict=strict))
    return Given("found", "", (), [proof_of(hit) for hit in found.hits], time.monotonic() - start)


def sit(questions: Sequence[dict[str, Any]], answer: Callable[[dict[str, Any]], Given], keep: Path, workers: int) -> list[Mark]:
    """Every row is written at once, so a stopped exam goes on where it was."""
    keep.parent.mkdir(parents=True, exist_ok=True)
    done = {row["mark"]["id"]: Mark(**row["mark"]) for row in map(json.loads, keep.read_text("utf-8").splitlines())} if keep.exists() else {}

    def one(question: dict[str, Any]) -> tuple[Given, Mark]:
        given = answer(question)
        return given, mark(question, given)

    with ThreadPoolExecutor(workers) as pool, keep.open("a", encoding="utf-8") as out:
        for given, got in pool.map(one, [q for q in questions if q["id"] not in done]):
            done[got.id] = got
            out.write(json.dumps({"mark": asdict(got), "given": asdict(given)}, ensure_ascii=False) + "\n")
            out.flush()
            print(f"{len(done)} of {len(questions)}", flush=True)
    return [done[q["id"]] for q in questions if q["id"] in done]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("build")
    parser.add_argument("exam", type=Path)
    parser.add_argument("--name", required=True, help="name of this try; the same name goes on with the same try")
    parser.add_argument("--find-only", type=int, metavar="PASSAGES")
    parser.add_argument("--workers", type=int, default=1)
    args = parser.parse_args()
    questions = [json.loads(line) for line in args.exam.read_text("utf-8").splitlines() if line.strip()]
    model = None if args.find_only else OwnModel.from_env()
    embedder: OwnEmbedder | None = None
    local, lock = threading.local(), threading.Lock()

    def desk() -> Desk:
        nonlocal embedder
        if not hasattr(local, "desk"):
            with lock:
                local.desk = Desk(args.database, args.build, model, embedder=embedder)
                embedder = embedder or local.desk.embedder
        return local.desk

    def answer(question: dict[str, Any]) -> Given:
        mine = desk()
        here = mine.places.named(question["state"])
        if here is None:
            raise SystemExit(f"the library does not know {question['state']}")
        if args.find_only:
            return only_find(mine, question, here, args.find_only)
        start = time.monotonic()
        return from_reply(mine.answerer(here).answer(mine.seal(), question["question"], here), time.monotonic() - start)

    keep = Path(os.environ["FORGE_WORK_DIR"]) / "exams" / f"{args.exam.stem}--{args.name}.jsonl"
    marks = sit(questions, answer, keep, args.workers)
    for name, numbers in summary(marks).items():
        print(name, json.dumps(numbers), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
