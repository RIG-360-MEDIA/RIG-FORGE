"""A reader that is shown one cut-out table at a time, and what its agreement is worth."""

from dataclasses import replace

import pytest
from test_look_proof import page

from forge_memory.read.look.cut import table_in, told
from forge_memory.read.look.decide import (
    DIFFERS,
    GOOD,
    PICTURE_ONLY,
    _spelt,
    decide,
    twins,
    unheard,
)
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen

ROWS = (("Plot", "Front", "Rear"), ("Small", "1.5", "1.0"), ("Middle", "2.5", "2.0"), ("Large", "4.5", "3.0"))


def test_table_marks_become_rows_and_merged_cells():
    got = table_in("<fcel>Plot<fcel>Side<lcel><nl><fcel>Small<fcel>1.5<ecel><nl><ucel><fcel>2.0<fcel>3.0<nl>", "second eyes", 4)
    assert got.rows == (("Plot", "Side", "Side"), ("Small", "1.5", ""), ("Small", "2.0", "3.0"))
    assert got.groups[0][1] == got.groups[0][2] and got.groups[1][0] == got.groups[2][0] and got.heads == 0


@pytest.mark.parametrize("said, typed", [("up to 1 000  $m^{2}$ (G-1)", "up to 1 000 m² (G-1)"), ("500 square meters to  $\\frac{1}{2}$ acre", "500 square meters to 1/2 acre"),
                                         ("$1\\frac{1}{2}$ m", "1 1/2 m"), ("$13.7^{*}$", "13.7*"), ("$t_{1} \\leq 30\\%$", "t1 ≤ 30%"), ("Rs. $ 50", "Rs. 50"), ("A  B", "A B")])
def test_formulas_are_written_as_they_would_be_typed(said, typed):
    assert told(said) == typed


def test_a_cell_merged_in_both_directions():
    got = table_in("<fcel>A<lcel><fcel>B<nl><ucel><xcel><fcel>C<nl>", "e", 1)
    assert got.rows == (("A", "A", "B"), ("A", "A", "C")) and len({got.groups[r][c] for r in (0, 1) for c in (0, 1)}) == 1


def test_a_plain_html_table_is_read_too():
    assert table_in("<table><tr><td>Plot</td><td>Side</td></tr><tr><td>Small</td><td>1.5</td></tr></table>", "e", 1).rows == (("Plot", "Side"), ("Small", "1.5"))


@pytest.mark.parametrize("answer", ["Plot Side 1.5", "<fcel>A<fcel>B<nl><fcel>C<nl>", "<lcel><fcel>A<nl>", "<table><tr><td>A</td></tr>", ""])
def test_anything_else_is_refused(answer):
    with pytest.raises(ValueError):
        table_in(answer, "e", 1)


def misread():
    """The scan reader saw 25 where the page has 2.5."""
    seen = tuple(tuple("25" if cell == "2.5" else cell for cell in line) for line in ROWS)
    return judge(Seen("eyes", 1, ROWS, 1), [page(*seen)])


def eyes(rows):
    return Seen("second eyes", 1, rows, 0)


def test_a_cell_the_page_words_do_not_bear_out_is_good_when_two_readers_with_eyes_agree_on_figure_and_place():
    assert decide(misread(), None).state != GOOD
    got = decide(misread(), None, eyes=eyes(ROWS))
    assert got.state == GOOD and "second eyes" in got.readers


def test_where_the_two_differ_the_cell_is_marked():
    other = (*ROWS[:2], ("Middle", "2.5", "7.0"), ROWS[3])
    got = decide(misread(), None, eyes=eyes(other))
    assert got.state == DIFFERS and (2, 2) in got.open and (2, 1) not in got.open


def test_the_same_figures_in_other_columns_are_no_agreement():
    turned = tuple((a, c, b) for a, b, c in ROWS)
    assert decide(misread(), None, eyes=eyes(turned)).state in (DIFFERS, PICTURE_ONLY)


def test_a_blank_is_settled_only_when_both_drew_the_whole_same_table():
    v = replace(misread(), blank=((3, 2),))
    assert (3, 2) not in decide(v, None, eyes=eyes(ROWS)).open
    assert (3, 2) in decide(v, None, eyes=eyes((*ROWS[:2], ("Middle", "2.5", "7.0"), ROWS[3]))).open
    assert (3, 2) in decide(v, None, eyes=eyes(ROWS[:3])).open


