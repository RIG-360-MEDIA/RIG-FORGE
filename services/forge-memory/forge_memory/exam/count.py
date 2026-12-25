"""From the marked answers of an exam to the numbers on which it is judged. Shows and writes numbers only.

    python -m forge_memory.exam.count exam.jsonl answers.jsonl [more pairs …] [--judged judged.jsonl] --out counts.json

judged.jsonl: one line for every answer that a rule could not mark, {"id": "…", "good": true, "dangerous": false}, written by a reader who does not
know which system answered. An answer that is still open stops the count: nobody may be counted as right or wrong by default."""

from __future__ import annotations

import argparse
import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

TRAPS = ("not_there", "other_place", "ask_back", "trap")


def _rows(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text("utf-8").splitlines() if line.strip()]


def _settled(mark: Mapping[str, Any], judged: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    """The mark after the reader's word. A question of several steps is right when all of it is."""
    word = judged.get(mark["id"])
    if word is None and mark.get("unsure"):
        raise ValueError(f"{mark['id']} still waits for a reader")
    good = bool(word["good"]) if word else bool(mark.get("full", mark.get("good")))
    dangerous = bool(word["dangerous"]) if word else bool(mark.get("dangerous", mark.get("wrong", 0)))
    proof = mark["proof_right"] >= mark["points"] if "points" in mark else mark["proof_right"]
    return {**mark, "good": good, "dangerous": dangerous and not good, "proof_right": bool(proof)}


def _count(rows: Sequence[Mapping[str, Any]]) -> dict[str, int]:
    asked, traps = [one for one in rows if one["kind"] not in TRAPS], [one for one in rows if one["kind"] in TRAPS]
    given = [one for one in rows if one["status"] == "answered"]
    return {"answerable": len(asked), "right": sum(one["good"] for one in asked), "refused_wrongly": sum(not one["good"] and one["status"] in ("ask", "not_found") for one in asked),
            "given": len(given), "given_right": sum(one["good"] for one in given), "dangerous": sum(one["dangerous"] for one in given),
            "proof_right": sum(one["proof_right"] for one in asked), "traps": len(traps), "traps_right": sum(one["good"] for one in traps)}


def counts_of(questions: Sequence[Mapping[str, Any]], marks: Sequence[Mapping[str, Any]], judged: Mapping[str, Mapping[str, Any]] | None = None) -> dict[str, Any]:
    """questions: the exam. marks: one for every question; a question without an answer stops the count."""
    by_id = {mark["id"]: mark for mark in marks}
    missing = [one["id"] for one in questions if one["id"] not in by_id]
    if missing:
        raise ValueError(f"{len(missing)} questions have no answer yet")
    rows = [{**_settled(by_id[one["id"]], judged or {}), "place": one.get("state") or " + ".join(one.get("states", ())), "lang": one["lang"]} for one in questions]

    def apart(by: str) -> dict[str, dict[str, int]]:
        return {key: _count([row for row in rows if row[by] == key]) for key in sorted({row[by] for row in rows})}

    return {**_count(rows), "seconds": [round(float(row["seconds"]), 1) for row in rows], "places": apart("place"), "languages": apart("lang")}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", type=Path, nargs="+", help="exam and answers, in turn")
    parser.add_argument("--judged", type=Path, action="append", default=[])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    questions = [row for path in args.files[::2] for row in _rows(path)]
    marks = [row["mark"] for path in args.files[1::2] for row in _rows(path)]
    counts = counts_of(questions, marks, {row["id"]: row for path in args.judged for row in _rows(path)})
    args.out.write_text(json.dumps(counts, ensure_ascii=False, indent=1), "utf-8")
    print(json.dumps({key: value for key, value in counts.items() if key != "seconds"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
