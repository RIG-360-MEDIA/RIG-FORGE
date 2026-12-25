"""A table counts as standing on its page only when each cell can be found there, rows below rows and columns beside columns."""

from forge_memory.read.look.proof import prove
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.words import Word


def page(*lines, x=(0.1, 0.4, 0.6, 0.8), top=0.2, step=0.03):
    """Words of a printed table: one line per row, one text per column."""
    out = []
    for r, line in enumerate(lines):
        for c, text in enumerate(line):
            left = x[c]
            for word in text.split():
                out.append(Word(word, (left, top + r * step, left + 0.01 * len(word), top + r * step + 0.012)))
                left += 0.01 * len(word) + 0.006
    return out


ROWS = (("Plot size", "Front", "Rear"), ("Up to 100", "1.5", "1.0"), ("100 to 200", "3.0", "1.5"), ("Above 200", "4.5", "3.0"))


def seen(rows=ROWS, heads=1, **more):
    return Seen("a", 1, tuple(map(tuple, rows)), heads, **more)


def test_a_true_table_is_proved():
    got = prove(seen(), page(*ROWS))
    assert got.good and not got.strange and not got.lost


def test_a_figure_in_the_wrong_row_is_found():
    rows = [list(row) for row in ROWS]
    rows[1][1], rows[2][1] = rows[2][1], rows[1][1]
    assert not prove(seen(rows), page(*ROWS)).good


def test_two_columns_changed_are_found():
    rows = [(a, c, b) for a, b, c in ROWS]
    assert not prove(seen(rows), page(*ROWS)).good


def test_a_figure_that_is_not_on_the_page_is_named():
    rows = [*ROWS[:3], ("Above 200", "4.5", "3.5")]
    got = prove(seen(rows), page(*ROWS))
    assert not got.good and got.strange == ("3.5",)


def test_a_lost_row_is_named():
    got = prove(seen(ROWS[:2] + ROWS[3:]), page(*ROWS))
    assert not got.good and {"3.0", "1.5"} & set(got.lost)


def test_a_row_lost_at_the_foot_is_named_when_the_place_of_the_table_is_known():
    got = prove(seen(ROWS[:3], box=(0.08, 0.18, 0.95, 0.32)), page(*ROWS))
    assert not got.good and "4.5" in got.lost


def test_all_rows_in_one_cell_are_found():
    got = prove(seen((ROWS[0], ("Up to 100 100 to 200 Above 200", "1.5 3.0 4.5", "1.0 1.5 3.0"))), page(*ROWS))
    assert not got.good and got.squeezed


def test_a_merged_cell_may_stand_in_the_middle_of_its_rows():
    words = page(("Plot size", "Front", "Rear"), ("Up to 100", "1.5", ""), ("100 to 200", "3.0", "2.0"), ("Above 200", "4.5", ""))
    rows = (("Plot size", "Front", "Rear"), ("Up to 100", "1.5", "2.0"), ("100 to 200", "3.0", "2.0"), ("Above 200", "4.5", "2.0"))
    group = ((0, 1, 2), (3, 4, 5), (6, 7, 5), (8, 9, 5))
    assert prove(seen(rows, group=group), words).good


def test_a_figure_printed_once_and_said_to_count_twice_is_named():
    words = page(("Plot size", "Front"), ("Up to 100", "3.0"), ("100 to 200", ""))
    got = prove(seen((("Plot size", "Front"), ("Up to 100", "3.0"), ("100 to 200", "3.0"))), words)
    assert got.spread == ((1, 1),)


def test_a_cell_of_two_lines_beside_cells_of_one():
    words = [*page(("Use", "Width")), *[Word(t, (x, y, x + 0.05, y + 0.012)) for t, x, y in
             (("Assembly", 0.1, 0.25), ("halls", 0.1, 0.265), ("2.0", 0.4, 0.257), ("Schools", 0.1, 0.29), ("1.5", 0.4, 0.29))]]
    assert prove(Seen("a", 1, (("Use", "Width"), ("Assembly halls", "2.0"), ("Schools", "1.5")), 1), words).good


