"""The halves of a table that runs over pages are one table again."""

from forge_memory.read.look.join import heads_in_one, joined
from forge_memory.read.look.seen import Seen

HEAD = (("Plot", "Front"),)


def half(page, rows, heads=0, **more):
    return Seen("a", page, tuple(map(tuple, rows)), heads, **more)


def test_a_heading_printed_again_is_dropped():
    got = joined([half(1, [*HEAD, ("100", "1.5")], 1, title="Set backs"), half(2, [*HEAD, ("200", "3.0")], 1)])
    assert got.rows == (*HEAD, ("100", "1.5"), ("200", "3.0")) and got.heads == 1 and got.title == "Set backs"


def test_the_second_half_without_headings_is_its_rest():
    got = joined([half(1, [*HEAD, ("100", "1.5")], 1), half(2, [("200", "3.0")], goes_on=True)])
    assert got.rows[-1] == ("200", "3.0") and got.heads == 1


def test_halves_with_other_columns_are_not_joined():
    assert joined([half(1, [*HEAD, ("100", "1.5")], 1), half(2, [("200", "3.0", "4")])]) is None


def test_cells_of_two_pages_never_share_a_number():
    a = half(1, [*HEAD, ("100", "1.5")], 1, group=((0, 1), (2, 3)))
    b = half(2, [("200", "3.0"), ("300", "3.0")], group=((0, 1), (2, 1)))
    got = joined([a, b])
    assert len({n for line in got.group for n in line}) == 7 and got.group[2][1] == got.group[3][1]


def test_a_heading_the_reader_did_not_mark_on_the_second_page_is_known_by_its_words():
    got = joined([half(1, [*HEAD, ("100", "1.5")], 1), half(2, [("PLOT", "Front "), ("200", "3.0")])])
    assert len(got.rows) == 3


def test_notes_of_both_halves_are_kept_once():
    got = joined([half(1, [*HEAD, ("100", "1.5")], 1, notes=("a",)), half(2, [("200", "3")], notes=("a", "b"))])
    assert got.notes == ("a", "b")


def test_stacked_headings_become_one_line():
    t = half(1, [("Use", "Persons", "Persons"), ("Use", "Male", "Female"), ("Shop", "1", "2")], 2)
    assert heads_in_one(t) == ("Use", "Persons > Male", "Persons > Female")
