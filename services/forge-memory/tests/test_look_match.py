"""The right table of a page with several: words and figures of the stored piece decide, a weak match is refused."""

from test_look_proof import page

from forge_memory.read.look.match import best_of
from forge_memory.read.look.seen import Seen

HEAD = ("Plot size", "Front", "Rear")
ONE = (HEAD, ("Up to 100", "1.5", "1.0"), ("100 to 200", "3.0", "1.5"))
TWO = (HEAD, ("Up to 100", "4.5", "6.0"), ("100 to 200", "7.5", "9.0"))
BOX = (0.05, 0.18, 0.9, 0.29)


def seen(rows, heads=1):
    return Seen("a", 1, tuple(rows), heads)


def body(rows):
    return " | ".join(cell for row in rows for cell in row)


def test_the_same_words_with_other_figures_are_another_table():
    assert best_of([seen(TWO), seen(ONE)], BOX, [page(*ONE)], body(ONE)).rows == ONE


def test_only_the_other_table_was_seen():
    assert best_of([seen(TWO)], BOX, [page(*ONE)], body(ONE)) is None


def test_a_table_read_in_two_pieces_is_one():
    got = best_of([seen(ONE[:2]), seen(ONE[2:], 0), seen(TWO)], BOX, [page(*ONE)], body(ONE))
    assert got.rows == ONE


def test_a_table_that_runs_on_below_the_frame_is_still_found():
    more = (*ONE, ("200 to 300", "8.5", "2.5"))
    got = best_of([seen(TWO), seen(more)], BOX, [page(*ONE)], body(ONE))
    assert got.rows == more


def test_without_words_on_the_page_the_stored_ones_decide():
    assert best_of([seen(TWO), seen(ONE)], BOX, [[]], body(ONE)).rows == ONE
