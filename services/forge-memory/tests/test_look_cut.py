"""A reader that is shown one cut-out table at a time, and what its agreement is worth."""

from dataclasses import replace

import pytest
from test_look_proof import page

from forge_memory.read.look.cut import table_in
from forge_memory.read.look.decide import DIFFERS, GOOD, PICTURE_ONLY, decide
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen

ROWS = (("Plot", "Front", "Rear"), ("Small", "1.5", "1.0"), ("Middle", "2.5", "2.0"), ("Large", "4.5", "3.0"))


def test_table_marks_become_rows_and_merged_cells():
    got = table_in("<fcel>Plot<fcel>Side<lcel><nl><fcel>Small<fcel>1.5<ecel><nl><ucel><fcel>2.0<fcel>3.0<nl>", "second eyes", 4)
    assert got.rows == (("Plot", "Side", "Side"), ("Small", "1.5", ""), ("Small", "2.0", "3.0"))
    assert got.groups[0][1] == got.groups[0][2] and got.groups[1][0] == got.groups[2][0] and got.heads == 0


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


def test_a_blank_is_not_proved_by_agreement():
    v = replace(misread(), blank=((3, 2),))
    assert (3, 2) in decide(v, None, eyes=eyes(ROWS)).open


def test_a_row_that_both_overlook_still_keeps_the_table_from_being_good():
    v = judge(Seen("eyes", 1, ROWS, 1, box=(0.05, 0.15, 0.8, 0.4)), [page(*ROWS, ("Huge", "6.0", "4.5"))])
    assert v.lost
    assert decide(v, None, eyes=eyes(ROWS)).state == PICTURE_ONLY
