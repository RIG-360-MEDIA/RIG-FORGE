"""Two sources of words for one page: a figure counts when one of them has it in its place, and what is left is named cell by cell."""

from test_look_proof import ROWS, page, seen

from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.words import Word


def without(words, *texts):
    return [w for w in words if w.text not in texts]


def test_one_good_source_is_enough():
    got = judge(seen(), [[Word("xq", (0.1, 0.2, 0.2, 0.21))], page(*ROWS)])
    assert not got.doubts and not got.lost and got.proved


def test_two_poor_sources_may_help_each_other():
    got = judge(seen(), [without(page(*ROWS), "4.5"), without(page(*ROWS), "Front", "Rear")])
    assert not got.doubts and got.proved


def test_a_figure_in_no_source_is_a_doubt_with_its_place():
    words = without(page(*ROWS), "4.5")
    got = judge(seen(), [words, words])
    assert got.doubts == ((3, 1),) and not got.proved


def test_a_row_that_was_left_out_is_named():
    got = judge(seen(ROWS[:2] + ROWS[3:]), [page(*ROWS)])
    assert "3.0" in got.lost and not got.proved


def test_what_only_one_poor_source_has_too_much_is_no_loss():
    noise = [*page(*ROWS), Word("77", (0.6, 0.262, 0.62, 0.274))]
    got = judge(seen(), [page(*ROWS), noise])
    assert not got.lost and got.proved


def test_no_words_at_all_leaves_every_figure_in_doubt():
    got = judge(seen(), [[]])
    assert not got.proved and (1, 1) in got.doubts


def test_a_lost_figure_and_a_lost_line_are_told_at_their_cell():
    from test_look_proof import ROWS, page, seen
    rows = [list(row) for row in ROWS]
    rows[2][2] = ""
    got = judge(seen(rows), [page(*ROWS)])
    assert got.beside == ((2, 2),) and got.blank == ()


def test_two_long_cells_side_by_side_with_the_same_words_are_two():
    from test_look_proof import page

    from forge_memory.read.look.seen import Seen
    long = "rules 1 a 2 b 3 c 4"
    printed = (("Plot", "Homes", "Shops"), ("Small", "rules 1 a", "rules 1 a"), ("", "2 b 3 c 4", "2 b 3 c 4"))
    got = judge(Seen("a", 1, (("Plot", "Homes", "Shops"), ("Small", long, long)), 1), [page(*printed, x=(0.1, 0.3, 0.55, 0.8))])
    assert got.proved


def test_words_in_the_wrong_column_are_a_doubt():
    from test_look_proof import page

    from forge_memory.read.look.seen import Seen
    head = ("Group", "Code", "Use")
    printed = (head, ("Public", "P1", "small schools"), ("", "", "temples and halls"), ("", "", "other public uses"), ("Farms", "A1", "all farm uses"))
    wrong = (head, ("Public", "P1", "small schools"), ("Public", "P1", "temples and halls"), ("other public uses", "", ""), ("Farms", "A1", "all farm uses"))
    got = judge(Seen("a", 1, wrong, 1), [page(*printed, x=(0.1, 0.3, 0.5, 0.8))])
    assert (3, 0) in got.doubts and not got.proved


def test_a_figure_typed_in_the_file_but_missing_in_the_table_opens_its_cell_even_if_the_scan_readers_did_not_see_it():
    rows = (("Load", "Front", "Rear"), ("6", "70", "80"), ("8", "", "90"), ("9", "75", "95"))
    printed = (rows[0], rows[1], ("8", "17", "90"), rows[3])
    table = seen(rows)
    assert (2, 1) in judge(table, [page(*printed), page(*rows)], typed=True).beside


def test_a_figure_cut_in_pieces_in_the_file_is_not_missing_when_another_source_has_it_whole():
    rows = (("Load", "Front", "Rear"), ("6", "1.00", "80"), ("8", "2.5", "90"))
    cut = [w for w in page(*rows) if w.text != "1.00"] + [Word("1", (0.4, 0.23, 0.41, 0.242)), Word("00", (0.43, 0.23, 0.45, 0.242))]
    assert not judge(seen(rows), [cut, page(*rows)], typed=True).beside


def test_pieces_from_two_lines_are_not_read_as_one_figure():
    rows = (("Load", "Front", "Rear"), ("6", "1.5", "80"), ("8", "1.5", "90"))
    split = [Word("1", (0.4, 0.232, 0.41, 0.24)), Word("5", (0.42, 0.232, 0.43, 0.24)), Word("1", (0.4, 0.246, 0.41, 0.254)), Word("5", (0.42, 0.246, 0.43, 0.254))]
    cut = [w for w in page(*rows) if w.text != "1.5"] + split
    assert not judge(seen(rows), [cut, page(*rows)], typed=True).beside


def test_what_stands_beyond_all_rows_is_counted_apart():
    rows = (("Plot", "Front"), ("Small", "1.5"), ("Middle", "2.5"))
    below = judge(Seen("a", 1, rows, 1, box=(0.05, 0.15, 0.8, 0.4)), [page(*rows, ("Huge", "6.0"))])
    assert below.outside and "6.0" in below.heard
    assert not judge(Seen("a", 1, rows, 1), [page(*rows)]).outside