def test_gaps_in_figures_do_not_matter_for_the_place():
    words = page(("Area", "Parking"), ("1 000", "2"), ("2 500", "4"))
    got = prove(Seen("a", 1, (("Area", "Parking"), ("1000", "2"), ("2500", "4")), 1), words)
    assert got.good


def test_hindi_digits_are_the_same_figures():
    words = page(("क्षेत्रफल", "ऊंचाई"), ("१००", "१५"), ("२००", "१८"))
    assert prove(Seen("a", 1, (("क्षेत्रफल", "ऊंचाई"), ("100", "15"), ("200", "18")), 1), words).good


def test_a_slightly_crooked_page_is_still_proved():
    words = [Word(w.text, (w.box[0], w.box[1] + 0.02 * w.box[0], w.box[2], w.box[3] + 0.02 * w.box[0])) for w in page(*ROWS)]
    assert prove(seen(), words).good


def test_nothing_is_proved_without_words():
    got = prove(seen(), [])
    assert not got.good and got.strange


def test_a_heading_written_twice_but_printed_once_is_one_cell():
    rows = (("Use", "Schedule", "Schedule"), ("Use", "Day", "Night"), ("Shops", "1.00", "0.50"), ("Offices", "2.00", "0.10"))
    words = page(("", "Schedule", ""), ("Use", "Day", "Night"), ("Shops", "1.00", "0.50"), ("Offices", "2.00", "0.10"))
    assert prove(Seen("a", 1, rows, 2), words).good


def test_a_column_that_is_never_filled_is_no_column():
    rows = tuple((*row, "") for row in ROWS)
    assert prove(seen(rows), page(*ROWS)).good


def test_equal_figures_in_neighbour_rows_stay_their_own_when_each_is_printed():
    lines = (("Plot", "Front"), ("Up to 100", "3.0"), ("100 to 200", "3.0"), ("Above 200", "4.0"))
    got = prove(Seen("a", 1, lines, 1), page(*lines))
    assert got.good and len(got.places) == 8


def test_a_column_of_dashes_does_not_stop_the_proof():
    lines = (("Use", "Men", "Other"), ("Shops", "2", "-"), ("Offices", "4", "-"))
    assert prove(Seen("a", 1, lines[1:], 0), page(*lines[1:])).good


def test_a_column_in_a_script_the_reader_does_not_know_does_not_stop_the_figures():
    lines = (("कार्यालय", "2", "15"), ("दुकान", "4", "18"))
    words = [w for w in page(*lines) if w.text.isdigit()]
    got = prove(Seen("a", 1, lines, 0), words)
    assert not got.strange and not got.lost and got.words_found == 0


def test_square_metres_are_no_figure():
    from forge_memory.read.look.words import parts

    assert parts("100 m² and 12 m2") == ["100", "m", "and", "12", "m"]
    words = [*page(("Area", "Front")), Word("100", (0.1, 0.23, 0.13, 0.242)), Word("m", (0.136, 0.23, 0.146, 0.242)), Word("2", (0.147, 0.227, 0.151, 0.233)),
             Word("3.0", (0.4, 0.23, 0.43, 0.242))]
    assert prove(Seen("a", 1, (("Area", "Front"), ("100 m²", "3.0")), 1), words).good


def test_columns_with_the_same_figures_are_told_apart():
    lines = (("Hours", "Light", "Fan"), ("00-01", "0.10", "0.10"), ("01-02", "0.10", "0.10"), ("02-03", "0.50", "0.10"), ("03-04", "0.10", "0.50"))
    assert prove(Seen("a", 1, lines, 1), page(*lines)).good


def test_words_nobody_can_read_do_not_move_the_columns():
    lines = (("2.", "12 मीटर तथा 18 मीटर", "1000", "6", "18"), ("3.", "18 मीटर तथा 24 मीटर", "1500", "7.5", "30"), ("4.", "24 मीटर तथा 30 मीटर", "2000", "9", "-"))
    read = (("2.", "12 TT H 18 F", "1000", "6", "18"), ("3.", "18 TT 24", "1500", "7.5", "30"), ("4.", "24 F TT 30", "2000", "9", ""))
    got = prove(Seen("a", 1, lines, 0), page(*read, x=(0.05, 0.12, 0.5, 0.65, 0.8)))
    assert not got.strange and not got.lost and not got.crossed


