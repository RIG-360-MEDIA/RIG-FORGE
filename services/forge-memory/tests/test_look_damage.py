"""What is wrong with a stored table, told from the table itself and from the words of its page."""

import pytest
from test_look_proof import page

from forge_memory.read.look.damage import damage, unlike
from forge_memory.read.look.judge import judge
from forge_memory.read.look.seen import Seen

HEAD = ("Plot size", "Front", "Rear")
GOOD = (HEAD, ("Up to 100", "1.5", "1.0"), ("100 to 200", "3.0", "1.5"))


def table(*rows, heads=1, **more):
    return Seen("a", 1, rows, heads, **more)


def test_a_good_table_has_no_damage():
    assert damage(table(*GOOD)) == []


@pytest.mark.parametrize("cell", ["3 - 5", "3.0 x 4.5", "1 000", "10,000", "2 or 3", "1:12", "1/8", "1, 2 & 3", "12.5 %", "2.5 m", "01.04.2020", "-", ""])
def test_cells_that_look_odd_but_are_right(cell):
    assert damage(table(HEAD, ("Up to 100", cell, "1.0"), ("100 to 200", "3.0", "1.5"))) == []


@pytest.mark.parametrize("cell,word", [("1.5 3.0 4.5", "several figures"), ("1.5 0", "broken"), ("O.5", "broken"), ("l.5", "broken"), ("1..5", "broken"), ("3 .0", "broken")])
def test_broken_cells_are_found(cell, word):
    said = damage(table(HEAD, ("Up to 100", cell, "1.0"), ("100 to 200", "3.0", "1.5")))
    assert len(said) == 1 and word in said[0] and "row 1" in said[0]


def test_no_headings_and_figures_as_headings():
    assert "no headings" in damage(table(*GOOD[1:], heads=0))[0]
    assert "figures" in damage(table(("Up to 50", "1.5", "1.0"), *GOOD[1:]))[0]
    assert "no heading" in damage(table(("Plot size", "Front", ""), *GOOD[1:]))[0]


def test_floors_and_years_may_be_headings():
    assert damage(table(("Use", "2021", "2031"), ("Homes", "40", "45"))) == []


def test_more_than_the_whole_plot_can_not_be_covered():
    said = damage(table(("Plot size", "Ground coverage (%)"), ("Up to 100", "750"), ("Above 100", "60")))
    assert "750" in said[0]


def test_a_table_that_starts_in_the_middle_of_a_sentence_is_torn():
    assert any("torn" in one for one in damage(table(("Use", "Rule"), ("", "of the plot and not more"), ("Homes", "none"))))


def test_the_page_tells_of_a_lost_row():
    lost = table(HEAD, GOOD[1])
    more = (*GOOD, ("Above 200", "4.5", "3.0"))
    verdict = judge(Seen("a", 1, (more[0], more[1], more[3]), 1), [page(*more)])
    assert damage(lost) == [] and any("in no cell" in one for one in damage(verdict.table, verdict))


def test_a_better_reading_shows_what_was_wrong_with_the_first():
    from forge_memory.read.look.damage import unlike
    assert unlike(table(*GOOD), table(*GOOD)) == []
    assert "rows" in unlike(table(*GOOD[:2]), table(*GOOD))[0]
    assert "columns" in unlike(table(*(row[:2] for row in GOOD)), table(*GOOD))[0]
    assert "row 2, column 2: 3.0 is 8.0" in unlike(table(*GOOD), table(HEAD, GOOD[1], ("100 to 200", "8.0", "1.5")))[0]
    assert "heading" in unlike(table(("Plot size", "Front", "Back"), *GOOD[1:]), table(*GOOD))[0]
    assert unlike(table(("Plot size", "Front.", "Rear"), *GOOD[1:]), table(*GOOD)) == []


def test_the_second_reading_says_what_is_wrong_with_the_first_one():
    from forge_memory.read.look.damage import faults
    from forge_memory.read.look.decide import (
        DIFFERS,
        GOOD,
        NO_TABLE,
        PICTURE_ONLY,
        Decision,
    )

    right = Seen("b", 1, (("Plot size", "Front"), ("Up to 100", "1.5"), ("Above", "3.0")), 1)
    pressed = Seen("a", 1, (("Plot size Front",), ("Up to 100 1.5",), ("Above 3.0",)), 1)
    assert faults([pressed], Decision(GOOD, right, (), (), "")) == ["1 columns, the page has 2"]
    assert faults([right], Decision(GOOD, right, (), (), "")) == []
    assert faults([right], Decision(DIFFERS, right, ((1, 1),), (), "")) == []  # a doubt is not a fault
    assert faults([right], Decision(NO_TABLE, None, (), (), "")) == ["running text, no table"]
    assert faults([pressed, pressed], Decision(GOOD, right, (), (), "")) == ["torn in 2 pieces"]
    assert "not borne out" in faults([right], Decision(PICTURE_ONLY, right, (), (), "why"))[0]


def test_another_spelling_of_the_same_words_is_no_damage_but_another_figure_is():
    page = Seen("model", 1, (("Section", "Subject", "Fine"), ("201", "Resistance to the Commissioner of drainage works", "100")), 1)
    typo = Seen("first", 1, (("TABLE", "TABLE", "TABLE"), ("Section", "Subject", "Fine"), ("201", "Resistance to the Commisioner of drainage works", "100")), 2)  # a stored table does not say which cells are merged
    assert unlike(typo, page) == []
    assert unlike(Seen("first", 1, (page.rows[0], ("201", "Resistance to the Commissioner of drainage works", "1000")), 1), page)
    assert unlike(Seen("first", 1, (page.rows[0], ("201", "Resistance to the Commissioner", "100")), 1), page)
    assert unlike(Seen("first", 1, (("Section", "Subject Fine", ""), page.rows[1]), 1), page) == ["other headings than the page"]


def test_a_condition_read_into_every_heading_is_damage():
    page = Seen("model", 1, (("Use", "Tank"), ("Shops", "5000")), 1, only_for="up to 15 metres")
    assert unlike(Seen("first", 1, (("Up to 15 metres",) * 2, ("Use", "Tank"), ("Shops", "5000")), 2), page) == ["other headings than the page"]
