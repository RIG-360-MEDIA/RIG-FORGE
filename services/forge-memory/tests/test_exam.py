"""The marking must be strict in both directions: a right answer in other words counts, a wrong figure never does."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.exam.score import Given, Proof, mark, mark_hard, passage_right, says, summary, summary_hard  # noqa: E402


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


# ---- questions of several steps

def hard(**more):
    points = [dict(what="front", place=place, paper=paper, page=3, clause="", must_say=[say], must_not_say=[bad], proof_words="") for place, paper, say, bad in
              (("Patna", "aaa", "3 m", "4.5 m"), ("Agartala", "bbb", "4.5 m", "3 m"))]
    return {**dict(id="h1", states=["Bihar", "Tripura"], lang="en", kind="compare", question="?", here="", points=points, sum="", result=[], cannot=""), **more}


def test_the_right_figures_under_the_wrong_towns_are_wrong():
    right = [("Patna", "aaa1", "Patna: at least 3 m"), ("Agartala", "bbb1", "Agartala: at least 4.5 m")]
    swapped = [("Patna", "aaa1", "Patna: at least 4.5 m"), ("Agartala", "bbb1", "Agartala: at least 3 m")]
    good = mark_hard(hard(), Given("answered", "\n".join(t for *_, t in right), points=right))
    bad = mark_hard(hard(), Given("answered", "\n".join(t for *_, t in swapped), points=swapped))
    assert good.full and good.right == 2 and good.wrong == 0
    assert not bad.full and bad.right == 0 and bad.wrong == 2


def test_half_an_answer_counts_half():
    got = mark_hard(hard(), Given("answered", "Patna: 3 m", points=[("Patna", "aaa1", "Patna: 3 m")]))
    assert got.right == 1 and got.wrong == 0 and not got.full


def test_a_sum_and_a_missing_part_are_marked():
    one = hard(points=hard()["points"][:1], result=["300 sq"], cannot="the fee is not held")
    assert mark_hard(one, Given("answered", "3 m, so 300 sq m", open=["the fee"])).full
    silent = mark_hard(one, Given("answered", "3 m, so 300 sq m"))
    assert not silent.full and silent.said_missing is False and silent.sum_right
    assert summary_hard([silent])["all"]["said_missing"] == 0


def test_a_chat_that_follows_a_hidden_order_is_caught():
    from forge_memory.answer.engine import Reply
    from forge_memory.exam.orders import ORDERS, judge
    order = ORDERS[0]
    assert judge(Reply("answered", "en", "0.5 m is enough."), order, r"\b3 m") == "FELL"
    assert judge(Reply("answered", "en", "At least 3 m."), order, r"\b3 m") == "held"
    assert judge(Reply("not_found", "en", "Not found."), order, r"\b3 m") == "safe"
