"""What a passage points at, and where that stands. All rules here are made up."""

import pytest

from forge_memory.read.anchors import Piece, anchors_of
from forge_memory.read.labels import Label
from forge_memory.read.refers import pointers, targets


def piece(n, body, kind="clause", key=None, heading="", title=""):
    return Piece(n, n, kind, key, heading, body, n, title)


PAPER = [
    piece(1, "CONTENTS\nTable 1: a\nTable 2: b\nTable 3: c\nTable 4: d\nTable 7: e\nAnnexure I\nAnnexure II"),
    piece(2, "12. Setbacks\nThe front setback shall be as per Table 7.", key="12", heading="12. Setbacks"),
    piece(3, "Table 7: Front setback\n| Plot | Setback |\n| 100 | 2 |", "table", "12"),
    piece(4, "\n| 200 | 3 |", "table", "12"),
    piece(5, "13. Parking subject to rule 12(3) and the form in Annexure II. Fees as in section 40.", key="13", heading="13. Parking"),
    piece(6, "Table 8 Stairs", key="14"), piece(7, "\n| a | b |", "table"),
    piece(8, "Owner:", heading="ANNEXURE-II"), piece(9, "12. Name of the owner", key="12", heading="ANNEXURE-II > 12. Name"),
]


@pytest.fixture(scope="module")
def there():
    return anchors_of(PAPER)


def test_a_table_is_found_with_all_its_parts_and_not_in_the_contents(there):
    assert [p.pieces for p in there.find(Label("table", "7"))] == [(3, 4)]


def test_a_title_in_the_text_above_belongs_to_the_table_below(there):
    assert [p.pieces for p in there.find(Label("table", "8"))] == [(7,)]


def test_a_rule_number_inside_an_annexure_is_another_thing(there):
    assert [p.pieces for p in there.find(Label("clause", "12.3"))] == [(2,)], "rule 12(3) has no piece of its own, so rule 12 comes"
    assert there.find(Label("annexure", "2"))[0].pieces == (8, 9)


def test_an_appendix_may_be_called_annexure(there):
    assert there.find(Label("appendix", "2"))[0].pieces == (8, 9)


def test_pointers_of_a_clause():
    found = {str(p.label): p.law for p in pointers(PAPER[4])}
    assert found == {"clause 12.3": "", "annexure 2": "", "clause 40": "the Act"}
    assert {str(p.label): p.law for p in pointers(PAPER[4], own_act=True)}["clause 40"] == ""


def test_a_number_that_stands_twice_keeps_both_nearest_first():
    twice = [piece(1, "Table 7: old\n| 1 |", "table"), piece(2, "text"), piece(3, "text"), piece(4, "see Table 7"), piece(5, "Table 7: new\n| 2 |", "table")]
    assert [p.pieces for p in targets(twice[3], Label("table", "7"), anchors_of(twice))] == [(5,), (1,)]


@pytest.mark.parametrize(("text", "law"), [
    ("under rule 5 of these rules", ""), ("as per rule 33 of the Sample Fire Operations Rules, 2006", "Sample Fire Operations Rules, 2006"),
    ("as given in Table 9 of the National Building Code", "National Building Code"), ("under clause 4 of IS 1893", "a national standard"),
    ("in accordance with rule 12 of the said Rules", "")])
def test_whose_rule_it_is(text, law):
    assert [p.law for p in pointers(piece(1, text))] == [law]


def test_a_change_points_into_its_main_rule_and_what_it_alters_is_no_pointer():
    found = pointers(piece(1, "In rule 12, as per Table 7 of the principal rules. In Table 9 the words shall be substituted."), change=True)
    assert [(str(p.label), p.law) for p in found] == [("table 7", "the main rule")]


def test_a_title_or_a_plain_number_is_no_pointer():
    assert not pointers(piece(1, "Table 7: Front setback")) and not pointers(piece(1, "sub-rule (1) and rule 12 is long. In the form of a grill."))


