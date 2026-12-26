"""A later paper that only may change a rule is handed over right behind it, and the reader is told that it is not certain.
It was thrown out once: then the old figure was told in 12 of 27 practice questions about changed rules."""

from __future__ import annotations

import re
from dataclasses import replace
from datetime import date

import pytest

pytest.importorskip("rapidfuzz")
pytest.importorskip("psycopg")

from forge_memory.answer.engine import Answerer
from forge_memory.answer.sources import all_sources
from forge_memory.answer.tell import _name
from test_answer import HERE, StandFinder, StandModel, hit, says

RULE, NEWER = "The front gap of a house shall be 3 m.", "For the words 3 m the words 4 m shall be put."
CHANGE = hit(2, NEWER, code="change", dated=date(2024, 5, 1), paper="Second Paper", page=9)


def test_beside_an_old_rule_the_paper_that_may_change_it_is_named():
    main = replace(hit(1, RULE), maybe_changed_by=(CHANGE,), maybe_changes=(2,))
    got = Answerer(StandFinder([main]), StandModel(says("3 m.", RULE)), {}.get).answer("seal", "Front gap of a house?", HERE)
    told = " ".join(got.warnings)
    assert got.status == "answered" and "Second Paper" in told and "page 9" in told and "not certain" in told and [page.piece for page in got.closest] == [2]


def test_the_model_is_told_which_source_may_change_which():
    main, sure = replace(hit(1, RULE), maybe_changed_by=(CHANGE,), maybe_changes=(2,)), replace(hit(3, "The rear gap shall be 2 m."), changes=(4,))
    told = all_sources([main, CHANGE, sure, hit(4, "For 2 m put 1 m.", code="change")], {})
    told = {n: text for n, text in enumerate(re.split(r"^(?=\[\d\])", told, flags=re.M))}
    assert "MAY HAVE CHANGED THIS: COMPARE SOURCE 2;" in told[1] and "CHANGED LATER BY SOURCE 4" in told[3]
    assert "COMPARE" not in told[2] and "MAY HAVE" not in told[3]


def test_a_new_figure_from_a_paper_that_only_may_change_the_rule_is_told_with_both_pages():
    newer = replace(CHANGE, body="In rule 5 the front gap of a house shall be 4 m.")
    main = replace(hit(1, RULE), maybe_changed_by=(newer,), maybe_changes=(2,))
    got = Answerer(StandFinder([main, newer]), StandModel(says("4 m.", newer.body, source=2)), {}.get).answer("seal", "Front gap of a house?", HERE)
    told = " ".join(got.warnings)
    assert got.status == "answered" and "4 m" in got.text and "Compare both pages" in told and "Second Paper" in told and "page 9" in told


def test_a_certain_change_carries_no_such_doubt():
    newer = replace(CHANGE, body="In rule 5 the front gap of a house shall be 4 m.")
    got = Answerer(StandFinder([replace(hit(1, RULE), changes=(2,)), newer]), StandModel(says("4 m.", newer.body, source=2)), {}.get).answer("seal", "Front gap of a house?", HERE)
    assert "not certain" not in " ".join(got.warnings)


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
        if "printed_later" in sql:
            return []
        if self.sure is None:
            import psycopg

            raise psycopg.errors.UndefinedFunction("no such list")
        return self.sure


@pytest.mark.parametrize(("sure", "taken", "named"), [([(1, 2)], (2,), [3]), ([], (), [2, 3]), (None, (), [2, 3])])
def test_the_search_drops_no_later_paper_and_keeps_the_certain_ones_apart(sure, taken, named, monkeypatch):
    pytest.importorskip("qdrant_client")
    from forge_memory.search.find import Ask, Finder

    known = {1: hit(1, RULE), 2: CHANGE, 3: replace(CHANGE, piece=3, file="f3", paper="Third Paper")}
    finder = Finder(Con(sure), None, None)
    monkeypatch.setattr(finder, "open", lambda seal, ids, ask, day: {i: known[i] for i in ids})
    got = finder.with_changes("seal", list(known.values()), Ask("front gap", 1), date.today())
    assert sorted(one.piece for one in got) == [1, 2, 3] and got[0].changes == taken
    assert [one.piece for one in got[0].maybe_changed_by] == named and list(got[0].maybe_changes) == named


def test_a_later_paper_the_search_found_further_down_is_brought_behind_the_rule(monkeypatch):
    pytest.importorskip("qdrant_client")
    from forge_memory.search.find import Ask, Finder

    known = {1: hit(1, RULE), 5: hit(5, "Lifts."), 2: CHANGE, 3: replace(CHANGE, piece=3, file="f3")}
    finder = Finder(Con([]), None, None)
    monkeypatch.setattr(finder, "open", lambda seal, ids, ask, day: {i: known[i] for i in ids})
    got = finder.with_changes("seal", [known[1], known[5]], Ask("front gap", 1), date.today(), rank={1: 0, 5: 1, 2: 30, 3: 400})
    assert [one.piece for one in got] == [1, 2, 5]  # 3 stood too far down: it is only named


def test_a_later_paper_whose_place_nobody_found_is_named_all_the_same():
    lost = [replace(CHANGE, piece=n, file=f"lost{n}", paper=f"Lost Paper {n}", page=n) for n in (7, 8, 9)]
    main = replace(hit(1, RULE), unplaced=tuple(lost))
    got = Answerer(StandFinder([main]), StandModel(says("3 m.", RULE)), {}.get).answer("seal", "Front gap of a house?", HERE)
    told = [line for line in got.warnings if "could not find out which clause" in line]
    assert got.status == "answered" and len(told) == 1, "one sentence, not one for each paper"
    assert "Lost Paper 7" in told[0] and "Lost Paper 8" in told[0] and "Lost Paper 9" not in told[0] and "1 more" in told[0]
    assert [page.piece for page in got.closest] == [7, 8]


def test_under_not_found_the_paper_without_a_place_is_named_too():
    main = replace(hit(1, RULE), unplaced=(replace(CHANGE, file="lost"),))
    got = Answerer(StandFinder([main]), StandModel(says("", "", verdict="not_there")), {}.get).answer("seal", "Lift size?", HERE)
    assert got.status == "not_found" and any("could not find out which clause" in line for line in got.warnings)


def test_a_later_paper_that_says_the_rule_again_is_brought_wherever_the_search_put_it(monkeypatch):
    pytest.importorskip("qdrant_client")
    from forge_memory.search.find import Ask, Finder

    wells = hit(1, "6. Validity and extension.— The permit once issued shall be valid for three years and cannot be extended.")
    again = replace(CHANGE, piece=3, file="f3", body="(c) for sub-rule (6), the following shall be substituted, namely:- Validity and extension- The permit once issued exclusively for wells shall be valid for five years.")
    known = {1: wells, 2: CHANGE, 3: again}
    finder = Finder(Con([]), None, None)
    monkeypatch.setattr(finder, "open", lambda seal, ids, ask, day: {i: known[i] for i in ids})
    got = finder.with_changes("seal", [wells], Ask("how long does a permit for a well count", 1), date.today(), rank={1: 0, 2: 300, 3: 400})
    assert [one.piece for one in got] == [1, 3] and [one.piece for one in got[0].maybe_changed_by] == [3, 2]
