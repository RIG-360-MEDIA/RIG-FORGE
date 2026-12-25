"""What is written down of a second look, and how pieces of one table find each other."""

import json

import pytest

from forge_memory.read.lines import cells_of
from forge_memory.read.look.chain import finished
from forge_memory.read.look.decide import (
    DIFFERS,
    GOOD,
    NO_TABLE,
    PICTURE_ONLY,
    Decision,
)
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.store import (
    BROKE,
    Look,
    answers,
    body_of,
    chained,
    in_groups,
    look_of,
    row_of,
    safely,
    tables_said,
)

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


def test_a_row_cut_by_the_end_of_the_page_is_made_whole_in_the_first_piece():
    top = Seen("model", 4, (HEADS, ("6 persons", "195", "11 5"), ("10 persons", "Two doors that", "15")), 1, "Table 7")
    rest = Seen("model", 5, (("", "open outside", ""), ("12 persons", "250", "20")), 0, goes_on=True)
    one, two = chained([(11, 4, 4, good(top)), (12, 5, 5, good(rest))])
    assert one.decision.table.rows[-1] == ("10 persons", "Two doors that open outside", "15")
    assert two.decision.table.rows == (HEADS, ("12 persons", "250", "20")) and two.part_of == 11


def test_headings_printed_again_on_the_next_page_are_not_rows():
    rest = Seen("model", 5, (HEADS, ("Above 200", "4.5", "3.0")), 1, goes_on=True)
    two = chained([(11, 4, 4, good(TOP)), (12, 5, 5, good(rest))])[1]
    assert two.decision.table.rows == (HEADS, ("Above 200", "4.5", "3.0")) and two.part_of == 11 and two.decision.table.title == TOP.title


def test_cells_in_question_at_the_turn_are_open_in_the_piece_where_they_stand():
    top = Seen("model", 4, (HEADS, ("Homes", "1.5", "1.0"), ("Shops", "3.0", "1.5")), 1, "Table 7")
    rest = Seen("model", 5, (("Mills", "", "3.0"), ("Halls", "6.0", "4.5")), 0, goes_on=True)
    one = chained([(11, 4, 4, good(top)), (12, 5, 5, good(rest))])[0]
    assert one.decision.state == DIFFERS and (2, 2) in one.decision.open  # "1.5" and "3.0" in one cell: nobody can tell


def test_a_page_that_begins_with_the_rest_of_a_row_is_marked_alone_and_settled_with_its_first_half():
    top = Seen("model", 4, (("Use", "Height", "Side"), ("Homes", "less than", "1.0")), 1, "Table 7")
    rest = Seen("model", 5, (("", "12 m", ""), ("Shops", "15 m", "2.0"), ("Mills", "18 m", "3.0")), 0, goes_on=True)
    later = finished([good(rest)])
    assert later.state == DIFFERS and "cut row" in later.why
    one, two = chained([(11, 4, 4, good(top)), (12, 5, 5, later)])
    assert one.decision.table.rows[1] == ("Homes", "less than 12 m", "1.0") and two.decision.state == "good" and two.decision.why == ""


def test_an_answer_in_a_wrong_shape_counts_as_nothing_seen_and_stops_no_run():
    assert tables_said("some words, no table marks", 3) == [] and tables_said("NO TABLE", 3) == []


def test_a_paper_is_shared_out_in_groups_and_put_together_in_its_order():
    jobs = in_groups([("a.pdf", list(range(23)), {1: "text"}, {1: "x"}), ("b.pdf", [1], {}, {})], 10)
    assert [(job[0], len(job[1])) for job in jobs] == [("a.pdf", 10), ("a.pdf", 10), ("a.pdf", 3), ("b.pdf", 1)]


def test_a_table_with_headings_only_can_be_written_down():
    look = look_of(Look(11, Decision(DIFFERS, Seen("model", 4, (HEADS,), 1, "Table 7"), (), TWO, "only headings were read")))
    assert "Front" in look["body"] and look["state"] == DIFFERS


def test_a_table_the_program_breaks_on_is_shown_as_a_picture_and_said_aloud(capsys):
    def breaks():
        raise KeyError(4)

    got = safely(breaks, 11)
    assert got.state == PICTURE_ONLY and got.why == BROKE and got.table is None
    assert "11" in capsys.readouterr().err


def test_a_full_disk_still_stops_the_run():
    def breaks():
        raise OSError("no space left")

    with pytest.raises(OSError):
        safely(breaks, 11)


def test_a_table_that_can_not_be_written_down_does_not_stop_the_paper(monkeypatch):
    from forge_memory.read.look import store

    monkeypatch.setattr(store, "body_of", lambda *_: [][0])
    row = row_of(Look(11, good(TOP)))
    assert row["state"] == PICTURE_ONLY and row["why"] == BROKE and row["body"] == ""


def test_a_page_read_only_from_a_small_picture_is_remembered(tmp_path):
    lines = [{"file": "a.pdf", "page": 1, "said": "large", "dpi": 170}, {"file": "a.pdf", "page": 1, "said": "tiny", "dpi": 120},
             {"file": "a.pdf", "page": 2, "said": "tiny", "dpi": 120}, {"file": "a.pdf", "page": 3, "said": "tiny", "dpi": 120}, {"file": "a.pdf", "page": 3, "said": "large", "dpi": 150}]
    path = tmp_path / "answers.jsonl"
    path.write_text("\n".join(map(json.dumps, lines)), encoding="utf-8")
    assert answers(path) == ({"a.pdf": {1: "large", 2: "tiny", 3: "large"}}, {"a.pdf": {2}})


def test_items_after_the_page_turn_get_the_name_of_their_group():
    top = Seen("model", 4, (("Use", "Load"), ("Shops: a) street floor", "3.0"), ("b) upper floor", "6.0")), 1, "Table 3")
    rest = Seen("model", 5, (("c) stores", "20.0"), ("Offices", "10.0")), 0, goes_on=True)
    first, later = chained([(1, 4, 4, good(top)), (2, 5, 5, good(rest))])
    assert later.part_of == 1 and [row[0] for row in later.decision.table.body] == ["Shops: c) stores", "Offices"]
