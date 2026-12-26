"""What a changing paper alters. All papers here are made up."""

import pytest

from forge_memory.read.anchors import Piece
from forge_memory.read.ties import ties_of


def piece(n, body, kind="clause", heading=""):
    return Piece(n, n, kind, None, heading, body, n)


def said(*pieces, **more):
    return [(t.piece, str(t.label), t.action) for t in ties_of(pieces, **more)]


@pytest.mark.parametrize(("text", "label", "action"), [
    ("In the said Rules, in rule 12, for the figures \"3 m\", the figures \"4 m\" shall be substituted.", "clause 12", "replace"),
    ("4. Amendment of Rule 14: (i) Sub-rule (1) of Rule 14 of the Principal Rules shall be substituted with the following - \"(1) Every application made under Rule 13 shall be online.\"", "clause 14.1", "replace"),
    ("After regulation 29, the following shall be inserted, namely:- \"29A. Lifts as per rule 44.\"", "clause 29", "insert"),
    ("Clause 7.3 shall be omitted.", "clause 7.3", "delete"), ("Table 7 of the said rules shall be replaced as under:", "table 7", "replace"),
    ("In Annexure-II, serial number 4 shall be deleted.", "annexure 2", "delete"), ("नियम-3 के परन्तुक में शब्द प्रतिस्थापित किये जायेंगे।", "clause 3", "replace")])
def test_an_instruction_names_what_it_alters(text, label, action):
    assert (1, label, action) in said(piece(1, text))
    assert "clause 13" not in [x for _, x, _ in said(piece(1, text))] and "clause 44" not in [x for _, x, _ in said(piece(1, text))]


def test_the_power_behind_a_change_is_not_what_it_alters():
    text = "In exercise of the powers conferred by section 12 of the Sample Towns Act, 1973, the Governor hereby amends the Sample Rules, namely:"
    assert said(piece(1, text)) == []


def test_the_new_words_belong_to_the_instruction_before_them():
    got = said(piece(1, "In rule 12, the following table shall be substituted:"), piece(2, "| a | 1 |", "table"), piece(3, "Note: corner plots."), piece(4, "Rule 15 shall be omitted."))
    assert got == [(1, "clause 12", "replace"), (2, "clause 12", "new_text"), (3, "clause 12", "new_text"), (4, "clause 15", "delete")]


def test_existing_beside_proposed():
    body = "\n| Sr. | Clause No. | Existing provision | Proposed amendment |\n|---|---|---|---|\n| 1 | 7.4.2 | height 15 m | height 16.5 m |\n| 2 | Table 9 | 2 | 3 |"
    assert said(piece(1, body, "table")) == [(1, "clause 7.4.2", "replace"), (1, "table 9", "replace")]


def test_a_section_counts_only_when_an_act_is_changed():
    text = "In section 14, the words shall be substituted."
    assert said(piece(1, text)) == [] and said(piece(1, text), own_act=True) == [(1, "clause 14", "replace")]


def test_a_heading_can_hold_the_instruction():
    assert said(piece(1, "The words \"and\" shall go.", heading="Schedule > 12. Amendment of Rule 47:"))[0][1] == "clause 47"


@pytest.mark.parametrize("text", [
    "The fee as per Annexure II shall be added to the amount.", "Whereas the officer under rule 14 may be replaced by the State.", "APPENDIX-F", "Refer Appendix-16.",
    "| More than 5 and up to 10 | 0.6 |", "The certificate given in Form 3 is to be inserted in the file.", "In exercise of the powers of rule 5 the Government hereby amends the plan."])
def test_a_sentence_that_only_names_a_rule_alters_nothing(text):
    assert said(piece(1, text)) == []


def test_a_step_is_not_a_rule_of_its_own():
    got = said(piece(1, "In rule 20, -\n(a) in sub-rule (1), in clause (2), for the words \"less than\", the words \"more than\" shall be substituted;"))
    assert got == [(1, "clause 20", "replace")]


def test_a_new_annexure_belongs_to_the_annexure_it_replaces():
    got = said(piece(1, "Rule 9 shall be omitted. Appendix B shall be substituted by the following."), piece(2, "Name of owner", heading="APPENDIX B"), piece(3, "Other", heading="APPENDIX C"))
    assert (2, "appendix B", "new_text") in got and (3, "appendix C", "new_text") not in got


def test_a_clause_of_a_schedule_alters_the_schedule():
    assert said(piece(1, "Clause 2 of the Fourth Schedule of the Principal Rules is substituted, namely:")) == [(1, "schedule 4", "replace")]


def test_a_government_order_is_not_the_rule():
    assert said(piece(1, "In para 6 of G.O.Ms.No.7, dated 01-04-2010, the following shall be added:")) == []


def test_a_paragraph_of_a_clause_is_a_step():
    assert said(piece(1, "In Clause 2.14.2, after paragraph 5, the following paragraph shall be inserted,")) == [(1, "clause 2.14.2", "insert")]


def test_the_old_words_are_kept_as_proof_and_the_new_ones_are_not():
    text = "In rule 20, in sub-rule (1),\n(a) for the words \"not less than one metre\", the words \"not less than two metres\" shall be substituted;\n(b) after the words \"the owner of the plot\", the words \"or the lessee\" shall be inserted."
    assert ties_of([piece(1, text)])[0].old == ("not less than one metre", "the owner of the plot")


def test_a_paragraph_of_an_appendix_is_not_a_rule():
    got = ties_of([Piece(1, 1, "clause", None, "", "(b) in Appendix XI,- (i) for paragraph 6, the following shall be substituted, namely:-", 1)])
    assert [str(tie.label) for tie in got] == ["appendix 11"]


def test_the_rule_in_the_title_of_a_hindi_form_is_not_altered():
    got = ties_of([Piece(1, 1, "clause", None, "", "प्ररूप-ख (नियम 3 (4) देखिए) में शब्द \"शपथपत्र\" प्रतिस्थापित किया जाए।", 1)])
    assert not [tie for tie in got if tie.label.kind == "clause"]


def test_a_bare_heading_is_no_instruction_when_the_text_says_it():
    got = ties_of([Piece(1, 1, "clause", None, "", "Amendment of section 3 of Sample Act 8 of 1975.", 1), Piece(2, 2, "clause", None, "", "2. In section 3 of the principal Act, for the words \"one\", the words \"two\" shall be substituted.", 1)], own_act=True)
    assert [(t.piece, t.label.number, t.vague) for t in got if t.action != "new_text"] == [(2, "3", False)]
    assert ties_of([Piece(1, 1, "clause", None, "", "Amendment of section 3 of Sample Act 8 of 1975.", 1)], own_act=True)[0].vague


def test_a_step_with_a_bare_paragraph_belongs_to_the_appendix_before_it():
    got = ties_of([Piece(1, 1, "clause", None, "", "(c) in Appendix V,- (i) for the words \"three years\", the words \"two years\" shall be substituted;", 1),
                   Piece(2, 2, "clause", None, "", "(ii) para 4 shall be omitted.", 1)])
    assert {str(t.label) for t in got} == {"appendix 5"}


def test_the_old_text_of_a_row_is_kept_as_proof():
    body = "| Clause | Existing provision | Proposed |\n|---|---|---|\n| 48.6.6 | The access to the basement shall be separate from the main staircase | It may be common |"
    assert ties_of([Piece(1, 1, "table", None, "", body, 1)])[0].old == ("The access to the basement shall be separate from the main staircase",)
