"""How deep the headings go. Made-up tables in the shapes that were read wrongly."""

from forge_memory.read.look.seen import Seen
from forge_memory.read.look.shape import shaped


def t(rows, heads=1, group=(), **more):
    return Seen("a", 1, tuple(map(tuple, rows)), heads, group=tuple(map(tuple, group)), **more)


def test_headings_go_on_below_the_column_numbers():
    rows = [("Zone", "High", "High", "Low", "Low"), ("1", "2", "2", "3", "3"), ("Name of area", "Old town", "Old town", "The rest", "The rest"), ("", "Next to", "Next to", "Next to", "Next to"),
            ("Use", "Main road", "Other", "Main road", "Other"), ("Homes", "204", "163", "30", "20"), ("Shops", "815", "713", "-", "-")]
    group = [(0, 1, 1, 2, 2), (3, 4, 4, 5, 5), (6, 7, 7, 8, 8), (9, 10, 10, 11, 11), (12, 13, 14, 15, 16), (17, 18, 19, 20, 21), (22, 23, 24, 25, 26)]
    got, kept = shaped(t(rows, 1, group))
    assert got.heads == 4 and got.rows[3] == ("Use", "Main road", "Other", "Main road", "Other") and 1 not in kept and got.rows[4][0] == "Homes"


def test_words_below_a_wide_heading_that_may_be_a_row_are_left_and_said():
    rows = [("Use", "Allowed in", "Allowed in"), ("Homes", "Zone R", "Zone C"), ("Shops", "Zone C", "Zone M")]
    got, _ = shaped(t(rows, 1, [(0, 1, 1), (2, 3, 4), (5, 6, 7)]))
    assert got.heads == 1 and "heading" in got.doubt


def test_a_wide_heading_over_figures_or_over_column_numbers_is_no_doubt():
    rows = [("Use", "Size", "Size"), ("Homes", "2.0", "3.0"), ("Shops", "4.0", "5.0")]
    assert shaped(t(rows, 1, [(0, 1, 1), (2, 3, 4), (5, 6, 7)]))[0].doubt == ""


def test_column_numbers_with_a_sum():
    rows = [("Width", "Base", "Bought", "Extra", "Most"), ("(1)", "(2)", "(3)", "(4)", "(5) = (2)+(3)+(4)"), ("12 m", "B2", "half", "half", "double")]
    assert shaped(t(rows))[0].rows[1][0] == "12 m"


def test_column_numbers_with_gaps_under_undivided_columns():
    rows = [("No.", "Size", "", "", "Type", "Notes"), ("(1)", "(2)", "", "", "(3)", "(4)"), ("i)", "100 mm", "a)", "1", "Homes", "")]
    got, _ = shaped(t(rows, 2))
    assert got.heads == 1 and got.rows[0][1] == "Size" and len(got.rows) == 2


def test_column_numbers_alone_are_no_headings():
    rows = [("1", "2", "3", "4", "5"), ("14.", "A. Rao", "Town A", "Town B", "vacant"), ("15.", "B. Rao", "Town B", "Town C", "vacant")]
    got, _ = shaped(t(rows, 1))
    assert got.heads == 0 and got.rows[0][0] == "14."


def test_column_numbers_inside_the_headings_go():
    rows = [("Sl. No. (1)", "Date (2)", "Name (3)"), ("1", "2 May", "A")]
    assert shaped(t(rows))[0].rows[0] == ("Sl. No.", "Date", "Name")
    kept = [("Rule (1)", "Zone (R)", "Name"), ("1", "2 May", "A")]
    assert shaped(t(kept))[0].rows[0] == ("Rule (1)", "Zone (R)", "Name")


