"""One missed limit is enough: not passed."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from forge_memory.exam.verdict import judge, within  # noqa: E402

GOOD = {"answerable": 150, "right": 135, "refused_wrongly": 10, "dangerous": 0, "proof_right": 128, "traps": 100, "traps_right": 90, "seconds": [20.0] * 95 + [110.0] * 5}


def missed(**more: object) -> list[str]:
    return [one.what for one in judge({**GOOD, **more}) if not one.passed]


def test_exactly_on_the_limits_is_passed():
    assert missed() == []


@pytest.mark.parametrize(("change", "what"), [
    ({"right": 134}, "right answers"), ({"proof_right": 127}, "right page as proof"), ({"right": 120, "refused_wrongly": 23}, "refused or asked back although it is there"),
    ({"traps_right": 89}, "traps seen"), ({"dangerous": 1}, "dangerously wrong"), ({"seconds": [31.0] * 10}, "time of the middle answer"),
    ({"seconds": [10.0] * 90 + [121.0] * 10}, "time of 95 in 100"), ({"seconds": []}, "time of the middle answer"), ({"traps": 0, "traps_right": 0}, "enough questions"),
])
def test_each_limit_counts(change, what):
    assert what in missed(**change)


def test_impossible_counts_are_refused():
    for change in ({"right": 151}, {"right": 140, "refused_wrongly": 11}, {"dangerous": -1}, {"answerable": 0}):
        with pytest.raises(ValueError):
            judge({**GOOD, **change})


def test_the_share_of_times():
    assert within([1, 2, 3, 4], 0.5) == 2 and within([5], 0.95) == 5 and within(list(range(1, 101)), 0.95) == 95
