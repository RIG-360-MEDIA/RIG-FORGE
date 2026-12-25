"""A bigha is not the same size everywhere."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.engine import Answerer
from forge_memory.answer.place import Place
from forge_memory.answer.regions import land_said
from test_answer import StandFinder, StandModel, hit, says


@pytest.mark.parametrize("said, state, size", [
    ("1 kanal plot", "Punjab", 505.86), ("10 marla ka ghar", "Haryana", 252.93), ("1 kanal 5 marla plot", "Chandigarh", 632.32), ("ek kanal ka plot", "Himachal Pradesh", 505.86),
    ("मेरा 2 बीघा का प्लॉट", "Assam", 2675.61), ("3 katha land", "Assam", 802.68), ("3 cottah land", "West Bengal", 200.67), ("aadha bigha zameen", "West Bengal", 668.9),
    ("5 cents of land", "Kerala", 202.34), ("10 guntha", "Maharashtra", 1011.71), ("2 grounds", "Tamil Nadu", 445.93), ("4 decimal jomi", "West Bengal", 161.87),
    ("2 bigha plot", "Uttar Pradesh", None), ("5 kattha zameen", "Bihar", None), ("4 biswa", "Rajasthan", None), ("8 marla", "Kerala", None)])
def test_each_state_has_its_own_size_or_none(said, state, size):
    assert land_said(said, Place(1, state)).square_metres == size
    assert land_said(said, Place(1, "Some Town", state=state)).square_metres == size


@pytest.mark.parametrize("said, state", [("33 per cent of the plot", "Kerala"), ("ground floor and 2 ground floors", "Tamil Nadu"), ("2 grounds for refusal", "Punjab"), ("10 marla plot, 250 sq m", "Punjab"),
                                         ("one plot of 5 marla and one of 8 marla", "Punjab"), ("a plot of 200 gaj", "Punjab")])
def test_what_is_no_land_measure_or_is_said_in_metres_is_left_alone(said, state):
    assert land_said(said, Place(1, state)) is None


TABLE = "| Plot area (sq.m) | Front (m) |\n|---|---|\n| 200 to 300 | 2.5 |\n| 300 to 600 | 3.0 |"


def test_the_row_for_the_size_of_the_state_is_right_and_the_size_is_told():
    here = Place(7, "Punjab")
    ask = lambda row, m: Answerer(StandFinder([hit(1, TABLE, kind="table")]), StandModel(says(f"{m} m in front.", row)), {}.get).answer("seal", "Front gap for my 10 marla plot?", here)  # noqa: E731
    right, wrong = ask("| 200 to 300 | 2.5 |", "2.5"), ask("| 300 to 600 | 3.0 |", "3.0")
    assert right.status == "answered" and any("252.93 sq m" in line for line in right.warnings) and wrong.status == "not_found"


def test_a_measure_without_a_fixed_size_is_asked_for():
    got = Answerer(StandFinder([hit(1, "The front gap is 3 m.")]), StandModel(says("3 m.", "The front gap is 3 m.")), {}.get).answer("seal", "Front gap for my 2 bigha plot?", Place(7, "Uttar Pradesh"))
    assert any("not the same size everywhere" in line for line in got.warnings)
