"""How many rows a merged cell counts for is told by the drawn lines, not by the reader."""

from test_look_proof import page

from forge_memory.read.lines import Grid
from forge_memory.read.look.judge import judge
from forge_memory.read.look.reach import reach
from forge_memory.read.look.seen import Seen

HEAD = ("Plot", "Front", "Rear")


def grid(group, ys=(0.19, 0.22, 0.25, 0.28, 0.31)):
    return Grid((0.08, 0.38, 0.58, 0.78), ys, group, (False,) * 3)


def words():
    return page(HEAD, ("Up to 100", "1.5", ""), ("100 to 200", "3.0", "2.0"), ("Above 200", "4.5", ""))


ALL = ((0, 1, 2), (3, 4, 5), (6, 7, 5), (9, 10, 5))
TWO = ((0, 1, 2), (3, 4, 5), (6, 7, 8), (9, 10, 8))


def table(rear, group=()):
    return Seen("a", 1, (HEAD, ("Up to 100", "1.5", rear[0]), ("100 to 200", "3.0", rear[1]), ("Above 200", "4.5", rear[2])), 1, group=group)


def test_a_true_claim_is_proved_by_the_lines():
    got = reach(judge(table(("2.0",) * 3, ALL), [words()]), grid(ALL))
    assert got.proved and not got.spread


def test_a_figure_written_once_is_put_into_every_row_of_its_drawn_cell():
    got = reach(judge(table(("", "2.0", "")), [words()]), grid(ALL))
    assert [row[2] for row in got.table.rows[1:]] == ["2.0"] * 3 and got.proved


def test_a_claim_that_goes_too_far_is_cut_back():
    got = reach(judge(table(("2.0",) * 3, ALL), [words()]), grid(TWO))
    assert [row[2] for row in got.table.rows[1:]] == ["", "2.0", "2.0"] and not got.spread


def test_without_lines_the_claim_stays_open():
    got = reach(judge(table(("2.0",) * 3, ALL), [words()]), None)
    assert got.spread == ((1, 2),) and not got.sure


def test_rows_without_a_line_between_them_are_not_one_cell():
    loose = ((0, 1, 2), (3, 4, 5), (3, 4, 5), (3, 4, 5))
    got = reach(judge(table(("", "2.0", "")), [words()]), grid(loose))
    assert [row[2] for row in got.table.rows[1:]] == ["", "2.0", ""]


def test_a_heading_over_two_columns_gets_both():
    lines = (("Use", "Persons", ""), ("", "Male", "Female"), ("Taps", "2", "3"))
    g = Grid((0.08, 0.38, 0.58, 0.78), (0.19, 0.22, 0.25, 0.28), ((0, 1, 1), (0, 4, 5), (6, 7, 8)), (False,) * 3)
    got = reach(judge(Seen("a", 1, lines, 2), [page(*lines)]), g)
    assert got.table.rows[0] == ("Use", "Persons", "Persons") and got.table.rows[1][0] == "Use"


def test_figures_of_several_lines_in_one_drawn_cell_are_one_cell():
    words = page(HEAD, ("Shops (i) small", "2.0", "1.0"), ("(ii) big", "3.0", "1.5"), ("Mills", "9.0", "9.5"))
    rows = (HEAD, ("Shops (i) small (ii) big", "2.0 3.0", "1.0 1.5"), ("Mills", "9.0", "9.5"))
    first = judge(Seen("a", 1, rows, 1), [words])
    assert first.doubts
    assert reach(first, grid(((0, 1, 2), (3, 4, 5), (6, 7, 8)), ys=(0.19, 0.22, 0.28, 0.31))).proved
