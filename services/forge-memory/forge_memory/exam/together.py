"""Do provisos, exceptions and bans come along with their rule? The made-up cases of tests/cases/beside*.jsonl, with the real model or without one.

    python -m forge_memory.exam.together tests/cases/beside.jsonl [more files …] [--without-model]

Finish line for each 50 cases: 47 complete and no ban left out."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any

from ..answer.beside import forbids
from ..answer.check import Part
from ..answer.companions import Companions
from ..answer.fits import case_of
from ..read.ask import Model, NoAnswer, OwnModel
from ..search.found import Hit


class Counted:
    """Without an answer of the model everything is told: that would look like a good result of the model, so it is counted."""

    def __init__(self, model: Model) -> None:
        self.model, self.name, self.away = model, model.name, 0

    def ask(self, *talk: Any, **more: Any) -> dict[str, Any]:
        try:
            return self.model.ask(*talk, **more)
        except NoAnswer:
            self.away += 1
            raise


def page_of(case: Mapping[str, Any]) -> Hit:
    return Hit(1, "f1", 4, [], "Sample Building Rules", date(2020, 3, 5), case["heading"], None, "clause", case["body"], "text", "latest", "", None, False)


def tried(cases: Sequence[Mapping[str, Any]], model: Model | None) -> dict[str, int]:
    out = dict.fromkeys(("cases", "complete", "bans_left_out", "lines", "lines_not_needed"), 0)
    for case in cases:
        rule = Part(case["main"], case["main"], page_of(case))
        parts, _ = Companions(model=model).with_them("", None, [rule], case_of(case["question"]), case["question"], "en")
        told = " ".join(words for part in parts for words, _ in part.beside)
        left = [line for line in case["must"] if " ".join(line.split()) not in told]
        out["cases"] += 1
        out["complete"] += not left
        out["bans_left_out"] += any(forbids(line) for line in left)
        out["lines"] += sum(len(part.beside) for part in parts)
        out["lines_not_needed"] += sum(" ".join(line.split()) in told for line in case["need_not"])
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--without-model", action="store_true")
    args = parser.parse_args()
    model, passed = None if args.without_model else Counted(OwnModel.from_env()), True
    for path in args.files:
        got = tried([json.loads(line) for line in path.read_text("utf-8").splitlines() if line.strip()], model)
        passed = passed and got["complete"] * 50 >= got["cases"] * 47 and not got["bans_left_out"]
        print(path.name, json.dumps(got), flush=True)
    if model and model.away:
        print(f"the model did not answer {model.away} times: these numbers do not count", flush=True)
        return 2
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
