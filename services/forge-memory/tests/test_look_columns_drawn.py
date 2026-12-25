"""A drawn column without a word is a column too."""

from test_look_proof import page

from forge_memory.read.lines import Grid
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.settle import blanks, with_blank_columns

ROWS = (("Item", "Need"), ("Stairs", "1.5"), ("Remarks", "Remarks"), ("Lift", "2.0"))
XS, YS = (0.08, 0.38, 0.58, 0.78), (0.19, 0.22, 0.25, 0.28, 0.31)
DRAWN = ((0, 1, 2), (3, 4, 5), (6, 6, 6), (9, 10, 11))


def verdict():
    return judge(Seen("a", 1, ROWS, 1, group=((0, 1), (2, 3), (4, 4), (5, 6))), [page(("Item", "Need"), ("Stairs", "1.5"), ("Remarks", ""), ("Lift", "2.0"))])


def test_the_blank_column_comes_back_and_wide_cells_reach_into_it():
    got = with_blank_columns(verdict(), Grid(XS, YS, DRAWN, (False,) * 3)).table
    assert got.rows == (("Item", "Need", ""), ("Stairs", "1.5", ""), ("Remarks",) * 3, ("Lift", "2.0", ""))


def test_a_blank_column_in_the_middle_moves_the_marks_behind_it():
    v = judge(Seen("a", 1, (("Item", "Need"), ("Stairs", "7.7")), 1), [page(("Item", "", "Need"), ("Stairs", "", "1.5"))])
    got = with_blank_columns(v, Grid(XS, YS[:3], ((0, 1, 2), (3, 4, 5)), (False,) * 3))
    assert got.table.rows[1] == ("Stairs", "", "7.7") and (1, 2) in got.doubts


def test_nothing_changes_without_lines_or_with_all_columns_seen():
    v = verdict()
    assert with_blank_columns(v, None) is v and with_blank_columns(v, Grid((0.08, 0.38, 0.58), YS, ((0, 1), (2, 3), (4, 4), (5, 6)), (False,) * 2)) is v


def test_the_drawn_blank_cells_are_no_doubt():
    grid = Grid(XS, YS, DRAWN, (False,) * 3)
    assert not blanks(with_blank_columns(verdict(), grid), grid)


def test_two_columns_pressed_in_one_are_no_blank_column():
    v = judge(Seen("a", 1, (("Item", "Need Fee"), ("Stairs", "1.5 to 2.0 nil"), ("Lift", "2.0 to 3.0 nil")), 1),
              [page(("Item", "Need", "Fee"), ("Stairs", "1.5 to 2.0", "nil"), ("Lift", "2.0 to 3.0", "nil"))])
    grid = Grid(XS, YS[:4], ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3)
    assert with_blank_columns(v, grid).table.width == 2


def test_slivers_that_belong_to_wide_cells_are_no_blank_column():
    grid = Grid(XS, YS, ((0, 1, 1), (3, 4, 4), (6, 6, 6), (9, 10, 11)), (False,) * 3)
    v = verdict()
    assert with_blank_columns(v, grid) is v