def test_a_first_line_that_repeats_the_title_and_a_row_that_begins_with_serial_number():
    rows = [("VII", "OTHER PAPERS", "OTHER PAPERS"), ("S. No.", "Details", "Name"), ("1", "Deed", ""), ("2", "Map", "")]
    got, _ = shaped(t(rows, 0, [(0, 1, 1), (2, 3, 4), (5, 6, 7), (8, 9, 10)], title="VII OTHER PAPERS"))
    assert got.heads == 1 and got.rows[0] == ("S. No.", "Details", "Name")


def test_a_line_over_all_headings_is_title_or_case_and_not_part_of_each_heading():
    group = [(0, 0), (1, 2), (3, 4)]
    name = shaped(t([("Table No.14-D",) * 2, ("Particulars", "Area"), ("School", "1000")], 2, group, title="Schools"))[0]
    assert name.heads == 1 and name.title == "Schools Table No.14-D"
    case = shaped(t([("Up to 15 metres",) * 2, ("Item", "Need"), ("Hose", "Yes")], 2, group, title="Fire", only_for="shops"))[0]
    assert case.heads == 1 and case.only_for == "shops; Up to 15 metres"


def test_a_line_that_heads_only_the_first_section_stays():
    rows = [("(A) What",) * 2, ("Grade I", "Grade II"), ("old", "rare"), ("(B) Why",) * 2, ("Grade I", "Grade II"), ("to keep", "to show")]
    got, _ = shaped(t(rows, 2, [(0, 0), (1, 2), (3, 4), (5, 5), (6, 7), (8, 9)]))
    assert got.heads == 2


def test_a_line_that_is_said_already_is_not_said_twice():
    got = shaped(t([("Server Room",) * 2, ("Hour", "Share"), ("1", "0.5")], 2, [(0, 0), (1, 2), (3, 4)], title="Table 9", only_for="Shops - Server Room"))[0]
    assert got.heads == 1 and got.only_for == "Shops - Server Room"


def test_a_first_line_that_is_mostly_empty_above_full_rows_may_be_the_rest_of_a_cut_row():
    body = [("2.", "12 m to 18 m", "1000", "6", "3"), ("3.", "18 m to 24 m", "1500", "7.5", "4.5")]
    for heads in (0, 1):
        assert "cut row" in shaped(t([("", "less than", "", "", ""), *body], heads))[0].doubt
        assert not shaped(t([("", "less than", "", "", ""), *body], heads, goes_on=True))[0].doubt
    assert not shaped(t([("No.", "Height", "", "Front", "Rear"), *body], 1))[0].doubt


def test_the_rest_of_a_cut_row_is_no_heading_on_a_page_that_goes_on():
    body = [("2.", "12 m to 18 m", "1000", "6", "3"), ("3.", "18 m to 24 m", "1500", "7.5", "4.5")]
    got, _ = shaped(t([("", "less than", "", "", ""), *body], 1, goes_on=True))
    assert got.heads == 0 and len(got.rows) == 3


def test_a_last_column_with_values_and_no_heading_is_said():
    got = shaped(t([("Extent", "Reserved", ""), ("(a)", "Small site", "none"), ("(b)", "Large site", "a tenth")]))[0]
    assert "no heading" in got.doubt
    assert not shaped(t([("Extent", "Reserved", ""), ("(a)", "Small site", ""), ("(b)", "Large site", "")]))[0].doubt
    assert not shaped(t([("", "", ""), ("(a)", "Small site", "none")], goes_on=True))[0].doubt


def test_column_numbers_that_go_on_from_the_part_before():
    rows = [("Work", "Hours", "Rest", "Wage", "Remarks"), ("7", "8", "9", "10", "11"), ("Mason", "8", "1", "500", "")]
    assert shaped(t(rows))[0].rows[1][0] == "Mason"
    values = [("Work", "Hours", "Rest", "Wage"), ("7", "8", "9", "11"), ("6", "8", "1", "500")]
    assert len(shaped(t(values))[0].rows) == 3
    later = [("Load", "A", "B", "C"), ("5", "9", "12", "14"), ("7", "8", "9", "10")]
    assert len(shaped(t(later))[0].rows) == 3
