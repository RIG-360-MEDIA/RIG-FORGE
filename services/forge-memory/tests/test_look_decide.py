"""Same is good, different is looked at again, still different is shown as a picture only. Never a guess."""

from dataclasses import replace

from test_look_proof import ROWS, page, seen

from forge_memory.read.look.decide import DIFFERS, GOOD, PICTURE_ONLY, confirmed, decide
from forge_memory.read.look.judge import judge


def verdict(rows=ROWS, words=None, **more):
    return judge(seen(rows, **more), [page(*ROWS) if words is None else words])


def stored(rows=ROWS, words=None):
    return replace(verdict(rows, words), table=replace(seen(rows), reader="b"))


def sure(rows):
    return replace(judge(seen(rows), [page(*rows)]), table=replace(seen(rows), reader="b"))


def lacking(*texts):
    return [w for w in page(*ROWS) if w.text not in texts]


def changed(r, c, text):
    rows = [list(row) for row in ROWS]
    rows[r][c] = text
    return rows


def test_a_table_proved_by_its_page_is_good():
    got = decide(verdict(), None)
    assert got.state == GOOD and got.readers == ("a", "words of the page")


def test_two_readers_that_agree_settle_a_doubt():
    first = verdict(words=lacking("4.5"))
    got = decide(first, stored())
    assert first.doubts and got.state == GOOD and got.readers == ("a", "b")


def test_two_readers_that_differ_leave_the_cell_open():
    got = decide(verdict(words=lacking("4.5")), stored(changed(3, 1, "4.6")))
    assert got.state == DIFFERS and got.open == ((3, 1),)


def test_a_proved_table_is_doubted_where_a_proved_stored_one_says_something_else():
    got = decide(verdict(), sure(changed(1, 1, "7.5")))
    assert got.open == ((1, 1),) and got.state == DIFFERS


def test_a_stored_table_that_is_not_proved_changes_nothing():
    assert decide(verdict(), stored(changed(1, 1, "7.5"))).state == GOOD


def test_a_third_look_that_the_page_proves_wins():
    got = decide(verdict(words=lacking("4.5")), stored(changed(3, 1, "4.6")), third=verdict())
    assert got.state == GOOD and got.table.rows[3][1] == "4.5"


def test_many_open_cells_make_it_picture_only():
    got = decide(verdict(words=lacking("1.5", "3.0", "4.5")), None)
    assert got.state == PICTURE_ONLY


def test_a_few_open_cells_of_a_small_table_do_not_shut_the_proven_ones():
    """Two doubtful cells of a small table shut it as a whole, also the figures on which two readers agree."""
    got = decide(verdict(words=lacking("4.5", "7.5", "1.0")), stored(changed(1, 2, "7.0")))
    assert got.state == DIFFERS and got.open and len(got.readers) > 1 and (3, 1) not in got.open


def test_a_lost_row_is_never_only_a_few_open_cells():
    got = decide(verdict(ROWS[:2] + ROWS[3:]), None)
    assert got.state == PICTURE_ONLY and "3.0" in got.why


def test_nothing_seen_and_nothing_proved_keeps_the_stored_reading_with_its_doubts():
    got = decide(None, stored(words=lacking("4.5")))
    assert got.state == DIFFERS and got.table.rows == ROWS and got.open == ((3, 1),) and "no second reader" in got.why


def test_one_reader_alone_is_never_good_even_when_the_page_proves_its_words():
    got = decide(None, stored())
    assert got.state == DIFFERS and got.readers == ("b", "words of the page") and got.why.startswith("no second reader")


def test_a_poor_second_reading_leaves_open_only_where_it_differs():
    rows = tuple(tuple(row) for row in changed(3, 1, ""))
    got = decide(verdict(rows), stored())
    assert got.state == DIFFERS and got.table.rows == ROWS and got.open == ((3, 1),)


def test_a_lost_figure_marks_the_cell_where_it_stands_and_no_other():
    got = decide(verdict(changed(3, 1, "")), None)
    assert got.state == PICTURE_ONLY and got.open == ((3, 1),)


def test_a_blank_that_may_belong_to_the_cell_above_is_open():
    first = replace(verdict(), blank=((2, 2),))
    got = decide(first, None)
    assert got.state == DIFFERS and got.open == ((2, 2),)


def test_a_column_more_in_the_other_reading_does_not_matter():
    wider = [("", *row) for row in ROWS]
    assert (1, 1) in confirmed(seen(), seen(wider))


def test_a_proved_reading_with_fewer_columns_than_the_other_one_is_not_trusted():
    wide = tuple((*row, "9.9") for row in changed(3, 1, ""))
    assert decide(verdict(wide), stored()).state == PICTURE_ONLY


def test_a_reading_with_other_columns_is_compared_row_by_row():
    pressed = (("Plot size", "Front Rear"), ("Up to 100", "1.5 1.0"), ("100 to 200", "3.0 1.5"), ("Above 200", "4.5 3.0"))
    assert decide(verdict(), sure(pressed)).open == ()


def test_when_the_first_line_may_be_a_heading_it_is_said():
    line = "Waste units on sites"
    rows = ((line, line), ("More area", "3"))
    got = decide(judge(seen(rows, heads=0, group=((0, 0), (1, 2))), [page((line, ""), rows[1])]), None)
    assert got.state == DIFFERS and "heading" in got.why and got.open == ()


def test_a_table_of_one_column_is_never_simply_good():
    rows = (("Rule",), ("Homes 1.5",), ("Shops 2.5",))
    got = decide(judge(seen(rows), [page(*rows)]), None)
    assert got.state == DIFFERS and "one column" in got.why


def test_a_table_whose_headings_are_not_certain_is_not_good():
    from dataclasses import replace as other

    v = verdict()
    got = decide(other(v, table=other(v.table, doubt="the headings may go on below")), None)
    assert got.state == DIFFERS and "headings" in got.why


def test_headings_without_any_row_are_not_a_good_table():
    from dataclasses import replace as other

    v = verdict()
    assert decide(other(v, table=other(v.table, rows=v.table.rows[:1], group=())), None).state != GOOD
