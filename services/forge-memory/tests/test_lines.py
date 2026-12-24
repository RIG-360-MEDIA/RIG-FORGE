"""Merged cells and tables over two pages, read from drawn lines."""

from __future__ import annotations

import pytest

np = pytest.importorskip("numpy")

from forge_memory.read.filled import spread  # noqa: E402
from forge_memory.read.lines import cells_of, fill, goes_on, grid_of, join, written  # noqa: E402

XS, ROW = [20, 120, 240, 380, 520], 50


def drawn(rows, gaps=(), open_top=()):
    """A table of 4 columns. gaps: (row line, column) where the line below a row is missing."""
    page = np.full((rows * ROW + 60, 560), 255, np.uint8)
    for line in range(rows + 1):
        for c in range(4):
            if (line, c) in gaps or (line == 0 and c in open_top):
                continue
            page[20 + line * ROW:22 + line * ROW, XS[c]:XS[c + 1] + 2] = 0
    for x in XS:
        page[20:22 + rows * ROW, x:x + 2] = 0
    return page, (20, 20, 522, 22 + rows * ROW)


def test_a_height_beside_four_rows_counts_for_all_four():
    grid = grid_of(*drawn(5, gaps={(k, c) for k in (2, 3, 4) for c in (0, 1, 3)}))
    rows = [["Plot", "Height", "Road", "Side"], ["", "", "up to 12", ""], ["1000 - 1500", "", "12 to 18", "5.0"], ["", "18", "18 to 24", ""], ["", "", "above 24", ""]]
    done = fill(rows, grid)
    assert done[1:] == [["1000 - 1500", "18", road, "5.0"] for road in ("up to 12", "12 to 18", "18 to 24", "above 24")] and done[0] == rows[0]


def test_nothing_is_filled_when_lines_and_words_do_not_fit():
    grid = grid_of(*drawn(3, gaps={(2, 0)}))
    rows = [["a", "b", "c", "d"], ["1", "2", "3", "4"], ["5", "6", "7", "8"]]
    assert fill(rows, grid) is None, "two texts in one drawn cell"
    assert fill(rows[:2], grid) is None, "another number of rows"
    assert fill([["a", "b", "c", "d"], ["1", "2", "3", "4"], ["", "", "", ""]], grid)[2] == ["1", "", "", ""], "an empty cell with its own lines stays empty"


def test_a_table_without_lines_is_left_alone():
    page = np.full((300, 560), 255, np.uint8)
    page[50:60, 40:60] = 0
    assert grid_of(page, (0, 0, 560, 300)) is None


def test_a_table_goes_on_over_the_page():
    before, after = grid_of(*drawn(2)), grid_of(*drawn(2, gaps={(1, 0), (1, 1)}, open_top=(0, 1)))
    assert after.open_top == (True, True, False, False) and goes_on(before, after)
    one, two = join([["Plot", "Parking", "Road", "Front"], ["750 - 1000", "Stilt + one", "all", "3"]], before, [["", "cellar floor", "up to 12", "3"], ["", "cellar floor", "above 12", "4"]], after)
    assert one[1] == ["750 - 1000", "Stilt + one cellar floor", "all", "3"]
    assert two == [["750 - 1000", "Stilt + one cellar floor", "up to 12", "3"], ["750 - 1000", "Stilt + one cellar floor", "above 12", "4"]]


def test_a_saved_table_is_read_and_written_the_same_way():
    body = "TABLE 17 Setbacks\n| Plot | Front |\n|---|---|\n| 50 |  |\n| 100 | 3 |"
    above, headings, rows = cells_of(body)
    assert (above, headings, rows) == ("TABLE 17 Setbacks", 1, [["Plot", "Front"], ["50", ""], ["100", "3"]]) and written(above, rows[:1], rows[1:]) == body
    assert cells_of("\n| Column 1 | Column 2 |\n|---|---|\n| a | b |") == ("", 0, [["a", "b"]])


def test_the_rest_of_a_table_on_the_next_page_gets_its_headings_and_the_cut_cells():
    from forge_memory.read.filled import Part, Whole, mended
    head = ["Plot", "Parking", "Road", "Front"]
    before, after = grid_of(*drawn(2)), grid_of(*drawn(2, gaps={(1, 0), (1, 1)}, open_top=(0, 1)))
    box = ((1, (0.0, 0.0, 1.0, 1.0)),)
    one = Part(1, 5, "Table 17\n" + "\n".join(["| Plot | Parking | Road | Front |", "|---|---|---|---|", "| 750 - 1000 | Stilt + one | all | 3 |"]), box)
    two = Part(2, 6, "\n" + "\n".join(["|  | cellar floor | up to 12 | 3 |", "|---|---|---|---|", "|  |  | above 12 | 4 |"]), ((2, box[0][1]),))
    first = Whole((one,), [head], [["750 - 1000", "Stilt + one", "all", "3"]], (before,))
    second = Whole((two,), [["", "cellar floor", "up to 12", "3"]], [["", "", "above 12", "4"]], (after,))
    got = mended([first, second])
    assert got.pop(1).endswith("| 750 - 1000 | Stilt + one cellar floor | all | 3 |"), "the first half gets the whole cell too"
    assert got == {2: "Table 17\n| Plot | Parking | Road | Front |\n|---|---|---|---|\n| 750 - 1000 | Stilt + one cellar floor | up to 12 | 3 |\n| 750 - 1000 | Stilt + one cellar floor | above 12 | 4 |"}
    assert mended([first, None]) == {} and 1 not in mended([second])


