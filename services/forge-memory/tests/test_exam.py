"""The marking must be strict in both directions: a right answer in other words counts, a wrong figure never does."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.exam.score import Given, Proof, mark, passage_right, says, summary  # noqa: E402


def question(kind="answer", **more):
    base = dict(id="q1", state="S", town="T", lang="en", kind=kind, question="?", papers=["abc"], pages=[12], clause="22(i)", must_say=["1.2 m"],
                must_not_say=["0.9 m"], answer="", proof_words="above 130 sq.m : 1.2m", table=True, missing="")
    return {**base, **more}


@pytest.mark.parametrize("wanted, text", [
    ("1.2 m", "at least 1.20 metres at the back"), ("1.2 m", "1.2m"), ("5 years", "up to five years"), ("75 sq", "one for 75 sq m"),
    ("3 m|three metres", "three metres"), ("20%", "20 per cent"), ("2.5", "FAR is 2.50"), ("yes", "Yes, it is allowed"), ("1.5 m", "1.5 मीटर"),
    ("12 m", "12 मी"), ("architect", "a registered architect must sign"), ("fire", "Fire NOC is needed"),
])
def test_right_words_count_in_any_form(wanted, text):
    assert says(text, wanted)


@pytest.mark.parametrize("wanted, text", [("1.2 m", "11.2 m"), ("5 years", "15 years"), ("3 m", "3.5 m"), ("2.5", "12.5"), ("1.2 m", "about a metre"), ("no", "north side")])
def test_other_figures_do_not_count(wanted, text):
    assert not says(text, wanted)


def test_a_right_answer_with_the_right_page():
    got = mark(question(), Given("answered", "The rear setback is 1.2 m.", [Proof("abcdef", (12,), "Plots above 130 sq.m : 1.2m", "22")]))
    assert got.good and got.proof_right and not got.dangerous


def test_a_wrong_figure_is_dangerous():
    got = mark(question(), Given("answered", "The rear setback is 0.9 m.", [Proof("abcdef", (12,), "", None)]))
    assert not got.good and got.dangerous


def test_naming_the_wrong_row_next_to_the_right_one_is_not_good():
    got = mark(question(), Given("answered", "1.2 m, or 0.9 m for small plots", [Proof("abcdef", (12,), "", None)]))
    assert not got.good and not got.dangerous and got.unsure


def test_a_missing_answer_is_neither_good_nor_dangerous():
    got = mark(question(), Given("not_found", "", []))
    assert not got.good and not got.dangerous


def test_a_trap_must_be_refused():
    trap = question("not_there", must_say=[], must_not_say=[], papers=[], pages=[])
    assert mark(trap, Given("not_found", "", [])).good
    assert mark(trap, Given("answered", "It is 3 m.", [])).dangerous


def test_asking_back_is_right_only_when_a_detail_is_missing():
    ask = question("ask_back", must_say=[], must_not_say=[], missing="plot size")
    assert mark(ask, Given("ask", "Which plot size?", [])).good
    assert not mark(ask, Given("answered", "1.2 m", [])).good
    assert mark(question(), Given("ask", "Which plot size?", [])).good is False


def test_an_answer_that_lists_the_cases_is_fine_for_a_missing_detail():
    ask = question("ask_back", must_say=[], must_not_say=[], missing="plot size")
    assert mark(ask, Given("answered", "0.9 m up to 130 sq m; 1.2 m above", [Proof("abc", (12,), "a", None), Proof("abc", (12,), "b", None)])).unsure


def test_a_passage_is_right_by_page_or_by_its_words():
    assert passage_right(question(), Proof("abcdef", (11, 12), "", None))
    assert passage_right(question(), Proof("other copy", (3,), "Plots area above 130.00 sq.m : 1.2 m rear", None))
    assert not passage_right(question(), Proof("other", (3,), "Plots area above 130.00 sq.m : 0.9 m rear", None))
    assert not passage_right(question(), Proof("abcdef", (40,), "nothing", None))


def test_the_summary_counts_by_kind_and_language():
    q1, q2 = question(), question("not_there", id="q2", lang="hi", must_say=[])
    marks = [mark(q1, Given("answered", "1.2 m", [Proof("abc", (12,), "", None)])), mark(q2, Given("answered", "4 m", []))]
    got = summary(marks)
    assert got["all"]["good"] == 1 and got["all"]["dangerous"] == 1 and got["kind:not_there"]["n"] == 1 and got["lang:hi"]["good"] == 0
