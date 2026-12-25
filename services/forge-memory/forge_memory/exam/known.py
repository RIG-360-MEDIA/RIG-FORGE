"""Two questions about our own checks, asked with points that are known to be right:

look:       does the second look throw a right point out?                 The words of the page and the right answer are handed to it.
overlooked: the right page is on the table, is it still called "not there"? The question is read with twelve passages, the right one among them.

    python -m forge_memory.exam.known DATABASE BUILD out.jsonl practice.jsonl [more files …] [--workers 3]

Only practice files, never a sealed one. Every row is written at once, a stopped run goes on. Finish line for both: fewer than 2 in 100."""

from __future__ import annotations

import argparse
import json
import threading
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from ..answer import diary
from ..answer.check import Part, _found
from ..answer.fits import case_of
from ..answer.proof import proven
from ..answer.reading import Reader
from ..read.ask import Model, NoAnswer
from ..search.found import Ask, Hit

HANDED = 12


def looked(model: Model, question: str, page: Hit, words: str, answer: str) -> dict[str, Any]:
    got = proven(model, [Part(answer, words, page, shown=words)], question, case_of(question))
    if got and got[0].unlooked:
        raise NoAnswer("no second look")
    return {"kept": bool(got), "open": bool(got and got[0].left_open), "undecided": bool(got and got[0].undecided), "only_for": bool(got and got[0].only_for)}


def read_among(model: Model, question: str, language: str, page: Hit, others: Sequence[Hit], at: int) -> dict[str, Any]:
    """The right passage at this place among the others, first in one reading and then with the closer ones."""
    around = [hit for hit in others if hit.piece != page.piece][:HANDED - 1]
    hits = [*around[:at], page, *around[at:]]
    reader = Reader(model, second_look=False)
    first = reader.once(question, question, language, hits, (), repair=True)
    if first[1]:
        return {"first": True, "found": True, "at": at}
    return {"first": False, "found": bool(reader.read(question, question, language, hits)[1]), "at": at}


def numbers(rows: Sequence[Mapping[str, Any]]) -> dict[str, int]:
    return {"points": len(rows), "thrown_out": sum(not row["kept"] for row in rows), "called_open": sum(row["open"] for row in rows), "undecided": sum(row["undecided"] for row in rows),
            "not_there_at_first": sum(not row["first"] for row in rows), "not_there_in_the_end": sum(not row["found"] for row in rows)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("database")
    parser.add_argument("build")
    parser.add_argument("out", type=Path)
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--workers", type=int, default=3)
    args = parser.parse_args()
    if any("sealed" in str(path) for path in args.files):
        raise SystemExit("never with a sealed exam")
    from ..answer.open import Desk
    from ..read.ask import OwnModel

    desk, lock = Desk(args.database, args.build, OwnModel.from_env()), threading.Lock()
    done = [json.loads(line) for line in args.out.read_text("utf-8").splitlines()] if args.out.exists() else []
    questions = {row["id"]: row for path in args.files for row in map(json.loads, filter(str.strip, path.read_text("utf-8").splitlines())) if row.get("proof_words") and row.get("papers") and row["kind"] != "ask_back"}
    missing = left = 0

    def one(at: int, question: Mapping[str, Any]) -> None:
        nonlocal missing, left
        diary.begin()
        words, asked = question["proof_words"], question["question"]
        with lock:  # one line to the library
            here = desk.places.finder(desk.places.named(question["state"]))(question["town"] or question["state"]) or desk.places.named(question["state"])
            near = desk.finder.find(desk.seal(True), Ask(asked, here.id, how_many=HANDED)).hits
            exact = [*near, *desk.finder.find(desk.seal(True), Ask(words, here.id, how_many=HANDED)).hits]
        papers = {paper[:10] for paper in question["papers"]}
        page = next((hit for hit in exact if hit.file[:10] in papers and _found(words, hit.body)), None)
        if page is None:
            missing += 1
            return
        try:
            row = {"id": question["id"], "lang": question["lang"], **looked(desk.model, asked, page, words, question["answer"]),
                   **read_among(desk.model, asked, question["lang"], page, near, at % HANDED)}
        except NoAnswer as problem:
            left += 1
            print(question["id"], "left for the next run:", problem, flush=True)
            return
        with lock, args.out.open("a", encoding="utf-8") as out:
            out.write(json.dumps(row) + "\n")
            done.append(row)

    known = {row["id"] for row in done}
    with ThreadPoolExecutor(args.workers) as pool:
        list(pool.map(lambda pair: one(*pair), [(at, row) for at, row in enumerate(questions.values()) if row["id"] not in known]))
    print(json.dumps({**numbers(done), "page_not_found": missing, "left": left}), flush=True)
    for language in sorted({row["lang"] for row in done}):
        print(language, json.dumps(numbers([row for row in done if row["lang"] == language])), flush=True)
    got = numbers(done)
    if left:
        return 2
    return 0 if got["points"] and max(got["thrown_out"], got["not_there_in_the_end"]) * 50 < got["points"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
