"""One label for one part of a paper, however it is written. All names are made up."""

import pytest

from forge_memory.read.labels import Label, mentions, tidy, titles_in


@pytest.mark.parametrize(("kind", "said", "number"), [
    ("table", "7", "7"), ("table", "9 - A", "9A"), ("table", "12.3-8", "12.3.8"), ("table", "10. 7", "10.7"), ("table", "७", "7"),
    ("annexure", "III", "3"), ("annexure", "XIV", "14"), ("annexure", "॥", "2"), ("appendix", "A-1", "A1"), ("appendix", "IIIA", "3A"), ("schedule", "4A", "4A"),
    ("form", "03", "3"), ("clause", "29(3)(i)", "29.3.i"), ("clause", "12-A", "12a"), ("clause", "8.3.1", "8.3.1")])
def test_one_number_for_all_ways_to_write_it(kind, said, number):
    assert tidy(kind, said) == number


@pytest.mark.parametrize(("text", "labels"), [
    ("as per Table 7 of these rules", ["table 7"]), ("Table No.9-A hereunder", ["table 9A"]), ("Tables 5, 6 and 7 below", ["table 5", "table 6", "table 7"]),
    ("given in Annexure – III and Annexure K", ["annexure 3", "annexure K"]), ('as in Appendix- "C".', ["appendix C"]), ("in the form of a table", []),
    ("in accordance with the schedule in the tables", []), ("subject to rule 12(3) and clause 4.10.3", ["clause 12.3", "clause 4.10.3"]),
    ("परिशिष्ट-3 के अनुसार और तालिका ५ में", ["table 5", "appendix 3"]), ("नियम-३ के परन्तुक में", ["clause 3"]), ("vegetable 5 and suitable 6", []),
    ("rules 43, 46", ["clause 43", "clause 46"]), ("Form BRS-VI and Form No. 2A .", ["form BRS6", "form 2A"])])
def test_labels_in_a_sentence(text, labels):
    assert sorted(str(m.label) for m in mentions(text)) == sorted(labels)


def test_a_title_stands_first_in_its_line_and_is_no_sentence():
    text = "The width is given below.\nTABLE - 5 Minimum width of stairs\n| Table 6: Parking | |\nTable 7 shall apply to shops.\nsee Table 8\nANNEXURE-IX"
    assert [label for label, _ in titles_in(text, ("table", "annexure"))] == [Label("table", "5"), Label("table", "6"), Label("annexure", "9")]


def test_more_ways_seen_in_papers():
    assert [str(m.label) for m in mentions("hereby published as ANNEXURE.")] == [] and [str(m.label) for m in mentions("APPENDICES AND ANNEXURES DCPR-2034")] == []
    assert [str(m.label) for m in mentions("given in Appendix D1/D2/D3")] == ["appendix D1", "appendix D2", "appendix D3"]
    assert [str(x) for x, _ in titles_in("186 [TABLE-IX-A\n12.1.1 Table C:\n★ [SCHEDULE II]", ("table", "schedule"))] == ["table 9A", "table C", "schedule 2"]


def test_a_title_glued_to_a_quoted_letter():
    assert [str(label) for label, _ in titles_in("FORM'P'", ("form",))] == ["form P"]
