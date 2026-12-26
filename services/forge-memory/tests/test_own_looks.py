"""Our own small table reader in the place of the large one: what it may say alone, and what it may not."""

from collections import Counter

from forge_memory.read.look.decide import (
    DIFFERS,
    GOOD,
    PICTURE_ONLY,
    Decision,
)
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.store import Look
from forge_memory.read.own_looks import (
    NO_HEADINGS,
    OWN,
    cut_short,
    helps,
    jobs_of,
    strict,
    way,
    with_heads,
)

HEADS = ("Plot size", "Front", "Rear")
FIRST = Seen("first reader", 4, (HEADS, ("Up to 100", "1.5", "1.0"), ("Above 100", "3.0", "1.5")), 1)
OURS = Seen("second eyes", 4, FIRST.rows, 0)
TWO = ("second eyes", "first reader")


def test_the_headings_come_from_the_first_reader_when_both_read_the_same_words_there():
    assert with_heads(OURS, FIRST).heads == 1


def test_headings_with_other_words_are_not_taken_over():
    other = Seen("second eyes", 4, (("Plot size", "Rear", "Front"), *FIRST.rows[1:]), 0)
    assert with_heads(other, FIRST).heads == 0
    assert with_heads(OURS, None).heads == 0


def test_a_table_without_headings_is_never_sure():
    got = strict(Decision(GOOD, OURS, (), TWO, ""), FIRST)
    assert (got.state, got.why) == (DIFFERS, NO_HEADINGS)


def test_a_cell_that_was_cut_off_or_left_empty_stays_open():
    cut = Seen("second eyes", 4, (HEADS, ("Up to 100", "", "1.0"), ("Above 100", "3.0", "1.5")), 1)
    longer = Seen("first reader", 4, (HEADS, ("Up to 100", "1.5", "1.0"), ("Above 100", "3.0", "1.5 or 2.0 beside a road")), 1)
    assert cut_short(cut, longer) == {(1, 1), (2, 2)}
    got = strict(Decision(GOOD, cut, (), TWO, ""), longer)
    assert got.state == DIFFERS and got.open == ((1, 1), (2, 2))


def test_a_table_on_which_both_agree_stays_sure():
    assert strict(Decision(GOOD, with_heads(OURS, FIRST), (), TWO, ""), FIRST).state == GOOD


class Con:
    def __init__(self, rows):
        self.rows = rows

    def execute(self, sql, _):
        self.sql = sql
        return self

    def fetchall(self):
        return self.rows if "FROM piece p" in self.sql else [(4, "text")]


def test_a_look_of_the_large_model_is_never_done_again_and_an_unread_frame_waits():
    box = [1.0, 2.0, 3.0, 4.0]
    rows = [(1, "a", 9, [[4, box]], "look-1"), (2, "b", 9, [[4, box]], None), (3, "c", 9, [[4, [9.0, 9.0, 9.0, 9.0]]], None), (4, "d", 9, [[4, box]], way()), (5, "e", 9, [[4, box]], OWN + "older")]
    total = Counter()
    jobs = jobs_of(Con(rows), {"f.pdf": {4: [(tuple(box), "said")]}}, "words", way(), total)
    assert [piece for _, pieces, *_ in jobs for piece, *_ in pieces] == [2, 5]
    assert total == {"looked at by the large model": 1, "not read yet": 1, "done before": 1}


def test_only_a_sure_table_or_one_with_single_open_cells_is_kept():
    table = with_heads(OURS, FIRST)
    assert helps(Look(1, Decision(GOOD, table, (), TWO, "")))
    assert helps(Look(1, Decision(DIFFERS, table, ((2, 1),), TWO, "1 cells differ or are not proved")))
    for state, why in ((DIFFERS, NO_HEADINGS), (PICTURE_ONLY, "words of the page are in no cell")):
        assert not helps(Look(1, Decision(state, table, (), TWO, why)))
