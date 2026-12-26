"""Rows that a paper's file pressed into their first cell."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from forge_memory.answer.measures import column_units, table_top  # noqa: E402
from forge_memory.search.spread import spread_rows  # noqa: E402

TOP = "(i) आवासीय भवन\n| भूखण्ड क्षेत्रफल | सेट बैक (मीटर में) | सेट बैक (मीटर में) | सेट बैक (मीटर में) |\n| (वर्गमीटर में) | अग्र | पृष्ठ | पार्श्व |\n|---|---|---|---|\n"


def row(line: str) -> str:
    return spread_rows(TOP + line).split("\n")[-1]


def test_a_pressed_row_goes_back_under_its_columns() -> None:
    assert row("| 150 से अधिक व 300 तक 3.0 2.0 - |  |  |  |") == "| 150 से अधिक व 300 तक | 3.0 | 2.0 | - |"
    assert row("| Upto 300 3.0 2.0 1 .5 |  |  |  |") == "| Upto 300 | 3.0 | 2.0 | 1.5 |"
    assert row("| >9, <=12 0.2 0.2 NIL |  |  |  |") == "| >9, <=12 | 0.2 | 0.2 | NIL |"


def test_more_values_than_columns_or_a_filled_row_stay_as_they_are() -> None:
    for line in ("| Upto 4000 14.0 6.0 6.0 6.0 |  |  |  |", "| Terrazzo 25mm -- 71.0 0.014 0.80 |  |  |  |", "| 1 Above 18 m < 24 m 55% 2.50 1.50 4.00 |  |  |  |",
                 "| LPG dispenser 3m 3m - - |  |  |  |", "| Upto 300 | 3.0 | 2.0 | - |", "| 1 2 3 4 |  |  |  |", "| Note: see page 4 |  |  |  |", "| 9 Staircases - 1.0 - - |  |  |  |"):
        assert row(line) == line


def test_the_head_and_text_without_a_table_are_not_touched() -> None:
    head = "| Plot 1 2 3 |  |  |  |\n|---|---|---|---|\n| Upto 300 | 1 | 2 | 3 |"
    assert spread_rows(head) == head
    assert spread_rows("Leave 3 m open.") == "Leave 3 m open."


def test_a_row_that_stays_pressed_may_carry_the_unit_of_any_column() -> None:
    body = TOP + "| 150 से अधिक व 300 तक 3.0 2.0 1.0 0.5 |  |  |  |"
    assert column_units(body.split("\n")[-1], table_top(body))["3"] == {"sqm", "m"}
