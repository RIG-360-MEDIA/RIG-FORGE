"""What the picture reader writes, read with care: rows whose merged cells are said one row too short, and what is a heading."""

from forge_memory.read.look.written import rows_of


def test_a_merged_cell_said_one_row_too_short_reaches_the_short_row():
    rows, _, group = rows_of("<table><tr><td rowspan='2'>Public</td><td rowspan='2'>P1</td><td>School</td></tr><tr><td>Temple</td></tr><tr><td>Other</td></tr></table>")
    assert rows[2] == ("Public", "P1", "Other") and group[2][0] == group[0][0]


def test_a_short_row_without_a_merged_cell_above_stays_short():
    rows, _, _ = rows_of("<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>")
    assert rows[1] == ("c", "")


def test_a_heading_row_with_a_blank_or_plain_first_cell_is_a_heading():
    assert rows_of("<table><tr><td></td><th>Height</th><th>Fee</th></tr><tr><td>(i)</td><td>20</td><td>Nil</td></tr></table>")[1] == 1
    two = "<table><tr><td></td><td rowspan='2'>Need</td><th colspan='2'>Light</th></tr><tr><td></td><th>Area</th><th>Width</th></tr><tr><td>1</td><td>Size</td><td>744</td><td>15</td></tr></table>"
    assert rows_of(two)[1] == 2


def test_names_of_rows_are_no_heading():
    assert rows_of("<table><tr><th>Homes</th><td>1.5</td></tr><tr><th>Shops</th><td>2.5</td></tr></table>")[1] == 0
