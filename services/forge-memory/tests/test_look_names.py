"""Lists of contents, tables that begin anew over the page, and items that need the name of their group."""

import pytest

from forge_memory.read.look.chain import finished, smaller
from forge_memory.read.look.contents import LISTED, contents
from forge_memory.read.look.decide import (
    DIFFERS,
    GOOD,
    NO_TABLE,
    PICTURE_ONLY,
    Decision,
    decide,
)
from forge_memory.read.look.join import joined
from forge_memory.read.look.judge import judge
from forge_memory.read.look.names import with_group_names
from forge_memory.read.look.seen import Seen

HEAD = ("Sl.", "Ward", "Area")
TWO = ("model", "words of the page")


def table(*rows, heads=1, page=1, **more):
    return Seen("model", page, tuple(map(tuple, rows)), heads, **more)


def good(one):
    return Decision(GOOD, one, (), TWO)


FIRST = table(HEAD, ("1", "4", "Mill road"), ("2", "5", "Lake road"), title="ANNEXURE-II List of areas for towers")


def test_a_new_title_on_the_next_page_begins_another_table():
    for title in ("SAMPUR", "ANNEXURE-I List of old areas", "ANNEXURE-III List of areas for towers"):
        assert joined([FIRST, table(HEAD, ("1", "7", "Hill road"), page=2, title=title)]) is None


def test_the_same_title_printed_again_does_not_part_a_table():
    for title in ("", "List of areas for towers", "ANNEXURE-II List of areas for towers (contd.)", "Annexure-II continued"):
        assert joined([FIRST, table(HEAD, ("3", "7", "Hill road"), page=2, title=title)]) is not None


def test_headings_with_a_number_in_their_words_are_still_headings():
    own = table(("ANNEXURE-I (Rule 4)",) * 3, ("List of old areas",) * 3, HEAD, ("1", "7", "Hill road"), heads=3, page=2, group=((0, 0, 0), (1, 1, 1), (2, 3, 4), (5, 6, 7)))
    assert joined([FIRST, own]) is None


def test_a_first_row_with_values_taken_for_a_heading_goes_on():
    assert len(joined([FIRST, table(("3", "7", "Hill road"), ("4", "8", "Fort road"), page=2)]).rows) == 5


def test_a_line_over_the_second_page_is_never_lost_without_a_mark():
    whole = finished([good(FIRST), good(table(HEAD, ("3", "7", "Hill road"), page=2, only_for="old town"))])
    assert whole.state == DIFFERS and "old town" in whole.why


def seen_twice(one):
    from test_look_proof import page

    return judge(one, [page(*one.rows)]), judge(Seen("first", 1, one.rows, one.heads), [page(*one.rows)])


def test_a_list_of_rules_and_their_pages_is_no_table():
    rows = (("Rule", "Page No."), ("63. Roofs", "77"), ("64. Trees", "77"), ("65. Plinth", "78"), ("66. Rooms", "80"), ("67. Stairs", "84"))
    assert contents(Seen("a", 1, rows, 1)) == NO_TABLE
    assert decide(*seen_twice(Seen("model", 1, rows, 1))).state == NO_TABLE


def test_rising_heights_are_no_page_numbers():
    rows = (("Road width", "Height"), ("Lane", "10"), ("Street", "12"), ("Road", "15"), ("Main road", "18"), ("Ring road", "24"))
    assert contents(Seen("a", 1, rows, 1)) == ""


def test_a_long_list_with_rising_numbers_and_no_word_of_pages_is_marked():
    rows = tuple((f"{n}. Matter {'abcdefghij'[n]}", str(70 + n)) for n in range(1, 10))
    assert contents(Seen("a", 1, rows)) == LISTED
    assert decide(*seen_twice(Seen("model", 1, (("Rule", "Number"), *rows), 1))).state == DIFFERS


def test_contents_that_go_on_over_the_page_are_no_table_either():
    none, rest = Decision(NO_TABLE, None, (), (), "a list of contents"), Decision(DIFFERS, FIRST, (), TWO, LISTED)
    assert finished([none, rest]).state == NO_TABLE


LOAD = table(("No.", "Group", "Load"), ("iv)", "Group D: Halls: a) Without seats", "0.65"), ("iv)", "b) With seats", "1.40"), ("v)", "Group F: Shops: a) Street floor", "3.00"),
             ("v)", "b) Upper floor", "6.00"), ("v)", "c) Stores", "20.00"), ("vi)", "Offices", "10.00"), group=((0, 1, 2), (3, 4, 5), (3, 6, 7), (8, 9, 10), (8, 11, 12), (8, 13, 14), (15, 16, 17)))


def test_items_carry_the_name_of_their_group():
    got = [row[1] for row in with_group_names(LOAD).rows]
    assert got == ["Group", "Group D: Halls: a) Without seats", "Group D: Halls: b) With seats", "Group F: Shops: a) Street floor", "Group F: Shops: b) Upper floor", "Group F: Shops: c) Stores", "Offices"]
    assert with_group_names(with_group_names(LOAD)) == with_group_names(LOAD)


def test_a_mark_out_of_order_or_after_another_row_carries_nothing():
    rows = (("Group", "Load"), ("Halls: (a) small", "1"), ("(c) large", "2"), ("Shops: (a) small", "1"), ("Offices", "3"), ("(b) large", "2"), ("as in rule 5(a) of 1990", "4"), ("(b) other", "5"))
    assert with_group_names(Seen("a", 1, rows, 1)).rows == rows


def test_a_cell_over_several_rows_keeps_one_text():
    one = table(("Group", "Use", "Load"), ("Halls: i) small", "x", "1"), ("ii) large", "y", "2"), ("ii) large", "z", "3"), ("iii) huge", "z", "4"), group=((0, 1, 2), (3, 4, 5), (6, 7, 8), (6, 9, 10), (11, 12, 13)))
    assert [row[0] for row in with_group_names(one).rows[1:]] == ["Halls: i) small", "Halls: ii) large", "Halls: ii) large", "Halls: iii) huge"]


@pytest.mark.parametrize("state", [GOOD, DIFFERS, PICTURE_ONLY])
def test_what_was_read_from_a_small_picture_is_never_good(state):
    got = smaller(Decision(state, FIRST, (), TWO, "" if state == GOOD else "x"))
    assert got.state == (DIFFERS if state == GOOD else state) and "small picture" in got.why


def test_a_list_below_another_on_the_same_page_keeps_its_name_as_a_row():
    rest = table(("2.", "Lake road", "D"), ("3.", "Fort road", "D"), heads=0)
    named = table(("List of old areas",) * 3, HEAD, ("1", "7", "Hill road"), heads=2, title="List of old areas", only_for="old areas", group=((0, 0, 0), (1, 2, 3), (4, 5, 6)))
    whole = joined([rest, named])
    assert whole.rows[2] == ("List of old areas",) * 3 and not whole.doubt
    unnamed = table(HEAD, ("1", "7", "Hill road"), title="List of old areas")
    assert joined([rest, unnamed]) is None  # here the name would be lost


def test_headings_repeated_only_in_part_do_not_go_on():
    first = table(("Zone", "High", "High"), ("Use", "Main road", "Lane"), ("Homes", "204", "163"), heads=2, group=((0, 1, 1), (2, 3, 4), (5, 6, 7)))
    assert joined([first, table(("Zone", "High", "High"), ("Shops", "815", "713"), page=2, group=((0, 1, 1), (2, 3, 4)))]) is None
