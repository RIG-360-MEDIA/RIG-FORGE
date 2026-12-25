"""What is written down of a second look, and how pieces of one table find each other."""

from forge_memory.read.lines import cells_of
from forge_memory.read.look.decide import (
    DIFFERS,
    GOOD,
    NO_TABLE,
    PICTURE_ONLY,
    Decision,
)
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.store import Look, body_of, chained, look_of

HEADS = ("Plot size", "Front", "Rear")
TOP = Seen("model", 4, (HEADS, ("Up to 100", "1.5", "1.0"), ("Above 100", "3.0", "1.5")), 1, "Table 5: Open space", "row houses", "metres", ("Note: corner plots differ.",))
REST = Seen("model", 5, (("Above 200", "4.5", "3.0"), ("Above 300", "6.0", "4.5")), 0, goes_on=True)
TWO = ("model", "words of the page")


def good(table):
    return Decision(GOOD, table, (), TWO, "")


def test_the_words_of_a_look_say_title_case_unit_and_notes_above_the_rows():
    body = body_of(TOP, ())
    above, heads, rows = cells_of(body)
    assert heads == 1 and rows[1] == ["Up to 100", "1.5", "1.0"]
    for said in ("Table 5: Open space", "row houses", "metres", "corner plots differ"):
        assert said in above


def test_an_open_cell_is_marked_and_its_figure_is_not_said():
    body = body_of(TOP, ((2, 1),))
    assert "3.0" not in body and cells_of(body)[2][2][1] == "(unclear)"


def test_a_bar_or_a_line_break_in_a_cell_does_not_break_the_table():
    odd = Seen("m", 1, (("A", "B"), ("x | y", "1\n2")), 1)
    assert cells_of(body_of(odd, ()))[2][1] == ["x / y", "1 2"]


def test_the_next_piece_of_a_table_gets_its_headings_title_and_unit():
    got = chained([(11, 4, 4, good(TOP)), (12, 5, 5, good(REST))])
    second = got[1]
    assert second.part_of == 11 and second.decision.state == GOOD
    assert second.decision.table.rows[0] == HEADS and second.decision.table.heads == 1
    assert (second.decision.table.title, second.decision.table.unit, second.decision.table.only_for) == ("Table 5: Open space", "metres", "row houses")
    assert got[0].part_of is None


def test_open_cells_move_down_when_headings_are_put_above_them():
    half = Decision(DIFFERS, REST, ((1, 2),), TWO, "1 cells differ")
    assert chained([(11, 4, 4, good(TOP)), (12, 5, 5, half)])[1].decision.open == ((2, 2),)


def test_a_table_of_figures_without_headings_is_not_good():
    alone = chained([(12, 5, 5, good(REST))])[0]
    assert alone.decision.state == DIFFERS and "headings" in alone.decision.why


def test_pieces_far_apart_or_of_another_shape_are_not_joined():
    assert chained([(11, 4, 4, good(TOP)), (12, 7, 7, good(REST))])[1].part_of is None
    narrow = Seen("model", 5, (("Above 200", "4.5"),), 0, goes_on=True)
    assert chained([(11, 4, 4, good(TOP)), (12, 5, 5, good(narrow))])[1].part_of is None


def test_a_later_part_of_a_table_that_is_not_settled_does_not_get_its_headings():
    doubt = Decision(PICTURE_ONLY, TOP, (), (), "words are missing")
    got = chained([(11, 4, 4, doubt), (12, 5, 5, good(REST))])[1]
    assert got.decision.state == DIFFERS


def test_a_look_keeps_cells_groups_and_faults():
    got = look_of(Look(11, good(TOP), None, ["torn in 2 pieces"]))
    assert got["state"] == GOOD and got["cells"]["rows"][1][1] == "1.5" and got["cells"]["heads"] == 1 and got["cells"]["open"] == []
    assert got["faults"] == ["torn in 2 pieces"]
    none = look_of(Look(12, Decision(NO_TABLE, None, (), (), "running text, no table"), None, []))
    assert none["body"] == "" and none["cells"] == {}
    only = look_of(Look(13, Decision(PICTURE_ONLY, TOP, (), (), "words are missing"), None, []))
    assert only["body"] == "" and only["why"]
