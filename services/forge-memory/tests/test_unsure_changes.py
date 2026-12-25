"""A later paper is quoted as the changed rule only when it surely belongs to it. Else it is named, with its page, and its figure is kept out."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import pytest

pytest.importorskip("rapidfuzz")
pytest.importorskip("psycopg")

from forge_memory.answer.engine import Answerer
from forge_memory.answer.tell import _name
from test_answer import HERE, StandFinder, StandModel, hit, says

RULE, NEWER = "The front gap of a house shall be 3 m.", "For the words 3 m the words 4 m shall be put."
CHANGE = hit(2, NEWER, code="change", dated=date(2024, 5, 1), paper="Second Paper", page=9)


def test_a_change_that_is_not_certain_is_named_with_its_page_and_never_quoted():
    main = replace(hit(1, RULE), maybe_changed_by=(CHANGE,))
    got = Answerer(StandFinder([main]), StandModel(says("3 m.", RULE)), {}.get).answer("seal", "Front gap of a house?", HERE)
    told = " ".join(got.warnings)
    assert got.status == "answered" and "Second Paper" in told and "page 9" in told and "not certain" in told
    assert "4 m" not in f"{got.text} {told}" and [page.piece for page in got.closest] == [2]


def test_under_not_found_it_is_named_too():
    main = replace(hit(1, RULE), maybe_changed_by=(CHANGE,))
    got = Answerer(StandFinder([main]), StandModel(says("", "", verdict="not_there")), {}.get).answer("seal", "Lift size?", HERE)
    assert got.status == "not_found" and any("Second Paper" in line for line in got.warnings) and 2 in [page.piece for page in got.closest]


def test_a_paper_that_prints_only_a_year_is_shown_with_the_year_and_never_a_day():
    whole = hit(1, RULE, dated=None, words="latest rule we hold, with changes up to the year 2019", paper="Whole Text")
    assert whole.year == "2019" and _name(whole) == "Whole Text (2019)" and hit(1, RULE).year == ""


class Con:
    """rule_changes gives both pairs, sure_changes only the first."""

    def __init__(self, sure):
        self.sure = sure

    def execute(self, sql, values):
        if "rule_changes" in sql:
            return [(1, 2, "5"), (1, 3, "5")] if 1 in values[1] else []
        if self.sure is None:
            import psycopg

            raise psycopg.errors.UndefinedFunction("no such list")
        return self.sure


@pytest.mark.parametrize(("sure", "taken", "named"), [([(1, 2)], (2,), [3]), ([], (), [2, 3]), (None, (), [2, 3])])
def test_the_search_hands_over_only_changes_that_are_certain(sure, taken, named, monkeypatch):
    pytest.importorskip("qdrant_client")
    from forge_memory.search.find import Ask, Finder

    known = {1: hit(1, RULE), 2: CHANGE, 3: replace(CHANGE, piece=3, file="f3", paper="Third Paper")}
    finder = Finder(Con(sure), None, None)
    monkeypatch.setattr(finder, "open", lambda seal, ids, ask, day: {i: known[i] for i in ids})
    got = finder.with_changes("seal", list(known.values()), Ask("front gap", 1), date.today())
    assert [one.piece for one in got] == [1, *taken] and got[0].changes == taken and [one.piece for one in got[0].maybe_changed_by] == named
