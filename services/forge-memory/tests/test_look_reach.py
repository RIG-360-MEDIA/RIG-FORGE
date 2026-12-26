"""How many rows a merged cell counts for is told by the drawn lines, not by the reader."""

from dataclasses import replace

import numpy
from test_look_proof import page

from forge_memory.read.lines import Grid
from forge_memory.read.look.judge import judge
from forge_memory.read.look.reach import reach
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.words import Word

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


def test_a_heading_moves_to_its_drawn_column_when_the_one_before_spans_two():
    rows = (("Extent", "Reserved", ""), ("(a)", "Small site", "none"), ("(b)", "Large site", "a tenth"))
    printed = [Word("Extent", (0.1, 0.2, 0.16, 0.21)), Word("Reserved", (0.6, 0.2, 0.68, 0.21))]
    body = [w for w in page(*rows) if w.text not in ("Extent", "Reserved")]
    lines = Grid((0.08, 0.38, 0.58, 0.78), (0.19, 0.22, 0.25, 0.28), ((0, 0, 1), (2, 3, 4), (5, 6, 7)), (False,) * 3)
    got = reach(judge(Seen("a", 1, rows, 1), [printed + body]), lines, [printed + body]).table
    assert got.rows[0] == ("Extent", "Extent", "Reserved") and got.groups[0][0] == got.groups[0][1] != got.groups[0][2]


def test_a_heading_no_word_of_which_was_found_in_its_wrong_column_is_placed_too():
    rows = (("Extent", "Reserved", ""), ("(a)", "Small site", "none"), ("(b)", "Large site", "a tenth"))
    printed = [Word("Extent", (0.1, 0.2, 0.16, 0.21)), Word("Reserved", (0.6, 0.2, 0.68, 0.21)), *[w for w in page(*rows) if w.text not in ("Extent", "Reserved")]]
    lines = Grid((0.08, 0.38, 0.58, 0.78), (0.19, 0.22, 0.25, 0.28), ((0, 0, 1), (2, 3, 4), (5, 6, 7)), (False,) * 3)
    v = judge(Seen("a", 1, rows, 1), [printed])
    v = replace(v, table=Seen("a", 1, rows, 1), places=tuple(one for one in v.places if one[0] > 2))
    assert reach(v, lines, [printed]).table.rows[0] == ("Extent", "Extent", "Reserved")


def test_a_heading_never_reaches_into_the_rows():
    rows = (HEAD, ("(1)", "(2)", "(3)"), ("1", "", "4.5"), ("2", "", "3.0"))
    v = judge(Seen("a", 1, rows, 2), [page(*rows)])
    lines = grid(((0, 1, 2), (3, 4, 5), (6, 4, 7), (8, 4, 9)))
    assert [row[1] for row in reach(v, lines).table.rows] == ["Front", "(2)", "", ""]


def test_nothing_is_carried_over_a_line_that_can_be_traced():
    rows = (HEAD, ("Homes", "1.5", "2.0"), ("Shops", "3.0", ""), ("Mills", "4.5", "1.0"))
    v = judge(Seen("a", 1, rows, 1), [page(*rows)])
    lines = grid(((0, 1, 2), (3, 4, 5), (6, 7, 5), (8, 9, 10)))
    paper = numpy.full((1000, 800), 255, dtype=numpy.uint8)
    assert reach(v, lines, (), paper).table.rows[2][2] == "2.0"
    paper[250, 466:622] = 190
    assert reach(v, lines, (), paper).table.rows[2][2] == ""


def test_a_heading_written_twice_for_one_drawn_box_becomes_one_cell():
    rows = (("Extent", "Rate", "Rate"), ("(a)", "4.5", ""), ("(b)", "6.0", "1.5"))
    printed = [w for w in page(*rows) if not (w.text == "Rate" and w.box[0] > 0.5)]
    lines = grid(((0, 1, 1), (2, 3, 4), (5, 6, 7)))
    v = judge(Seen("a", 1, rows, 1), [printed])
    table = Seen("a", 1, rows, 1)
    elsewhere = (0.6, 0.23, 0.64, 0.242)  # the second heading was found in a box where nothing else stands
    spots = {**dict(v.places), table.groups[0][1]: (0.4, 0.2, 0.44, 0.212), table.groups[0][2]: elsewhere}
    for first, second in ((1, 2), (2, 1)):
        turned = {**spots, table.groups[0][first]: spots[table.groups[0][1]], table.groups[0][second]: elsewhere}
        got = reach(replace(v, table=table, places=tuple(turned.items())), lines, [printed]).table
        assert got.rows[0] == ("Extent", "Rate", "Rate") and got.groups[0][1] == got.groups[0][2]
