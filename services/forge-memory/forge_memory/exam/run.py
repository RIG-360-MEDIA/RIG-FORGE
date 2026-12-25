"""Sit an exam: ask every question of a file and mark what comes back.

Questions and answers go to the private work folder. Of a sealed exam only the totals are shown on the screen."""

from __future__ import annotations

import argparse
import json
import logging
import os
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from pathlib import Path
from typing import Any

from ..answer.agent import Limits
from ..answer.engine import Place, Reply, Turn
from ..answer.open import Desk
from ..index.embed import OneAtATime
from ..read.ask import OwnModel
from ..search.found import Ask, Hit
from .score import Given, HardMark, Mark, Proof, mark, mark_hard, summary, summary_hard

LANES: dict[str, dict[str, Any]] = {
    "fast": {"agent": False},  # one search, one reading
    "bare": {"agent": False, "second_look": False},  # the same without the second look at every point
    "plan": {"limits": Limits(rounds=1, tools=("rules", "sum"), second_look=False)},  # one plan of look-ups and sums made by code, no hunting
    "agent": {"limits": Limits()},  # all tools, up to four rounds, also for a simple question that found nothing
    "agent-once": {"limits": Limits(second_look=False)},  # a simple question that found nothing stays not found
}


def proof_of(hit: Hit, words: str | None = None) -> Proof:
    pages = {hit.page, *(int(spot["page"]) for spot in hit.spots if "page" in spot)}
    return Proof(hit.file, tuple(sorted(pages)), words or f"{hit.heading}\n{hit.body}", hit.clause)


def from_reply(reply: Reply, seconds: float) -> Given:
    status = {"answered": "answered", "ask": "ask", "not_found": "not_found"}.get(reply.status, reply.status)
    text = "\n".join([reply.text, *(part.text for part in reply.parts), *reply.warnings])
    proofs = [proof_of(page, part.words if page is part.source else None) for part in reply.parts for page in (part.based_on or (part.source,))]
    points = [(page.of_place, page.file, part.text) for part in reply.parts for page in (part.based_on or (part.source,))]
    return Given(status, text, proofs, [proof_of(hit) for hit in reply.closest], seconds, points, reply.open)


def only_find(desk: Desk, question: dict[str, Any], here: Place, how_many: int, in_house: bool = True) -> Given:
    """Search alone, with the town the question names. Used to see where a wrong answer comes from."""
    start = time.monotonic()
    named = desk.places.finder(here)(question["town"])
    strict = named is None and question["town"].strip().lower() not in ("", here.name.lower())
    found = desk.finder.find(desk.seal(in_house), Ask(question["question"], (named or here).id, how_many=how_many, strict=strict))
    return Given("found", "", (), [proof_of(hit) for hit in found.hits], time.monotonic() - start)


def is_hard(question: dict[str, Any]) -> bool:
    return "points" in question


def sit(questions: Sequence[dict[str, Any]], answer: Callable[[dict[str, Any]], Given], keep: Path, workers: int, *, later: bool = False) -> list[Mark | HardMark]:
    """Every row is written at once, so a stopped exam goes on where it was. later: a question for which the model was away is not counted but left for the next start."""
    keep.parent.mkdir(parents=True, exist_ok=True)
    marked = HardMark if questions and is_hard(questions[0]) else Mark
    done = {row["mark"]["id"]: marked(**row["mark"]) for row in map(json.loads, keep.read_text("utf-8").splitlines())} if keep.exists() else {}

    def one(question: dict[str, Any]) -> tuple[Given, Mark | HardMark]:
        given = answer(question)
        return given, mark_hard(question, given) if is_hard(question) else mark(question, given)

    with ThreadPoolExecutor(workers) as pool, keep.open("a", encoding="utf-8") as out:
        for given, got in pool.map(one, [q for q in questions if q["id"] not in done]):
            if later and given.status == "no_model":
                continue
            done[got.id] = got
            out.write(json.dumps({"mark": asdict(got), "given": asdict(given)}, ensure_ascii=False) + "\n")
            out.flush()
            print(f"{len(done)} of {len(questions)}", flush=True)
    return [done[q["id"]] for q in questions if q["id"] in done]


def _here(desk: Desk, question: dict[str, Any]) -> Place | None:
    """Where the person works. A hard question may leave it open."""
    name = question["here"] if is_hard(question) else question["state"]
    if not name.strip():
        return None
    return desk.places.named(name.partition(",")[0]) or desk.places.finder(None)(name)  # a town the library does not know: only the question can say where it is


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("build")
    parser.add_argument("exam", type=Path)
    parser.add_argument("--name", required=True, help="name of this try; the same name goes on with the same try")
    parser.add_argument("--find-only", type=int, metavar="PASSAGES")
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--lane", choices=list(LANES), default="agent")
    parser.add_argument("--later", action="store_true", help="practice only: leave a question for the next start when the model was away")
    parser.add_argument("--outsider", action="store_true", help="without the papers that are only for use in the house; the default is what the office itself may see")
    parser.add_argument("--show-dropped", "--steps", dest="show", action="store_true", help="print what the checks throw out (practice only)")
    args = parser.parse_args()
    if args.show:
        logging.basicConfig(level=logging.WARNING)
        logging.getLogger("forge.answer.dropped").setLevel(logging.DEBUG)
    questions = [json.loads(line) for line in args.exam.read_text("utf-8").splitlines() if line.strip()]
    model = None if args.find_only else OwnModel.from_env()
    embedder: OneAtATime | None = None
    local, lock, writing = threading.local(), threading.Lock(), threading.Lock()

    def desk() -> Desk:
        nonlocal embedder
        if not hasattr(local, "desk"):
            with lock:
                local.desk = Desk(args.database, args.build, model, embedder=embedder)
                if embedder is None:  # one search model for all workers
                    embedder = OneAtATime(local.desk.embedder)
                    local.desk.embedder = local.desk.finder.embedder = embedder
        return local.desk

    def answer(question: dict[str, Any]) -> Given:
        mine = desk()
        here = _here(mine, question)
        if args.find_only:
            return only_find(mine, question, here, args.find_only)
        start = time.monotonic()
        before = [Turn(turn["person"], "") for turn in question.get("talk", [])]
        reply = mine.answerer(here, **LANES[args.lane]).answer(mine.seal(not args.outsider), question["question"], here, before=before)
        row = json.dumps({"id": question["id"], "looked": reply.looked, "open": reply.open, "seconds": reply.seconds, "diary": reply.diary}, ensure_ascii=False, default=str)
        with writing, steps.open("a", encoding="utf-8") as out:  # always kept: after the marking it shows why an answer was wrong (exam/causes.py)
            out.write(row + "\n")
        return from_reply(reply, time.monotonic() - start)

    keep = Path(os.environ["FORGE_WORK_DIR"]) / "exams" / f"{args.exam.stem}--{args.name}.jsonl"
    steps = keep.with_suffix(".steps")
    marks = sit(questions, answer, keep, args.workers, later=args.later)
    for name, numbers in (summary_hard if is_hard(questions[0]) else summary)(marks).items():
        print(name, json.dumps(numbers), flush=True)
    return 0 if len(marks) == len(questions) else 2


if __name__ == "__main__":
    raise SystemExit(main())
