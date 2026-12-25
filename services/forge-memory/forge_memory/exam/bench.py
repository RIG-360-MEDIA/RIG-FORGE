"""How long do people wait? The same practice questions, asked by 1, 3, 5 and 10 people at the same time.

    python -m forge_memory.exam.bench DATABASE BUILD questions.jsonl [--people 1,3,5,10] [--each 4] [--pages-only] [--out bench.json]

Finish line: first pages within 3 seconds, the middle answer within 30, and 95 of 100 within 120. --pages-only needs no answer model.
Only times and states are kept, no words of questions or answers."""

from __future__ import annotations

import argparse
import json
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from .verdict import within

PAGES, MIDDLE, MOST = 3.0, 30.0, 120.0
Ask = Callable[[dict[str, Any], Callable[[Any], None]], str]  # a question and who hears of the first pages; returns the state of the answer


def crowd(ask: Ask, questions: Sequence[dict[str, Any]], people: int, each: int) -> list[dict[str, Any]]:
    """So many people, each asking one question after the other, all starting together."""
    start = threading.Barrier(people)

    def person(number: int) -> list[dict[str, Any]]:
        start.wait()
        rows = []
        for n in range(each):
            begun, pages = time.monotonic(), []
            status = ask(questions[(number * each + n) % len(questions)], lambda _: pages.append(time.monotonic() - begun))
            rows.append({"pages": pages[0] if pages else None, "answer": time.monotonic() - begun, "status": status})
        return rows

    with ThreadPoolExecutor(people) as pool:
        return [row for rows in pool.map(person, range(people)) for row in rows]


def summary(rows: Sequence[dict[str, Any]], *, pages_only: bool = False) -> dict[str, Any]:
    pages, answers = [row["pages"] for row in rows if row["pages"] is not None], [row["answer"] for row in rows]
    out: dict[str, Any] = {"asked": len(rows), "without_pages": len(rows) - len(pages), "pages_95": round(within(pages, 0.95), 1) if pages else None}
    out["passed"] = bool(pages) and within(pages, 0.95) <= PAGES
    if not pages_only:
        failed = sum(row["status"] in ("no_model", "failed") for row in rows)
        out |= {"middle": round(within(answers, 0.5), 1), "answers_95": round(within(answers, 0.95), 1), "failed": failed}
        out["passed"] = out["passed"] and not failed and within(answers, 0.5) <= MIDDLE and within(answers, 0.95) <= MOST
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("build")
    parser.add_argument("questions", type=Path)
    parser.add_argument("--people", default="1,3,5,10")
    parser.add_argument("--each", type=int, default=4)
    parser.add_argument("--pages-only", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    from ..answer.open import Desk
    from ..index.embed import OneAtATime
    from ..read.ask import NoAnswer, OwnModel
    from .run import _here

    class Away:
        def ask(self, *_: Any, **__: Any) -> dict[str, Any]:
            raise NoAnswer("only the pages are timed")

    questions = [json.loads(line) for line in args.questions.read_text("utf-8").splitlines() if line.strip()]
    model: Any = Away() if args.pages_only else OwnModel.from_env()
    first = Desk(args.database, args.build, model)
    shared = OneAtATime(first.embedder)
    free: list[Desk] = [first]
    free += [Desk(args.database, args.build, model, embedder=shared) for _ in range(max(map(int, args.people.split(","))) - 1)]  # opened before the clock runs
    first.embedder = first.finder.embedder = shared
    lock = threading.Lock()

    def ask(question: dict[str, Any], hear: Callable[[Any], None]) -> str:
        with lock:
            desk = free.pop()
        try:
            here = _here(desk, question)
            return desk.answerer(here).answer(desk.seal(True), question["question"], here, show=hear).status
        except Exception as problem:  # a crash is a result as well: it is counted, the others go on
            print(type(problem).__name__, flush=True)
            return "failed"
        finally:
            with lock:
                free.append(desk)

    ask(questions[-1], lambda _: None)  # the first question of all loads things: it is not timed
    results = {}
    for people in map(int, args.people.split(",")):
        results[people] = summary(crowd(ask, questions, people, args.each), pages_only=args.pages_only)
        print(people, json.dumps(results[people]), flush=True)
    if args.out:
        args.out.write_text(json.dumps(results, indent=1), encoding="utf-8")
    return 0 if all(one["passed"] for one in results.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
