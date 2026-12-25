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