def test_a_row_that_both_overlook_still_keeps_the_table_from_being_good():
    v = judge(Seen("eyes", 1, ROWS, 1, box=(0.05, 0.15, 0.8, 0.4)), [page(*ROWS, ("Huge", "6.0", "4.5"))])
    assert v.lost
    assert decide(v, None, eyes=eyes(ROWS)).state == PICTURE_ONLY


BODY = {(r, c) for r in range(4) for c in range(3)}


@pytest.mark.parametrize("more", [
    (("Setbacks",) * 3, *ROWS), (ROWS[0], ("1", "2", "3"), *ROWS[1:]), (*ROWS, ("Note: in metres",) * 3)])
def test_a_title_column_numbers_or_a_note_that_one_reader_put_into_the_table_do_not_count(more):
    numbers = tuple(tuple(r * 3 if len(set(line)) == 1 else r * 3 + c for c in range(3)) for r, line in enumerate(more))
    assert twins(Seen("a", 1, ROWS, 1), replace(eyes(more), group=numbers)) == BODY


@pytest.mark.parametrize("spot, text", [((2, 1), "2.6"), ((2, 1), ""), ((2, 0), "Corner"), ((0, 0), "")])
def test_one_other_figure_blank_or_word_in_the_rows_and_the_tables_are_no_twins(spot, text):
    rows = [list(line) for line in ROWS]
    rows[spot[0]][spot[1]] = text
    got = twins(Seen("a", 1, ROWS, 1), eyes(tuple(map(tuple, rows))))
    assert got == (BODY - {spot} if spot[0] == 0 else set())


def test_a_row_more_in_one_reading_is_no_twin():
    assert twins(Seen("a", 1, ROWS, 1), eyes((*ROWS, ("Huge", "6.0", "4.5")))) == set()


@pytest.mark.parametrize("one, other", [("\u00bd acre", "1/2 acre"), ("40m2", "40 m\u00b2"), ("1[Director]", "\u00b9[Director]")])
def test_two_ways_to_write_the_same_are_one(one, other):
    mine, theirs = ((("Plot", "Size"), ("Small", text), ("Large", "2.5 acre")) for text in (one, other))
    assert decide(judge(Seen("a", 1, mine, 1), [page(*theirs)]), None, eyes=eyes(theirs)).state == GOOD
    assert _spelt("1 1/2") == "1 1/2"


def test_a_figure_that_the_page_proves_stays_when_the_eyes_alone_say_another():
    v = judge(Seen("a", 1, ROWS, 1), [page(*ROWS)])
    assert v.sure and decide(v, None, eyes=eyes((*ROWS[:2], ("Middle", "2.6", "2.0"), ROWS[3]))).state == GOOD


NAMED = (("Plot", "Place"), ("1", "Lohagarh"), ("2", "Banpur"))


def named(word, *heard):
    rows = (NAMED[0], ("1", word), NAMED[2])
    return replace(judge(Seen("a", 1, rows, 1), [page(*rows)]), heard=frozenset(heard))


def test_a_name_that_only_one_reader_spells_like_this_is_marked():
    assert decide(named("Lohgarh"), None, eyes=eyes(NAMED)).open == ((1, 1),)
    assert decide(named("Lohgarh"), None, eyes=eyes(NAMED)).state == DIFFERS
    assert decide(named("Lohgarh", "lohgarh"), None, eyes=eyes(NAMED)).state == GOOD  # the page has it too
    assert decide(named("Loha garh"), None, eyes=eyes(NAMED)).state == GOOD  # only the space differs


def test_a_word_left_out_that_the_page_and_the_eyes_have_is_marked():
    said = "open space is not allowed in the front of any plot"
    table, other = (Seen(who, 1, (("Rule", "Text"), ("a", text)), 1) for who, text in (("a", said.replace("not ", "")), ("e", said)))
    assert unheard(table, other, None, frozenset(said.split())) == {(1, 1)}
    assert unheard(table, other, None, frozenset()) == set()


def test_a_table_of_words_that_both_drew_alike_needs_no_page_words():
    rows = (("Place", "Rule"), ("Kiosk", "free"), ("Hall", "asked"))
    v = judge(Seen("a", 1, rows, 1), [])
    assert decide(v, None).state == PICTURE_ONLY and decide(v, None, eyes=eyes(rows)).state == GOOD
