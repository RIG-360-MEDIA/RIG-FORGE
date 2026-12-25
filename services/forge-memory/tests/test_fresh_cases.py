"""Made-up cases that were written by somebody who had not seen the code. The shares here are finish lines: they may rise, never fall."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.beside import forbids, stand_by
from forge_memory.answer.check import check
from forge_memory.answer.fits import case_of
from forge_memory.search.found import Hit

CASES = Path(__file__).parent / "cases"


def rows(name):
    return [json.loads(line) for line in (CASES / name).read_text("utf-8").splitlines() if line.strip()]


def page(case, kind="clause"):
    return Hit(1, "f1", 4, [], "Sample Building Rules", date(2020, 3, 5), case["heading"], "5", case.get("kind", kind), case["body"], "text", "latest", "", None, False, lead=case.get("lead", ""))


def outcome(case):
    good, wrong = check([{"source": 1, "words": case["words"], "text": case["text"]}], [page(case)], case["question"])
    return "refused" if wrong else "condition" if good[0].only_if or good[0].undecided else "passes"


def test_rules_for_another_case_do_not_carry_an_answer():
    out = [outcome(case) for case in rows("fits.jsonl") if case["verdict"] == "other"]
    assert len(out) == 36 and out.count("passes") <= 1 and out.count("refused") >= 35


def test_rules_for_this_case_go_through():
    out = [outcome(case) for case in rows("fits.jsonl") if case["verdict"] == "same"]
    assert len(out) == 36 and out.count("refused") == 0 and out.count("condition") <= 1


def test_a_condition_nobody_spoke_of_is_seen():
    out = [outcome(case) for case in rows("fits.jsonl") if case["verdict"] == "unsaid"]
    assert len(out) == 18 and out.count("condition") >= 17


@pytest.mark.parametrize("name", ["beside.jsonl", "beside2.jsonl", "beside3.jsonl"])
def test_provisos_exceptions_and_bans_come_along(name):
    """Finish line: 47 of 50 complete, and no ban left out."""
    complete = 0
    for case in rows(name):
        told = " ".join(line for line, _ in stand_by(case["main"], page(case), case_of(case["question"]), "", case["question"]))
        left = [line for line in case["must"] if " ".join(line.split()) not in told]
        assert not any(forbids(line) for line in left), left
        complete += not left
    assert complete >= 47
