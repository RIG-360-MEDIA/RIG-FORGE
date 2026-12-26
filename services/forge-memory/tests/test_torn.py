"""Tables that run over a page turn: the later half gets its title and headings back, and two different tables are never made one."""

from forge_memory.search.torn import Piece, joined, whole

FIRST = ("Table-17 Minimum Setbacks and height permissible\n| S No | Plot Size (in Sq.m) | Parking provision | Height | Road width | Front | Other sides |\n|---|---|---|---|---|---|---|\n"
         "| 6 | 500 - 750 | Stilt floor | 15 | Above 12m | 4 | 3 |\n| 7 | 750 - 1000 | Stilt + one | 12 | All type of roads | 3 | 3 |")
LATER = ("\n|  |  | cellar floor | 15 | Up to 12m | 3 | 3.5 |\n|---|---|---|---|---|---|---|\n|  |  |  |  | Above 12m | 4 |  |\n"
         "| 8 | 1000 - 1500 | Stilt + 2 cellar floors | 18** | Above 12m & up to 18m | 3.5 | 5.0 |")


def test_the_later_half_gets_title_headings_and_the_cell_that_began_before():
    body = joined(FIRST, LATER)
    assert body.startswith("Table-17 Minimum Setbacks")
    assert "| 7 | 750 - 1000 | cellar floor | 15 | Up to 12m | 3 | 3.5 |" in body
    assert "| 8 | 1000 - 1500 | Stilt + 2 cellar floors | 18** | Above 12m & up to 18m | 3.5 | 5.0 |" in body
    assert body.count("---|---") == 3 and "500 - 750" not in body


def test_headings_printed_again_are_not_told_twice():
    body = joined("Table 3\n| Use | Area |\n|---|---|\n| Shop | 10 |", "| Use | Area |\n|---|---|\n| School | 20 |")
    assert body.count("| Use | Area |") == 1 and "| School | 20 |" in body


def test_another_table_is_never_joined():
    one = "Table 3\n| No | Use | Area |\n|---|---|---|\n| 1 | Shop | 10 |\n| 2 | School | 20 |"
    assert joined(one, "| No | Zone | Height |\n|---|---|---|\n| 1 | Core | 12 |") is None  # headings of its own
    assert joined(one, "| 1 | Core | 12 |\n|---|---|---|\n| 2 | Rest | 15 |") is None  # it counts from the start again
    assert joined(one, "| 3 | Core |\n|---|---|\n| 4 | Rest |") is None  # another number of columns
    assert joined(one, "Table 4\n| 3 | Core | 12 |\n|---|---|---|\n| 4 | Rest | 15 |") is None  # a title of its own
    assert joined(f"{one}\nNote: roads as above.", "| 3 | Core | 12 |\n|---|---|---|\n| 4 | Rest | 15 |") is None  # words closed the first one


def test_rows_without_numbers_go_on_only_when_their_columns_hold_the_same_kind_of_thing():
    one = "| Height | Road | Open space |\n|---|---|---|\n| 24 | 12 | 8 |\n| 36 | 18 | 10 |"
    assert "| Height | Road | Open space |" in joined(one, "| 48 | 24 | 12 |\n|---|---|---|\n| 60 | 30 | 14 |")
    assert joined(one, "| Hall | School 5 | none |\n|---|---|---|\n| Shop | 2 | none |") is None


def test_a_run_over_three_pages_and_a_stranger_behind_it():
    third = "| 9 | Above 1500 |  | 24 | 12mt and above | 7.0 | 7.0 |\n|---|---|---|---|---|---|---|"
    run = [Piece(1, -1, 7, 7, FIRST), Piece(2, 0, 8, 8, LATER), Piece(3, 1, 9, 9, third), Piece(4, 2, 9, 9, "| Use | Area |\n|---|---|\n| Shop | 10 |")]
    body, page, others = whole(run, 2)
    assert body and page == 7 and others == [1, 3]
    body, page, others = whole(run, 3)
    assert "| S No | Plot Size (in Sq.m) |" in body and page == 7 and others == [1, 2]
    assert whole(run, 1)[0] is None and whole(run, 4) == (None, 9, [])


def test_a_table_two_pages_further_is_another_one():
    assert whole([Piece(1, 0, 7, 7, FIRST), Piece(2, 1, 10, 10, LATER)], 2) == (None, 10, [])
