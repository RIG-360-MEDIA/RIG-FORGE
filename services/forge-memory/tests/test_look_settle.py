"""After the words and the lines: rows that are one, rows outside the frame, and blanks nobody can explain."""

from test_look_proof import page

from forge_memory.read.lines import Grid
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.settle import (
    blanks,
    filled_blanks,
    folded,
    framed,
    moved,
    one_box,
    uncrossed,
)

HEAD = ("Plot", "Front", "Rear")
XS = (0.08, 0.38, 0.58, 0.78)


def verdict(*rows, box=None):
    return judge(Seen("a", 1, (HEAD, *rows), 1, box=box), [page(HEAD, *rows)])


def test_a_list_in_one_drawn_cell_is_one_row():
    v = verdict(("House", "1.5", "a) garden"), ("", "", "b) shed"), ("Shop", "3.0", "none"))
    got = folded(v, Grid(XS, (0.19, 0.22, 0.28, 0.31), ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3))
    assert got.table.rows[1:] == (("House", "1.5", "a) garden b) shed"), ("Shop", "3.0", "none"))


def test_lines_of_a_loose_table_with_figures_of_their_own_stay_rows():
    v = verdict(("House", "1.5", "1.0"), ("", "2.5", "2.0"), ("Shop", "3.0", "4.0"))
    got = folded(v, Grid(XS, (0.19, 0.22, 0.28, 0.31), ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3))
    assert len(got.table.rows) == 4


def test_without_lines_nothing_is_folded():
    v = verdict(("House", "1.5", "a) garden"), ("", "", "b) shed"))
    assert folded(v, None) is v


def test_a_blank_in_a_drawn_cell_with_words_is_open():
    v = verdict(("House", "1.5", "1.0"), ("", "2.5", "2.0"))
    grid = Grid(XS, (0.19, 0.22, 0.28), ((0, 1, 2), (3, 4, 5)), (False,) * 3)
    assert blanks(v, grid) == {(2, 0)}


def test_a_blank_cell_drawn_for_itself_is_blank():
    v = verdict(("House", "1.5", "1.0"), ("", "2.5", "2.0"))
    grid = Grid(XS, (0.19, 0.22, 0.25, 0.28), ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3)
    assert not blanks(v, grid)


def test_without_lines_a_blank_below_a_name_or_above_a_figure_is_open():
    v = verdict(("House", "1.5", ""), ("", "2.5", "2.0"))
    assert blanks(v, None) == {(1, 2), (2, 0)}


def test_rows_below_the_frame_belong_to_another_piece():
    v = verdict(("House", "1.5", "1.0"), ("Shop", "2.5", "2.0"), box=(0.05, 0.18, 0.8, 0.245))
    assert framed(v).table.rows == (HEAD, ("House", "1.5", "1.0"))


def test_marks_move_with_their_rows():
    v = judge(Seen("a", 1, (HEAD, ("(1)", "(2)", "(3)"), ("House", "1.5", "7.7")), 1), [page(HEAD, ("(1)", "(2)", "(3)"), ("House", "1.5", "1.0"))])
    assert v.doubts == ((2, 2),)
    got = moved(v, Seen("a", 1, (HEAD, ("House", "1.5", "7.7")), 1), {0: 0, 2: 1})
    assert got.doubts == ((1, 2),)


def test_rows_the_reader_split_under_one_merged_name_in_one_drawn_row_are_one():
    rows = (HEAD, ("Shops (i) small (ii) big", "2.00", "1.00"), ("Shops (i) small (ii) big", "3.00", "2.00"), ("Mills", "9.00", "9.00"))
    v = judge(Seen("a", 1, rows, 1, group=((0, 1, 2), (3, 4, 5), (3, 6, 7), (8, 9, 10))), [page(HEAD, ("Shops (i) small", "2.00", "1.00"), ("(ii) big", "3.00", "2.00"), ("Mills", "9.00", "9.00"))])
    got = folded(v, Grid(XS, (0.19, 0.22, 0.28, 0.31), ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3))
    assert got.table.rows[1:] == (("Shops (i) small (ii) big", "2.00 3.00", "1.00 2.00"), ("Mills", "9.00", "9.00"))


