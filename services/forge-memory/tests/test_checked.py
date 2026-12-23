"""A list from a second check becomes cards. It must be complete, and every card needs words that prove it."""

from __future__ import annotations

from datetime import date

import pytest

pytest.importorskip("psycopg")
pytest.importorskip("rapidfuzz")

from forge_memory.read.checked import card_of, in_order

ROW = {"id": "abc", "pages": [1, 9], "town": "", "name": "Sample Rules, 2026", "role": "main", "stage": "final", "dated": "2026-11-12", "starts": None, "number": "5",
       "proof": [{"page": 1, "words": "these rules are hereby made"}], "changes_clauses": [], "replaces": [{"name": "Sample Rules, 2014", "words": "are hereby repealed", "page": 9}],
       "left_out": []}


def test_a_checked_row_becomes_a_sure_card():
    card = card_of(ROW, {})
    assert card.agreed and card.dated == date(2026, 11, 12) and card.title == "Sample Rules, 2026" and card.replaces[0]["name"] == "Sample Rules, 2014"


def test_a_change_names_the_pages_where_it_speaks_of_a_clause():
    card = card_of({**ROW, "role": "change", "changes_clauses": ["13(3)", "99"], "pages": [1, 2]}, {1: "In rule 13, sub-rule (3)", 2: "nothing"})
    assert [(t["clause"], t["page"]) for t in card.touches] == [("13(3)", 1), ("99", 1), ("99", 2)] and "change of 2026-11-12" in card.title


def test_a_row_without_proof_or_with_a_gap_is_refused():
    with pytest.raises(ValueError, match="prove"):
        card_of({**ROW, "proof": []}, {})
    with pytest.raises(ValueError, match="leaves out"):
        card_of({k: v for k, v in ROW.items() if k != "stage"}, {})


def test_two_papers_on_one_page():
    first, second = card_of({**ROW, "pages": [1, 5]}, {}), card_of({**ROW, "pages": [5, 9]}, {})
    assert [(c.start, c.end) for c in in_order([second, first])] == [(1, 5), (6, 9)]