def test_a_typed_page_is_right_about_its_own_rows_when_the_words_are_the_same():
    from forge_memory.read.filled import Part, Whole, mended
    grid = grid_of(*drawn(3))
    page = [["Plot", "Road 9 m", "Road 12 m", "Side"], ["100", "3", "4", "1"], ["200", "3", "5", "2"]]
    read = [["100", "", "3 4", "1"], ["200", "", "3 5", "2"]]
    part = Part(1, 5, "\n| Plot | Road 9 m | Road 12 m | Side |\n|---|---|---|---|\n| 100 |  | 3 4 | 1 |\n| 200 |  | 3 5 | 2 |", ((1, (0.0, 0.0, 1.0, 1.0)),))
    assert mended([Whole((part,), page[:1], read, (grid,), (page,))])[1].endswith("| 100 | 3 | 4 | 1 |\n| 200 | 3 | 5 | 2 |")
    other = [*page[:2], ["200", "3", "6", "2"]]
    assert "| 6 |" not in str(mended([Whole((part,), page[:1], read, (grid,), (other,))])), "a page with other words is not this table"


def test_a_long_text_stands_once_and_a_figure_in_every_row():
    from forge_memory.read.filled import _long_once
    long = "words " * 40
    assert _long_once([["18", long, long], ["18", long, "x"]]) == [["18", long, ""], ["18", "", "x"]]


def test_only_a_row_that_numbers_the_columns_is_left_out():
    from forge_memory.read.filled import only_labels
    assert only_labels(["(A)", "(B)", "(C)"]) and only_labels(["1", "2", "3", "4"]) and only_labels(["(i)", "(ii)"]) and only_labels(["", ""])
    assert not only_labels(["1", "5", "3"]) and not only_labels(["10", "3", "4"]) and not only_labels(["1", "Bathroom"]) and not only_labels(["2", "3"])


def test_the_same_words_and_the_very_same_figures():
    from forge_memory.read.filled import _same_words
    page = [["Width", "Cor-ridor", "2.40"]]
    assert _same_words([["Width Corridor", "2.40"]], page)
    assert not _same_words([["Width Corridor", "2.40"]], [["Width", "Corridor", "2-40"]]) and not _same_words([["Width Corridor", "2.45"]], page) and not _same_words([["Width Corridor", "24"]], page) and not _same_words([["Doors", "2.40"]], page)


def test_a_table_that_would_lose_a_figure_stays_as_it_was():
    from forge_memory.read.filled import Part, Whole, _parts
    part = Part(1, 5, "\n| Plot | Front |\n|---|---|\n| 100 | 2 . 50 |\n| 200 | 3 |", ((1, (0.0, 0.0, 1.0, 1.0)),))
    whole = Whole((part,), [["Plot", "Front"]], [], ())
    assert 1 in _parts(whole, [["Plot", "Front"]], [["100", "2.50"], ["200", "3"]], "", False)
    assert _parts(whole, [["Plot", "Front"]], [["100", "2.50"], ["200", "4"]], "", False) == {}


def test_the_words_above_a_table_from_the_start_of_a_sentence_and_not_twice():
    from forge_memory.read.leads import last_lines

    long = "An older sentence that is not wanted here at all. " * 12 + "To build two more floors with TDR, keep the setbacks given below:"
    got = last_lines(long, "Rule 167")
    assert got.endswith("keep the setbacks given below:") and got.startswith("An older sentence") and len(got) <= 420
    assert last_lines("Table 5\nParking in shops, as given below:", "Chapter 3 > Table 5") == "Parking in shops, as given below:"


def test_a_table_is_searched_with_the_sentence_above_it():
    from forge_memory.read.save import with_leads

    rows = [(1, "clause", "Rule 6", "(15) The following widths shall be kept for each corridor:\nTABLE 9", "en", 1), (2, "table", "Rule 6", "| Hospital | 2.40 |", "en", 1), (3, "table", "Rule 6", "| Hall | 3.0 |", "en", 2),
            (4, "clause", "Rule 7", "Every shop needs a door.", "en", 2), (5, "table", "Rule 7", "| a | b |", "en", 2)]
    got = {row[0]: row[2] for row in with_leads(rows)}
    assert "corridor" in got[2] and "corridor" in got[3] and got[5] == "Rule 7" and got[1] == "Rule 6"


def test_the_title_printed_again_on_the_next_page_does_not_push_the_sentence_away():
    from forge_memory.read.save import with_leads

    rows = [(1, "clause", "", "Table-17 the following shall be substituted, namely,-", "en", 1), (2, "table", "", "Table-17 Setbacks\n| Plot | Front |", "en", 1), (3, "clause", "", "Table-17  setbacks", "en", 2),
            (4, "table", "", "| 750 | 3 |", "en", 2), (5, "clause", "", "Table-18 Heights", "en", 3), (6, "table", "", "| 15 | 3 |", "en", 3)]
    got = {row[0]: row[2] for row in with_leads(rows)}
    assert "substituted" in got[4] and "substituted" not in got[6] and "Table-18" in got[6]


HEAD = "| No. | Areas | a | b | c |\n|---|---|---|---|---|\n"


@pytest.mark.parametrize("row, want", [("| 1 | Big towns |  |  | 500 1000 2000 |", "| 1 | Big towns | 500 | 1000 | 2000 |"), ("| 1 | Big towns | 500 1,000 2000 |  |  |", "| 1 | Big towns | 500 | 1,000 | 2000 |"),
                                       ("| 1 | Big towns |  | 500 1000 |  |", None), ("| 1 | Big towns | 7 | 500 1000 |  |", "| 1 | Big towns | 7 | 500 | 1000 |"), ("| 1 | Big towns |  | 500 to 1000 |  |", None),
                                       ("| 1 | Big towns | 1 2 | 3 4 |  |", None)])
def test_figures_crowded_into_one_cell_are_put_into_their_columns_only_when_the_count_fits(row, want):
    assert spread(HEAD + row) == (HEAD + want if want else None)
