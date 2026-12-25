"""Headings, column numbers and notes: what is a row of the table and what is not."""

from forge_memory.read.look.seen import Seen
from forge_memory.read.look.shape import shaped
from forge_memory.read.look.words import parts


def rows_of(table):
    return shaped(table)[0].rows


def test_the_second_line_of_a_stacked_heading_is_a_heading():
    t = Seen("a", 1, (("Use", "Persons", "Persons"), ("", "Male", "Female"), ("Taps", "2", "3")), 1, group=((0, 1, 1), (2, 3, 4), (5, 6, 7)))
    assert shaped(t)[0].heads == 2


def test_figures_below_a_wide_heading_are_no_heading():
    t = Seen("a", 1, (("Use", "Persons", "Persons"), ("Taps", "2", "3")), 1, group=((0, 1, 1), (2, 3, 4)))
    assert shaped(t)[0].heads == 1


def test_a_row_that_numbers_the_columns_goes_and_the_kept_rows_are_told():
    t = Seen("a", 1, (("Use", "Male", "Female"), ("(1)", "(2)", "(3)"), ("Taps", "2", "3")), 2)
    got, kept = shaped(t)
    assert got.rows == (("Use", "Male", "Female"), ("Taps", "2", "3")) and got.heads == 1 and kept == (0, 2)


def test_a_first_row_with_real_figures_stays():
    assert len(rows_of(Seen("a", 1, (("1", "2", "3"), ("4", "5", "6")), 0))) == 2


def test_headings_printed_again_in_the_middle_go_with_their_column_numbers():
    head, numbers = ("Use", "Male", "Female"), ("1", "2", "3")
    t = Seen("a", 1, (head, numbers, ("Taps", "2", "3"), head, numbers, ("Baths", "4", "5")), 1)
    assert rows_of(t) == (head, ("Taps", "2", "3"), ("Baths", "4", "5"))


def test_a_real_row_one_two_three_in_the_middle_stays():
    t = Seen("a", 1, (("Use", "Male", "Female"), ("4", "5", "6"), ("1", "2", "3")), 1)
    assert len(rows_of(t)) == 3


def test_a_note_under_the_table_is_a_note():
    note = "Note: open stairs are not counted"
    t = Seen("a", 1, (("Use", "Male"), ("Taps", "2"), (note, note)), 1, group=((0, 1), (2, 3), (4, 4)))
    got, _ = shaped(t)
    assert len(got.rows) == 2 and got.notes == (note,)


def test_a_heading_across_the_middle_is_no_note():
    t = Seen("a", 1, (("Use", "Male"), ("High hazard", "High hazard"), ("Taps", "2")), 1, group=((0, 1), (4, 4), (2, 3)))
    assert len(rows_of(t)) == 3


def test_figures_with_blanks_around_the_comma_are_one():
    assert parts("Above 20 , 000 and 1 . 5") == ["above", "20000", "and", "1.5"]
    assert parts("1, 2 & 3") == ["1", "2", "3"] and parts("rules 5, 100") == ["rules", "5", "100"]


def test_letters_that_name_zones_stay_but_letters_in_brackets_go():
    zones = Seen("a", 1, (("A", "B", "C"), ("4", "5", "6")), 1)
    assert shaped(zones)[0].heads == 1
    labels = Seen("a", 1, (("Use", "Male", "Female"), ("(a)", "(b)", "(c)"), ("Taps", "2", "3")), 1)
    assert len(rows_of(labels)) == 2


def test_column_numbers_under_merged_headings_go_too():
    t = Seen("a", 1, (("Use", "Persons", "Persons"), ("(1)", "(2)", "(2)"), ("Taps", "2", "3")), 1, group=((0, 1, 1), (2, 3, 3), (4, 5, 6)))
    assert len(rows_of(t)) == 2


def test_figures_with_a_unit_beside_a_name_are_no_heading():
    t = Seen("a", 1, (("Least plot size", "2000 sq m."), ("Height", "15 m")), 1)
    assert shaped(t)[0].heads == 0


def test_years_and_sizes_in_words_stay_headings():
    assert shaped(Seen("a", 1, (("Use", "2021", "2031"), ("Homes", "40", "45")), 1))[0].heads == 1
    assert shaped(Seen("a", 1, (("Use", "up to 1.00", "above 1.00"), ("Homes", "40", "45")), 1))[0].heads == 1


def test_three_lines_of_headings_with_a_unit_under_a_blank_corner():
    rows = (("", "Rate", "Rate"), ("Use of land", "Floor area", "Floor area"), ("", "up to 1.00", "above 1.00"), ("", "Rs.", "Rs."), ("Homes", "4.00", "5.00"))
    t = Seen("a", 1, rows, 1, group=((0, 1, 1), (2, 3, 3), (2, 4, 5), (2, 6, 7), (8, 9, 10)))
    assert shaped(t)[0].heads == 4


def test_words_below_a_wide_heading_with_a_name_of_their_own_are_a_row():
    t = Seen("a", 1, (("Use", "Allowed", "Allowed"), ("Homes", "Yes", "No")), 1, group=((0, 1, 1), (2, 3, 4)))
    assert shaped(t)[0].heads == 1


def test_a_blank_heading_over_one_line_across_the_table_is_that_line():
    line = "Waste unit for all of the waste"
    t = Seen("a", 1, (("", ""), (line, line), ("More area", "3%")), 1, group=((0, 1), (2, 2), (3, 4)))
    got = shaped(t)[0]
    assert got.heads == 1 and got.rows[0] == (line, line)


def test_the_title_in_the_first_line_of_the_table_is_no_heading():
    t = Seen("a", 1, (("Table 5 Corridors", "Table 5 Corridors"), ("Length", "Width"), ("6", "1.0")), 2, title="Table 5: Corridors", group=((0, 0), (1, 2), (3, 4)))
    assert shaped(t)[0].rows[0] == ("Length", "Width")


def test_the_first_of_several_numbered_sections_is_no_heading():
    rows = (("Uses", "Uses"), ("1) Food", "3) Metal"), ("Bakery", "Locks"), ("2) Cloth", ""), ("Looms", "Wire"))
    got, _ = shaped(Seen("a", 1, rows, 2, group=((0, 0), (1, 2), (3, 4), (5, 6), (7, 8))))
    assert got.heads == 1 and got.rows == rows
    plain = (("1) Food", "3) Metal"), ("Bakery", "Locks"), ("Oil", "Wire"))
    assert shaped(Seen("a", 1, plain, 1))[0].heads == 1
