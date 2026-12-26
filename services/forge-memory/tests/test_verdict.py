"""One missed limit is enough: not passed."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from forge_memory.exam.count import counts_of  # noqa: E402
from forge_memory.exam.verdict import COUNTS, judge, lines_of, place_passed, within  # noqa: E402

GOOD = {"answerable": 150, "right": 135, "refused_wrongly": 10, "given": 140, "given_right": 135, "dangerous": 0, "proof_right": 128, "traps": 100, "traps_right": 90,
        "seconds": [20.0] * 95 + [110.0] * 5}


def split(counts, *names):
    """The whole in as many groups, the first one takes the rest."""
    part = {one: int(counts[one]) // len(names) for one in COUNTS}
    return {name: {one: int(counts[one]) - part[one] * (len(names) - 1) if name == names[0] else part[one] for one in COUNTS} for name in names}


def missed(**more: object) -> list[str]:
    counts = {**GOOD, **more}
    groups = {} if "places" in more else {"places": split(counts, "Sample State", "Other State"), "languages": split(counts, "en", "hi", "hinglish")}
    return [one.what for one in judge({**counts, **groups}) if not one.passed]


def test_exactly_on_the_limits_is_passed():
    assert missed() == []


@pytest.mark.parametrize(("change", "what"), [
    ({"right": 134}, "right answers"), ({"given": 144}, "given answers that are right"), ({"answerable": 149, "right": 135}, "enough questions"),
    ({"places": {}}, "results of every place"), ({"places": {}}, "English, Hindi and mixed typing apart"), ({"proof_right": 127}, "right page as proof"), ({"right": 120, "refused_wrongly": 23}, "refused or asked back although it is there"),
    ({"traps_right": 89}, "traps seen"), ({"dangerous": 1}, "dangerously wrong"), ({"traps": 99, "traps_right": 95}, "dangerously wrong"), ({"seconds": [31.0] * 10}, "time of the middle answer"),
    ({"seconds": [10.0] * 90 + [121.0] * 10}, "time of 95 in 100"), ({"seconds": []}, "time of the middle answer"), ({"traps": 0, "traps_right": 0}, "enough questions"),
])
def test_each_limit_counts(change, what):
    assert what in missed(**change)


def test_impossible_counts_are_refused():
    for change in ({"right": 151}, {"right": 140, "refused_wrongly": 11}, {"dangerous": -1}, {"dangerous": 6}, {"given_right": 141}, {"answerable": 0}, {"places": split(GOOD, "One")["One"] and {"One": {**split(GOOD, "One")["One"], "right": 134}}}):
        with pytest.raises(ValueError):
            judge({**GOOD, **change})


def test_the_share_of_times():
    assert within([1, 2, 3, 4], 0.5) == 2 and within([5], 0.95) == 5 and within(list(range(1, 101)), 0.95) == 95


def test_a_place_is_tested_by_its_own_questions():
    whole = {one: GOOD[one] for one in COUNTS}
    assert place_passed(whole) and not place_passed({**whole, "dangerous": 1}) and not place_passed({**whole, "right": 100})
    assert not place_passed({**{one: 0 for one in COUNTS}, "answerable": 5, "right": 5, "given": 5, "given_right": 5, "proof_right": 5}), "five questions prove nothing"
    lines = lines_of({**GOOD, "places": {"Sample State": whole}, "languages": split(GOOD, "en", "hi", "hinglish")})
    assert lines[0].startswith("Sample State: right 135 of 150") and lines[0].endswith("passed") and [line.split(":")[0] for line in lines[1:]] == ["English", "Hindi", "mixed typing"]


def one(n, kind="answer", status="answered", good=True, state="Sample State", lang="en", **more):
    return ({"id": n, "state": state, "lang": lang, "kind": kind}, {"id": n, "kind": kind, "status": status, "good": good, "dangerous": False, "unsure": False, "proof_right": good, "seconds": 3.0, **more})


def test_the_count_keeps_places_and_languages_apart():
    rows = [one("a"), one("b", status="ask", good=False, lang="hi"), one("c", "not_there", "answered", False, "Other State", "hinglish", dangerous=True), one("d", "ask_back", "ask"),
            one("e", good=False, unsure=True)]
    questions, marks = [row[0] for row in rows], [row[1] for row in rows]
    with pytest.raises(ValueError, match="waits for a reader"):
        counts_of(questions, marks)
    got = counts_of(questions, marks, {"e": {"id": "e", "good": True, "dangerous": False}})
    assert (got["answerable"], got["right"], got["refused_wrongly"], got["given"], got["given_right"], got["dangerous"], got["traps"], got["traps_right"]) == (3, 2, 1, 3, 2, 1, 2, 1)
    assert got["places"]["Other State"]["dangerous"] == 1 and got["languages"]["hi"]["refused_wrongly"] == 1
    assert judge(got) and lines_of(got)
    with pytest.raises(ValueError, match="no answer yet"):
        counts_of(questions, marks[:2])