def test_without_lines_every_blank_in_a_column_with_words_is_open():
    v = verdict(("House", "1.5", "1.0"), ("Shop", "2.5", ""))
    assert blanks(v, None) == {(2, 2)}


def test_a_column_with_no_word_at_all_is_simply_blank():
    v = verdict(("House", "1.5", "1.0"), ("Shop", "2.5", "2.0"))
    from dataclasses import replace
    wide = replace(v, table=replace(v.table, rows=tuple((*row, "" if r else "Remark") for r, row in enumerate(v.table.rows)), group=()))
    assert not blanks(wide, None)


def test_two_cells_read_out_of_one_drawn_box_are_open():
    v = verdict(("House", "1.5", "1.0"), ("Shop", "2.5", "2.0"))
    grid = Grid(XS, (0.19, 0.22, 0.25, 0.28), ((0, 1, 2), (3, 4, 5), (6, 7, 7)), (False,) * 3)
    assert one_box(v, grid) == {(2, 1), (2, 2)}
    assert not one_box(v, Grid((0.08, 0.38, 0.78), grid.ys, ((0, 1), (2, 3), (4, 5)), (False,) * 2))  # a table without upright lines between its columns


def test_a_list_in_one_drawn_cell_beside_one_merged_cell_is_one_row_even_in_a_table_of_two_rows():
    rows = (("Buildings", "Officer"), ("1. Halls", "One, all day"), ("2. Shops", "One, all day"), ("3. Mills", "One, all day"))
    v = judge(Seen("a", 1, rows, 1, group=((0, 1), (2, 3), (4, 3), (5, 3))), [page(("Buildings", "Officer"), ("1. Halls", "One, all day"), ("2. Shops", ""), ("3. Mills", ""))])
    got = folded(v, Grid((0.08, 0.38, 0.78), (0.19, 0.22, 0.31), ((0, 1), (2, 3)), (False,) * 2)).table
    assert got.rows[1:] == (("1. Halls 2. Shops 3. Mills", "One, all day"),)


def test_rows_without_lines_between_them_stay_rows():
    rows = (("Size", "Front"), ("Small", "1.5"), ("Middle", "2.0"), ("Large", "3.0"))
    v = judge(Seen("a", 1, rows, 1), [page(*rows)])
    assert len(folded(v, Grid((0.08, 0.38, 0.78), (0.19, 0.22, 0.31), ((0, 1), (2, 3)), (False,) * 2)).table.rows) == 4


def test_a_blank_cell_with_a_word_of_the_page_in_its_box_is_open():
    rows = (("Load", "Front", "Rear"), ("6", "", "80"), ("8", "170", "90"))
    v = judge(Seen("a", 1, rows, 1), [page(*rows)])
    grid = Grid((0.08, 0.38, 0.58, 0.78), (0.19, 0.22, 0.25, 0.28), ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3)
    said = page(("", "", ""), ("", "17", ""))
    assert filled_blanks(v, grid, [page(*rows), said]) == {(1, 1)}
    assert not filled_blanks(v, grid, [page(*rows)])


def test_rows_in_drawn_rows_of_their_own_do_not_lie_in_each_other():
    from dataclasses import replace

    v = replace(verdict(("House", "1.5", "1.0"), ("Shop", "2.5", "2.0")), crossed=((1, 2),))
    ruled = Grid(XS, (0.19, 0.22, 0.25, 0.28), ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3)
    loose = Grid(XS, (0.19, 0.22, 0.28), ((0, 1, 2), (3, 4, 5)), (False,) * 3)
    assert uncrossed(v, ruled).crossed == () and uncrossed(v, loose).crossed == ((1, 2),) and uncrossed(v, None).crossed == ((1, 2),)
