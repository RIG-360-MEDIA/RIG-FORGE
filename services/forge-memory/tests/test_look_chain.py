"""One stored table from the raw answer to the decision, over one page and over several."""

from test_look_proof import page

from forge_memory.read.look.chain import finished, for_ruler, settled
from forge_memory.read.look.decide import GOOD, PICTURE_ONLY, Decision, decide
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen

HEAD = ("Plot", "Front", "Rear")
NUMBERS = ("(1)", "(2)", "(3)")


def decision(*rows, heads=1, words=None, **more):
    return decide(settled(judge(Seen("a", 1, rows, heads, **more), [page(*(words or rows))]), None), None)


def test_column_numbers_go_before_the_decision_and_marks_stay_right():
    got = decision(HEAD, NUMBERS, ("House", "1.5", "7.7"), words=(HEAD, NUMBERS, ("House", "1.5", "1.0")))
    assert got.table.rows == (HEAD, ("House", "1.5", "7.7")) and (1, 2) in got.open


def test_halves_become_one_table_with_the_marks_of_both():
    one = decision(HEAD, ("House", "1.5", "1.0"))
    two = decision(HEAD, ("Shop", "2.5", "7.7"), ("School", "3.5", "3.0"), words=(HEAD, ("Shop", "2.5", "2.0"), ("School", "3.5", "3.0")))
    got = finished([one, two])
    assert got.table.rows == (HEAD, ("House", "1.5", "1.0"), ("Shop", "2.5", "7.7"), ("School", "3.5", "3.0"))
    assert (2, 2) in got.open and (3, 2) not in got.open and got.state != GOOD


def test_halves_that_do_not_fit_keep_the_first_and_say_so():
    got = finished([decision(HEAD, ("House", "1.5", "1.0")), decision(("Use", "Taps"), ("Shop", "2"))])
    assert got.state == PICTURE_ONLY and "do not fit" in got.why


def test_the_form_of_the_ruler_marks_single_cells_only():
    got = for_ruler("T1", Decision(PICTURE_ONLY, Seen("a", 1, (HEAD, ("House", "1.5", "1.0")), 1, title="Set back"), ((1, 2),), (), "a row is missing"))
    assert got["unreadable"] == ["row 1 column 3"] and got["table_doubt"] == "picture only: a row is missing" and got["heads"] == [list(HEAD)] and got["rows"] == [["House", "1.5", "1.0"]]


def test_a_merged_open_cell_is_marked_in_every_row():
    t = Seen("a", 1, (HEAD, ("House", "1.5", "1.0"), ("House", "2.5", "2.0")), 1, group=((0, 1, 2), (3, 4, 5), (3, 6, 7)))
    assert for_ruler("T1", Decision("differs", t, ((1, 0),)))["unreadable"] == ["row 1 column 1", "row 2 column 1"]