def test_a_tall_heading_beside_two_short_ones_crosses_nothing():
    words = [Word(t, (x, y, x + 0.05, y + 0.012)) for t, x, y in
             (("Sanitary", 0.1, 0.2), ("unit", 0.1, 0.215), ("needed", 0.1, 0.23), ("Persons", 0.5, 0.2), ("Male", 0.4, 0.23), ("Female", 0.6, 0.23),
              ("Taps", 0.1, 0.26), ("2", 0.4, 0.26), ("3", 0.6, 0.26))]
    rows = (("Sanitary unit needed", "Persons", "Persons"), ("", "Male", "Female"), ("Taps", "2", "3"))
    assert prove(Seen("a", 1, rows, 2), words).good


def test_a_figure_cut_by_the_scan_reader_is_one_figure():
    words = [Word("Area", (0.1, 0.2, 0.15, 0.212)), Word("No", (0.4, 0.2, 0.43, 0.212)), Word("1", (0.1, 0.23, 0.107, 0.242)), Word("00", (0.108, 0.23, 0.125, 0.242)), Word("5", (0.4, 0.23, 0.41, 0.242))]
    assert prove(Seen("a", 1, (("Area", "No"), ("100", "5")), 1), words).good


def test_two_columns_pressed_into_one_are_found():
    words = [Word(t, (x, y, x + w, y + 0.012)) for t, x, y, w in
             (("Taps", 0.1, 0.2, 0.05), ("1", 0.40, 0.2, 0.02), ("2", 0.60, 0.2, 0.02), ("Baths", 0.1, 0.23, 0.05), ("3", 0.50, 0.23, 0.02), ("4", 0.60, 0.23, 0.02))]
    got = prove(Seen("a", 1, (("Taps", "1", "2"), ("Baths", "3", "4")), 0), words)
    assert got.pressed == (1,) and not got.good


def test_a_lost_row_of_words_only_is_found_too():
    lines = (*ROWS[:2], ("Stairs lifts and open balconies", "as decided", "by council"), *ROWS[2:])
    got = prove(seen(), page(*lines))
    assert not got.good and not got.lost and got.lost_words >= 8


def test_a_roman_one_read_as_a_figure_by_the_scan_reader_is_no_doubt_but_a_wrong_figure_is():
    printed = (("Class", "Front"), ("1", "3.0"), ("11", "4.5"))
    assert prove(seen((("Class", "Front"), ("I", "3.0"), ("II", "4.5"))), page(*printed)).good
    assert not prove(seen((("Class", "Front"), ("I", "3.0"), ("7", "4.5"))), page(*printed)).good


def test_a_thousand_cut_by_the_end_of_the_line_is_one_figure():
    words = page(("Plot", "Front"), ("from 1 001 to 2", "3.0"), ("000 m", ""), ("above 5", "4.5"))
    table = seen((("Plot", "Front"), ("from 1 001 to 2 000 m", "3.0"), ("above 5", "4.5")))
    assert prove(table, words).good


def test_a_cell_over_two_columns_with_several_lines_beside_another_one():
    x = (0.1, 0.3, 0.45, 0.6, 0.75)
    words = page(("Rule", "Light", "", "Heavy", ""), ("", "Area", "Width", "Area", "Width"), ("Size", "744", "15.5", "1800", "27.5"),
                 ("Homes", "if there is a", "", "if there is a", ""), ("", "yard as in 83", "", "yard as in 83", ""), ("Height", "15", "15", "18", "18"), x=x)
    long = "if there is a yard as in 83"
    rows = (("Rule", "Light", "Light", "Heavy", "Heavy"), ("Rule", "Area", "Width", "Area", "Width"), ("Size", "744", "15.5", "1800", "27.5"), ("Homes", long, long, long, long), ("Height", "15", "15", "18", "18"))
    group = ((0, 1, 1, 2, 2), (0, 3, 4, 5, 6), (7, 8, 9, 10, 11), (12, 13, 13, 14, 14), (15, 16, 17, 18, 19))
    got = prove(seen(rows, heads=2, group=group), words)
    assert got.good, got
