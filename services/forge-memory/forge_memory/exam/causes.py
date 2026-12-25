"""Why was an answer wrong? One cause for every question that was not answered right, read from the steps that are kept with every answer.

    python -m forge_memory.exam.causes exam.jsonl answers.jsonl [answers.steps] [--show]

place: the wrong town or state was looked in.  search: the right page was never handed to our model.  cut: the page was handed over, its deciding words were cut off.
overlooked: the words were on the table and the model said "not there".  check: the model had it and our own checks threw it out.
look: the second look threw it out.  reading: a wrong figure or row was taken.  asked_back: it asked although the question was clear.
Of a sealed exam only the numbers may be looked at: --show is for practice."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from .count import TRAPS
from .score import _plain, says

NAMES = ("place", "search", "cut", "overlooked", "check", "look", "reading", "asked_back")


def _spots(question: Mapping[str, Any]) -> list[tuple[str, int]]:
    return [(paper, page) for paper in question.get("papers", ()) for page in question.get("pages", ())]


def _tried(raw: Mapping[str, Any], question: Mapping[str, Any]) -> bool:
    """The model wrote what the answer must say."""
    text = "\n".join(f"{part.get('text', '')} {part.get('words', '')}" for part in raw.get("parts", ()))
    return bool(text.strip()) and all(says(text, wanted) for wanted in question.get("must_say", ()))


def cause(question: Mapping[str, Any], mark: Mapping[str, Any], diary: Sequence[Mapping[str, Any]]) -> str:
    """The first step at which the right answer was lost."""
    reads = [one for one in diary if one["step"] in ("read", "written", "refused")]
    handed = {(str(hit["paper"])[:10], hit["page"]) for one in reads for hit in one.get("handed", ())}
    right = {(paper[:10], page) for paper, page in _spots(question)}
    if not handed & right:
        towns = [one for one in diary if one["step"] == "understood"]
        wanted = [name.lower() for name in (question.get("town"), question.get("state")) if name]
        return "place" if towns and wanted and str(towns[-1].get("place", "")).partition(",")[0].lower() not in wanted else "search"
    proof = _plain(question.get("proof_words", ""))
    if proof and not any(proof in _plain(one.get("sources", "")) for one in reads):
        return "cut"
    if any(point["dropped"] and all(says(f"{point['text']} {point['words']}", wanted) for wanted in question.get("must_say", ())) for one in diary if one["step"] == "second look" for point in one["points"]):
        return "look"
    if any(one.get("wrong") and _tried(one["raw"], question) for one in reads):
        return "check"
    if mark["status"] == "ask":
        return "asked_back"
    return "overlooked" if mark["status"] == "not_found" else "reading"


def causes(questions: Sequence[Mapping[str, Any]], marks: Mapping[str, Mapping[str, Any]], steps: Mapping[str, Sequence[Mapping[str, Any]]]) -> dict[str, str]:
    """For every answerable question with one passage as its proof that was not answered right."""
    wrong = [one for one in questions if one["kind"] not in TRAPS and one["id"] in marks and one["id"] in steps and not marks[one["id"]].get("good", True)]
    return {one["id"]: cause(one, marks[one["id"]], steps[one["id"]]) for one in wrong}


def _rows(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text("utf-8").splitlines() if line.strip()]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("exam", type=Path)
    parser.add_argument("answers", type=Path)
    parser.add_argument("steps", type=Path, nargs="?")
    parser.add_argument("--show", action="store_true", help="also the number of each question (practice only)")
    args = parser.parse_args()
    questions = _rows(args.exam)
    marks = {row["mark"]["id"]: row["mark"] for row in _rows(args.answers)}
    found = causes(questions, marks, {row["id"]: row["diary"] for row in _rows(args.steps or args.answers.with_suffix(".steps"))})
    asked = sum(one["kind"] not in TRAPS for one in questions)
    counted = Counter(found.values())
    for name in NAMES:
        print(f"{name:12} {counted[name]:4}  {100 * counted[name] / max(1, asked):5.1f} in 100")
    if args.show:
        for number, name in found.items():
            print(number, name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
