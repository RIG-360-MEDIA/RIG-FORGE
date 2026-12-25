"""How long do people wait? The same practice questions, asked by 1, 3, 5 and 10 people at the same time.

    python -m forge_memory.exam.bench DATABASE BUILD questions.jsonl [--people 1,3,5,10] [--each 4] [--pages-only] [--out bench.json]

Finish line: first pages within 3 seconds, the middle answer within 30, and 95 of 100 within 120. --pages-only needs no answer model.
Only times, states and marks are kept, no words of questions or answers. The answers are marked by rule on the way, so that a switch that makes them quicker
(answer/cuts.py) shows at once what it costs. --out: every row and every size of crowd is written at once; a stopped bench goes on with the next size."""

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
Ask = Callable[[dict[str, Any], Callable[[Any], None]], dict[str, Any]]  # a question and who hears of the first pages; returns at least the "status" of the answer


def crowd(ask: Ask, questions: Sequence[dict[str, Any]], people: int, each: int, keep: Callable[[dict[str, Any]], None] = lambda row: None) -> list[dict[str, Any]]:
    """So many people, each asking one question after the other, all starting together."""
    start = threading.Barrier(people)

    def person(number: int) -> list[dict[str, Any]]:
        start.wait()
        rows = []
        for n in range(each):
            begun, pages = time.monotonic(), []
            got = ask(questions[(number * each + n) % len(questions)], lambda _: pages.append(time.monotonic() - begun))
            rows.append({"people": people, "pages": pages[0] if pages else None, "answer": round(time.monotonic() - begun, 1), **got})
            keep(rows[-1])
        return rows

    with ThreadPoolExecutor(people) as pool:
        return [row for rows in pool.map(person, range(people)) for row in rows]


def summary(rows: Sequence[dict[str, Any]], *, pages_only: bool = False) -> dict[str, Any]:
    pages, answers = [row["pages"] for row in rows if row["pages"] is not None], [row["answer"] for row in rows]
    out: dict[str, Any] = {"asked": len(rows), "without_pages": len(rows) - len(pages), "pages_95": round(within(pages, 0.95), 1) if pages else None}
    out["passed"] = bool(pages) and within(pages, 0.95) <= PAGES
    if not pages_only:
        failed = sum(row["status"] in ("no_model", "failed") for row in rows)
        talks: dict[str, list[float]] = {}
        for row in rows:
            for kind, (count, seconds) in row.get("talks", {}).items():
                talks[kind] = [talks.get(kind, [0, 0])[0] + count, talks.get(kind, [0, 0])[1] + seconds]
        out |= {"right": sum(row.get("mark") == "right" for row in rows), "dangerous": sum(row.get("mark") == "dangerous" for row in rows), "to_judge": sum(row.get("mark") == "unsure" for row in rows),
                "talks_each": round(sum(count for count, _ in talks.values()) / len(rows), 1), "seconds_by_talk": {kind: round(seconds / len(rows), 1) for kind, (_, seconds) in talks.items()}}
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
    parser.add_argument("--in-all", dest="questions_each", type=int, default=0, help="so many questions for every size of crowd, instead of --each")
    parser.add_argument("--pages-only", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    from ..answer.open import Desk
    from ..index.embed import OneAtATime
    from ..read.ask import NoAnswer, OwnModel
    from ..answer.talks import by_kind
    from .run import _here, from_reply, is_hard
    from .score import mark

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

    def ask(question: dict[str, Any], hear: Callable[[Any], None]) -> dict[str, Any]:
        with lock:
            desk = free.pop()
        begun = time.monotonic()
        try:
            here = _here(desk, question)
            reply = desk.answerer(here).answer(desk.seal(True), question["question"], here, show=hear)
            got = None if is_hard(question) else mark(question, from_reply(reply, time.monotonic() - begun))
            how = "" if got is None else "right" if got.good else "dangerous" if got.dangerous else "unsure" if got.unsure else "wrong"
            return {"id": question["id"], "status": reply.status, "mark": how, "seconds": reply.seconds, "talks": by_kind(reply.diary)}
        except Exception as problem:  # a crash is a result as well: it is counted, the others go on
            print(type(problem).__name__, flush=True)
            return {"id": question["id"], "status": "failed"}
        finally:
            with lock:
                free.append(desk)

    ask(questions[-1], lambda _: None)  # the first question of all loads things: it is not timed
    results = json.loads(args.out.read_text("utf-8")) if args.out and args.out.exists() else {}

    def keep(row: dict[str, Any]) -> None:
        if args.out:
            with lock, args.out.with_suffix(".rows").open("a", encoding="utf-8") as rows:
                rows.write(json.dumps(row) + "\n")

    for people in args.people.split(","):
        if people not in results:
            each = max(1, -(-args.questions_each // int(people))) if args.questions_each else args.each
            got = summary(crowd(ask, questions, int(people), each, keep), pages_only=args.pages_only)
            if got.get("failed"):
                print(people, "not kept, the model was away or something broke:", json.dumps(got), flush=True)
                return 2
            results[people] = got
            if args.out:
                args.out.write_text(json.dumps(results, indent=1), encoding="utf-8")
        print(people, json.dumps(results[people]), flush=True)
    return 0 if all(one["passed"] for one in results.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
