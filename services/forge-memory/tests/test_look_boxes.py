"""One drawn box that the reader cut into two rows."""

import numpy
from test_look_proof import page

from forge_memory.read.lines import Grid
from forge_memory.read.look.boxes import whole_boxes
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.words import Word

HEAD = ("Grade", "Refund", "Terms")
XS, YS = (0.08, 0.38, 0.58, 0.78), (0.19, 0.22, 0.25, 0.28)
SHARED = Grid(XS, YS, ((0, 1, 2), (3, 4, 5), (6, 7, 5)), (False,) * 3)


def verdict(*rows, heads=1):
    return judge(Seen("a", 1, rows, heads), [page(*rows)])


def test_words_of_one_box_beside_two_rows_belong_to_both():
    rows = (HEAD, ("4 star", "5 %", "certificate."), ("5 star", "10 %", "b) new cases only"))
    printed = [w for w in page(*rows) if w.box[0] < 0.58 or w.box[1] < 0.24]
    printed += [Word(text, (0.6, y, 0.65, y + 0.012)) for text, y in (("b)", 0.252), ("new", 0.252), ("cases", 0.264), ("only", 0.264))]
    got, spots = whole_boxes(judge(Seen("a", 1, rows, 1), [printed]), SHARED)
    assert [row[2] for row in got.table.rows[1:]] == ["certificate. b) new cases only"] * 2 and not spots
    assert got.table.groups[1][2] == got.table.groups[2][2]


def two_lines(first, second):
    """The second piece stands in two lines below each other."""
    rows = (HEAD, ("4 star", "5 %", first), ("5 star", "10 %", second))
    printed = [w for w in page(*rows) if w.box[0] < 0.58 or w.box[1] < 0.24]
    half = len(second.split()) // 2 or 1
    printed += [Word(text, (0.6 + n * 0.04, 0.252 if n < half else 0.264, 0.63 + n * 0.04, 0.262 if n < half else 0.274)) for n, text in enumerate(second.split())]
    return judge(Seen("a", 1, rows, 1), [printed])


def blank_page():
    return numpy.full((1000, 800), 255, dtype=numpy.uint8)


def test_a_bare_figure_and_words_in_one_box_are_marked_and_not_put_together():
    got, spots = whole_boxes(two_lines("1.5", "2.0 near a wide road"), SHARED, blank_page())
    assert got.table.rows[1][2] == "1.5" and spots == {(1, 2), (2, 2)}


def test_a_faint_line_that_was_overlooked_parts_the_rows():
    faint = blank_page()
    for x in range(470, 620):
        faint[249 + (x - 470) // 60, x] = 170 if x % 7 else 255  # crooked and broken, as in a scan
    v = two_lines("above 5000 sq.m.", "all other activities in town")
    assert whole_boxes(v, SHARED, faint) == (v, set())
    merged, spots = whole_boxes(v, SHARED, blank_page())
    assert merged.table.rows[1][2] == merged.table.rows[2][2] and not spots


def test_on_a_scan_nothing_is_put_together_only_marked():
    v = two_lines("above 5000 sq.m.", "all other activities in town")
    assert whole_boxes(v, SHARED, blank_page(), typed=False) == (v, {(1, 2), (2, 2)})


def test_boxes_of_their_own_and_rows_without_lines_stay():
    v = verdict(HEAD, ("4 star", "5 %", "one"), ("5 star", "10 %", "two"))
    assert whole_boxes(v, Grid(XS, YS, ((0, 1, 2), (3, 4, 5), (6, 7, 8)), (False,) * 3)) == (v, set())
    assert whole_boxes(v, Grid(XS, (0.19, 0.22, 0.28), ((0, 1, 2), (3, 4, 5)), (False,) * 3)) == (v, set())
    assert whole_boxes(v, None) == (v, set())


def test_a_list_whose_lines_stand_one_to_one_beside_the_rows_stays_in_rows():
    v = verdict(HEAD, ("4 star", "5 %", "road width"), ("5 star", "10 %", "gate width"))
    assert whole_boxes(v, SHARED) == (v, set())
