"""Fifty sums as architects ask for them, each worked out by hand beforehand. Finish line: all fifty right."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.agent import Agent
from forge_memory.answer.engine import Answerer
from forge_memory.answer.quick_sum import quick_sums
from forge_memory.answer.check import Part
from forge_memory.answer.sums import CannotSum, calculate
from test_answer import HERE, StandFinder, StandModel, hit, says

GIVEN = json.loads((Path(__file__).parent / "cases" / "sums.json").read_text("utf-8"))
NAMES = list(GIVEN["pages"])
PAGES = {n: hit(n, body, heading=heading, kind="table" if body.startswith("|") else "clause") for n, (heading, body) in enumerate(GIVEN["pages"].values(), 1)}


def call(row):
    inputs = [{**{k: one[k] for k in ("name", "value", "unit", "words")}, "source": NAMES.index(one["page"]) + 1 if one["page"] else 0} for one in row["inputs"]]
    return {"kind": row["kind"], "what": "Result", "formula": row["formula"], "unit": row["unit"], "inputs": inputs}


def test_there_are_fifty():
    assert len(GIVEN["sums"]) == 50


@pytest.mark.parametrize("row", GIVEN["sums"], ids=lambda row: f"{row['kind']}-{row['result']}")
def test_the_sum_is_right_and_shows_its_steps(row):
    line = calculate(call(row), PAGES.get, row["said"]).line
    line = re.sub(r" \((?:the assistant|the limit|the page)[^)]*\)$", "", line)
    assert re.split(r"[=≈] |: (?=yes$|no$)", line)[-1] == row["result"], line
    assert all(re.search(re.escape(f"{float(one['value'].replace(',', '')):g}"), line) for one in row["inputs"] if one["unit"] != "date"), line


PLOT = {"name": "plot", "value": "1000", "unit": "sqm", "source": 0, "words": ""}


def parts_of(*others):
    base = {"name": "base", "value": "1.75", "unit": "", "source": 1, "words": "The floor area ratio for residential plots shall be 1.75"}
    return {"kind": "floor_parts", "what": "Floor area", "formula": "", "unit": "", "inputs": [PLOT, base, *others]}


def test_every_part_of_the_floor_area_is_a_step_of_its_own():
    paid = {"name": "paid", "value": "0.5", "unit": "", "source": NAMES.index("paid") + 1, "words": GIVEN["pages"]["paid"][1]}
    line = calculate(parts_of(paid), PAGES.get, "plot of 1000 sq m").line
    assert line == "Floor area: base 1000 sqm × 1.75 = 1750 sqm; paid extra 1000 sqm × 0.5 = 500 sqm; together 2250 sqm (ratio 2.25) = 2250 sqm"


@pytest.mark.parametrize("other, why", [
    (None, "at least one extra"), ({"name": "paid", "value": "0.5", "unit": "", "source": 0, "words": ""}, "needs a source"),
    ({"name": "bonus", "value": "0.5", "unit": "", "source": 0, "words": ""}, "takes only"),
    ({"name": "green", "value": "10", "unit": "percent", "source": NAMES.index("park") + 1, "words": "Not less than 10 percent of the layout area shall be left as park"}, "does not speak of")])
def test_parts_without_a_rule_of_their_own_are_refused(other, why):
    with pytest.raises(CannotSum, match=why):
        calculate(parts_of(*([other] if other else [])), PAGES.get, "plot of 1000 sq m, bonus 0.5")


# ---- the quick way does the sum itself

RULE = "The floor area ratio for residential plots shall be 1.75."
PLAN = {"sums": [{"kind": "floor_area", "what": "Floor area", "formula": "", "unit": "", "inputs": [
    {"name": "plot", "value": "200", "unit": "sqm", "source": 0, "words": ""}, {"name": "ratio", "value": "1.75", "unit": "", "source": 1, "words": RULE}]}]}
WRONG = {"sums": [{**PLAN["sums"][0], "inputs": [{**PLAN["sums"][0]["inputs"][0], "value": "300"}, PLAN["sums"][0]["inputs"][1]]}]}


class SumModel(StandModel):
    def __init__(self, *plans, **more):
        super().__init__(says("The ratio is 1.75.", RULE), needs=["sum"], asks_rule=True, **more)
        self.plans = list(plans)

    def ask(self, system, question, form, *, longest=1500):
        if "sums" in form["properties"]:
            return self.plans.pop(0)
        assert "calls" not in form["properties"], "the second gear was started"
        return super().ask(system, question, form, longest=longest)


def test_a_simple_question_with_a_sum_is_answered_in_the_quick_way():
    model = SumModel(PLAN)
    got = Answerer(StandFinder([hit(1, RULE)]), model, {}.get, agent=Agent(model, None, {}.get, "")).answer("seal", "How much may I build on my 200 sq m plot?", HERE)
    assert got.status == "answered" and "Floor area: 200 sqm × 1.75 = 350 sqm" in got.text
    assert [part.source.kind for part in got.parts] == ["clause", "sum"] and got.parts[1].based_on[0].page == 4


def test_a_refused_plan_is_made_once_more_and_nothing_wrong_goes_out():
    rule = Part("The ratio is 1.75.", RULE, hit(1, RULE))
    assert quick_sums(SumModel(WRONG, PLAN), [rule], "How much?", "200 sq m plot")[0].text.endswith("= 350 sqm")
    assert quick_sums(SumModel(WRONG, WRONG), [rule], "How much?", "200 sq m plot") == []


def test_a_sum_counts_only_under_the_condition_of_its_rule():
    rule = Part("The ratio is 1.75.", RULE, hit(1, RULE), only_if=(("road", "road of 12 m or more"),))
    assert quick_sums(SumModel(PLAN), [rule], "How much?", "200 sq m plot")[0].only_if == rule.only_if
