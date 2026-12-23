"""Mark the passages another system found for the same exam, by the same rule: the right figures in the right words."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from .score import Proof, passage_right


def right_at(question: dict[str, Any], passages: list[Proof]) -> int | None:
    """Place of the first right passage, counted from 1."""
    return next((n for n, passage in enumerate(passages, 1) if passage_right(question, passage)), None)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exam", type=Path)
    parser.add_argument("rows", type=Path, help="one line per question: id and passages with paper, page and text")
    parser.add_argument("--only-with", help="count only questions that have this field")
    args = parser.parse_args()
    questions = {q["id"]: q for q in map(json.loads, args.exam.read_text("utf-8").splitlines())}
    places: dict[str, list[int | None]] = {}
    for row in map(json.loads, args.rows.read_text("utf-8").splitlines()):
        question = questions[row["id"]]
        if not question["proof_words"] or (args.only_with and not question.get(args.only_with)):
            continue
        found = [Proof(p.get("paper") or "", tuple(p.get("pages") or ([p["page"]] if p.get("page") else [])), p["text"], None) for p in row["passages"]]
        for name in ("all", f"kind:{question['kind']}", f"lang:{question['lang']}"):
            places.setdefault(name, []).append(right_at(question, found))
    for name, some in places.items():
        print(name, json.dumps({"n": len(some), "right_in_12": sum(p is not None and p <= 12 for p in some), "right_in_first": sum(p == 1 for p in some)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
