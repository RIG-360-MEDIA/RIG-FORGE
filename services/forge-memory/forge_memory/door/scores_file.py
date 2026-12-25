"""Write the file of the states page from exam and check results (FORGE_STATES_FILE).

    python -m forge_memory.door.scores_file --out states.json [--rows results.json ...] [--exam questions.jsonl marks.jsonl ...]

--rows: files of rows {"state", "asked", "right", "wrong", "date"} (a JSON list, or one row on each line).
--exam: the questions of an exam and the marks its run wrote; the day is the day the marks were written.
For each state the newest day counts, and the rows of that day are added. A practice run is not a result. A state
without numbers is left out and stays "not tested yet". Gaps already written in the file stay.
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Iterable, Mapping, Sequence
from datetime import date, datetime
from pathlib import Path
from typing import Any


def _rows(file: Path) -> list[Any]:
    text = file.read_text("utf-8").strip()
    if text.startswith("["):
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def of_exam(questions: Path, marks: Path) -> list[dict[str, Any]]:
    states = {one["id"]: str(one.get("state", "")) for one in _rows(questions)}
    day = datetime.fromtimestamp(marks.stat().st_mtime).date().isoformat()
    rows = []
    for line in _rows(marks):
        mark = line["mark"]
        state = states.get(mark["id"], "").rpartition(",")[2].strip()  # "Town, State" or "State"
        if state:
            hard = "full" in mark
            rows.append({"state": state, "asked": 1, "right": int(bool(mark["full" if hard else "good"])), "wrong": int(bool(mark["wrong" if hard else "dangerous"])), "date": day})
    return rows


def scores(rows: Iterable[Mapping[str, Any]], before: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {name: {"gaps": one["gaps"]} for name, one in before.items() if isinstance(one, dict) and one.get("gaps")}
    newest: dict[str, str] = {}
    counted: dict[str, list[int]] = {}
    for row in rows:
        if row.get("practice"):
            continue
        state, day = str(row["state"]).strip(), date.fromisoformat(str(row["date"])[:10]).isoformat()
        asked, right, wrong = int(row["asked"]), int(row["right"]), int(row["wrong"])
        if not state or asked < 1 or not 0 <= right <= asked or not 0 <= wrong <= asked:
            raise ValueError(f"these numbers can not be: {state or 'no state'}")
        if day > newest.get(state, ""):
            newest[state], counted[state] = day, [0, 0, 0]
        if day == newest[state]:
            counted[state] = [had + more for had, more in zip(counted[state], (asked, right, wrong))]
    for state, (asked, right, wrong) in counted.items():
        out[state] = {**out.get(state, {}), "asked": asked, "right": right, "dangerous": wrong, "when": newest[state]}
    return out


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="forge_memory.door.scores_file")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--rows", type=Path, nargs="*", default=[])
    parser.add_argument("--exam", type=Path, nargs=2, action="append", default=[], metavar=("QUESTIONS", "MARKS"))
    args = parser.parse_args(argv)
    rows = [row for file in args.rows for row in _rows(file)] + [row for questions, marks in args.exam for row in of_exam(questions, marks)]
    before = json.loads(args.out.read_text("utf-8")) if args.out.exists() else {}
    out = scores(rows, before)
    args.out.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", "utf-8")
    print(f"written: {sum('asked' in one for one in out.values())} states with numbers")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