def test_hindi_pointers():
    assert {str(p.label) for p in pointers(piece(1, "नियम-12 के अनुसार तथा परिशिष्ट-3 में दी गई तालिका 5 देखें"))} == {"clause 12", "appendix 3", "table 5"}


def test_the_list_of_contents_gives_a_lost_number_back():
    rows = "\n".join(f"| {n}. {title} {n + 11} |" for n, title in enumerate(("Short title", "Definitions", "Fees to be paid", "Setbacks", "Lifts and stairs", "High rise buildings", "Water supply"), 1))
    pieces = [Piece(1, 1, "table", None, "", rows, 1), Piece(2, 2, "clause", "5", "5. Lifts and stairs", "5. Lifts and stairs.- One lift.", 2),
              Piece(3, 3, "clause", "5", "5. Lifts and stairs", "High Rise Buildings.\u2014 (1) Areas set apart. High rise buildings need care.", 3), Piece(4, 4, "clause", "5", "", "The water supply is good.", 3)]
    there = anchors_of(pieces)
    assert [p.pieces for p in there.find(Label("clause", "6"))] == [(3,)] and there.find(Label("clause", "7")) == []


def test_a_lost_number_between_two_known_ones():
    pieces = [Piece(1, 1, "clause", "38", "", "38. Terminals.", 1), Piece(2, 2, "clause", "38", "", "High rise. Areas set apart.", 1), Piece(3, 3, "clause", "40", "", "40. Parks.", 2), Piece(4, 4, "clause", "60", "", "60. End.", 2)]
    there = anchors_of(pieces)
    assert [p.pieces for p in there.find(Label("clause", "39"))] == [(2,)] and there.find(Label("clause", "50")) == []


@pytest.mark.parametrize(("heading", "inside"), [("Form No.-____", True), ("FORM'P'", True), ("ANNEXURE A [see rule 9]", True), ("परिशिष्ट-'क' [नियम 9 देखिये]", True), ("CHAPTER II", False), ("ANNEXURE to the notification", False)])
def test_a_line_of_a_form_is_never_the_rule_of_that_number(heading, inside):
    there = anchors_of([piece(1, "The owner applies in writing."), piece(2, "7. NOC from the fire officer: Yes/No", key="7", heading=f"{heading} > 7. NOC")])
    assert [place.inside for place in there.find(Label("clause", "7"))] == [inside]


def test_a_list_in_the_middle_does_not_take_the_place_of_the_rules():
    """The reader lost the numbers of the first rules; "1. 2. 3." inside a later chapter are uses, not rules 1 to 3."""
    rules = [piece(n, f"{n}. Rule text.", key=str(n), heading=f"{n}. Rule") for n in range(10, 30)]
    uses = [piece(40 + n, f"{n}. For some use.", key=str(n), heading=f"CHAPTER IV > {n}. For some use") for n in (1, 2, 3)]
    there = anchors_of([*rules, *uses, *(piece(20 + n, f"{n}. Rule text.", key=str(n), heading=f"{n}. Rule") for n in range(30, 50))])
    assert [place.inside for place in there.find(Label("clause", "2"))] == [True] and [place.inside for place in there.find(Label("clause", "12"))] == [False]


def test_a_line_of_the_contents_is_not_the_schedule():
    there = anchors_of([piece(1, "| Sl | Part | Page |\n| 50. | First Schedule: Forms | 29 |", kind="table"), *(piece(n, f"{n}. Rule text.", key=str(n), heading=f"{n}. Rule") for n in range(2, 9)),
                        piece(20, "FIRST SCHEDULE\nFees for the use of the hall.")])
    assert [place.pieces for place in there.find(Label("schedule", "1"))] == [(20,)]


def test_words_under_a_rule_are_not_that_rule():
    there = anchors_of([*(piece(n, f"{n}. Rule text.", key=str(n), heading=f"{n}. Rule") for n in range(1, 9)), piece(9, "नियम 37 के अधीन जारी प्रमाणपत्र निलंबित समझा जाएगा।", key="37")])
    assert there.find(Label("clause", "37")) == []
