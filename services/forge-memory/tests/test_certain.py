"""Certain ties and "may belong to". All papers here are made up."""

from datetime import date

import pytest

from forge_memory.read.anchors import Anchors, Place
from forge_memory.read.certain import cites_parent, in_the_named_part, is_certain, number_stands, own_marks, starts_again
from forge_memory.read.labels import Label

DAY = date(2017, 3, 28)


@pytest.mark.parametrize(("text", "numbers", "right"), [
    ("In the Rules issued in G.O.Ms.No.119, MA & UD, dated 28-03-2017 the following", ["G.O.Ms.No.119"], "number"),
    ("In the Rules issued on 28-03-2017 the following", ["G.O.Ms.No.119"], "date"),
    ("notified vide No. 17/17/01-5HG2/7656-60", ["17/17/01-5HG2/7656-60"], "number"),
    ("notified vide No. 17/17/01 5HG2/7656 - 60 of the department", ["17/17/01-5HG2/7656-60"], "number"),
    ("on page 119 the width is 1190", ["G.O.Ms.No.119"], ""),
    ("notification No. 1195 of the department", ["119"], ""),
    ("the Sample Rules, 2017 are amended", ["G.O.Ms.No.119"], ""),
    ("the rules of the 28th March, 2017", [], "date"),
])
def test_the_parent_is_named_by_number_or_day(text, numbers, right):
    assert cites_parent(text, numbers, [DAY]) == right


def test_the_papers_own_day_is_no_proof_of_its_parent():
    assert cites_parent("Dated 28-03-2017", [], [DAY], own=DAY) == ""


@pytest.mark.parametrize(("cited", "spot", "right"), [("number", "words", True), ("date", "number", True), ("", "words", False), ("number", "missing", False), ("number", "behind", False)])
def test_certain_needs_parent_and_spot(cited, spot, right):
    assert is_certain(cited, spot) is right


def test_the_numbers_a_rule_cites_are_not_its_own():
    pages = {1: "NOTIFICATION\nNo. 45/2017/B-2 Dated: 28-03-2017\nRead the following: No. 99/2001/X-7 dated 01-02-2001"}
    assert own_marks(pages, [DAY]) == ({"45/2017/B-2"}, {DAY})


@pytest.mark.parametrize(("said", "heading", "right"), [
    ("in Chapter-II, in sub-clause (3) of clause 7", "PART 4 > 7. QUALITY CONTROL", False), ("in Chapter-II, in clause 7", "CHAPTER II > 7. Height", True),
    ("in the ANNEXURE-XXII in TABLE-1", "ZONING > Table 1", False), ("in Appendix XXII, Table 1", "ANNEXURE 22 > Table 1", True), ("in rule 7", "CHAPTER IV > 7. Height", True)])
def test_a_named_chapter_must_be_the_one_found(said, heading, right):
    assert in_the_named_part(said, Label("clause", "7"), heading) is right


def test_a_small_number_behind_the_high_ones_is_no_rule():
    there = Anchors({Label("clause", str(n)): [Place((n,), n, 1)] for n in (*range(5, 24), 40)} | {Label("clause", "2"): [Place((99,), 99, 9)]})
    assert starts_again(there.at[Label("clause", "2")][0], Label("clause", "2"), there) and not starts_again(there.at[Label("clause", "9")][0], Label("clause", "9"), there)


def test_a_number_is_proven_only_when_its_figures_stand_clearly_on_the_page():
    assert number_stands("G.O.(P) No. 78/2019", {1: "issued under G. O. (P) No.78/2019/LSGD"}) and number_stands("Act 7 of 2012", {1: "SAMPLE ACT 07, 2012"})
    assert not number_stands("Act 14 of 2013", {1: "SAMPLE ACT 4 OF 2013"}) and not number_stands("S.O. 5701(E)", {1: "S.O. 5704(E)"})
    assert not number_stands("No. 4521/2017", {1: "No. 4521 (unclear)/2017"}) and not number_stands("No. 4521/2017", {1: "No. 4521/2017 (unclear)"})
    assert number_stands("No. 56", {1: "Order No. 56"}) and not number_stands("No. 56", {1: "within 56 days"}) and number_stands("एफ 3-98/2018", {1: "एफ ३-९८/२०१८"})
    assert not number_stands("No. 4521/2017", {n: "No. 4521/2017" if n == 5 else "x" for n in range(1, 12)}), "in the middle another paper is cited"


def test_a_doubtful_number_or_day_cites_nothing():
    days = {date(2017, 1, 5)}
    assert cites_parent("issued with No. 4521/2017", {"4521/2017"}, set()) == "number" and cites_parent("dated 05.01.2017", set(), days) == "date"
    assert cites_parent("issued with No. 4521/2017 (unclear)", {"4521/2017"}, set()) == "" and cites_parent("dated 05.01.2017 (unclear)", set(), days) == ""
