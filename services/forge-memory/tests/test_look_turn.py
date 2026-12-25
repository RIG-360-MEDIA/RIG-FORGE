"""A table over a page turn: what is one row, what is a merged cell that goes on, and what is a new row."""

from forge_memory.read.look.join import joined
from forge_memory.read.look.seen import Seen

HEAD = ("No", "Class", "Use", "Rule")


def half(*rows, heads=1, group=()):
    return Seen("a", 1, rows, heads, group=group)


ONE = half(HEAD, ("1", "J1", "Homes", "quiet uses only"), ("2", "J2", "Shops", "uses as defined in"))


def test_the_rest_of_a_cut_row_goes_to_its_row():
    got = joined([ONE, half(("", "", "", "the list of green uses"), ("3", "J3", "Mills", "none"), heads=0)])
    assert got.rows[2:] == (("2", "J2", "Shops", "uses as defined in the list of green uses"), ("3", "J3", "Mills", "none"))


def test_a_merged_cell_goes_on_over_the_page():
    one = half(HEAD, ("1", "J1", "Homes", "a"), ("1", "J1", "Shops", "b"), group=((0, 1, 2, 3), (4, 5, 6, 7), (4, 5, 8, 9)))
    got = joined([one, half(("", "", "Mills", "c"), ("", "", "Schools", "d"), ("2", "J2", "Homes", "e"), heads=0)])
    assert [row[:2] for row in got.rows[1:]] == [("1", "J1")] * 4 + [("2", "J2")]
    assert got.groups[4][0] == got.groups[1][0] != got.groups[5][0]


def test_a_merged_cell_whose_words_go_on_is_whole_in_every_row():
    one = half(HEAD, ("1", "all homes that are more than", "A", "3"), ("1", "all homes that are more than", "B", "5"), group=((0, 1, 2, 3), (4, 5, 6, 7), (4, 5, 8, 9)))
    got = joined([one, half(("", "ten metres high", "C", "4"), ("2", "sheds", "A", "2"), heads=0)])
    assert [row[1] for row in got.rows[1:]] == ["all homes that are more than ten metres high"] * 3 + ["sheds"] and got.rows[3][0] == "1"


def test_a_new_row_whose_name_column_is_blank_everywhere_stays_a_row():
    one = half(HEAD, ("1", "", "Homes", "a"), ("2", "", "Shops", "b"))
    got = joined([one, half(("3", "", "Mills", "c"), heads=0)])
    assert len(got.rows) == 4 and got.rows[3] == ("3", "", "Mills", "c")


def test_what_can_not_be_told_is_said():
    one = half(HEAD, ("1", "J1", "Homes", "a."))
    got = joined([one, half(("", "", "Shops", "B"), heads=0)])
    assert got.unsure and len(got.rows) == 3
