"""Units, ranges and what the person told us, read by code."""

from __future__ import annotations

import pytest

from forge_memory.answer.measures import column_units, facts_of, misfit, parse_range, plot_from_sides, shorten_table, units_of

TOP = "| Plot area (sq.m) | Front (m) | Rear (m) |\n|---|---|---|"


@pytest.mark.parametrize("text, figure, unit", [
    ("not less than 3 m in front", "3", "m"), ("3.0 metres", "3", "m"), ("10 feet", "10", "ft"), ("a road of 30'", "30", "ft"),
    ("200 sq.m plot", "200", "sqm"), ("200 sq. mtrs.", "200", "sqm"), ("200 gaj", "200", "gaj"), ("200 square yards", "200", "gaj"),
    ("1200 sq ft", "1200", "sqft"), ("60%", "60", "percent"), ("60 per cent of the plot", "60", "percent"), ("3 to 4 m", "3", "m"),
    ("200 वर्ग मीटर", "200", "sqm"), ("९ मीटर चौड़ी सड़क", "9", "m"), ("within 30 days", "30", "day"), ("3 months", "3", "month"),
    ("Rs. 50 per sq.m", "50", "rs per sqm"), ("₹ 500", "500", "rs")])
def test_the_unit_of_a_figure(text, figure, unit):
    assert units_of(text)[figure] == {unit}


def test_a_bare_figure_has_no_unit():
    assert "7" not in units_of("Rule 7 of these rules")


@pytest.mark.parametrize("cell, low, high", [
    ("200 to 300", 200, 300), ("200-300", 200, 300), ("Above 100 and up to 200", 100, 200), ("Up to 100", 0, 100), ("Above 500", 500, None),
    ("Exceeding 100 but not exceeding 250", 100, 250), ("not exceeding 50", 0, 50), ("Less than 75 sq.m", 0, 75), ("100 से 200 तक", 100, 200),
    ("500 से अधिक", 500, None)])
def test_ranges(cell, low, high):
    assert parse_range(cell) == (low, high if high is not None else float("inf"))


@pytest.mark.parametrize("cell", ["3.0", "Residential", "", "200 sq.m (2152 sq.ft)"])
def test_no_range(cell):
    assert parse_range(cell) is None


def test_what_the_person_said():
    assert facts_of("My plot is 250 sq m on a 9 m wide road, height 12 m") == {"plot": 250.0, "road": 9.0, "height": 12.0}
    assert facts_of("200 gaj plot")["plot"] == pytest.approx(167.2, abs=0.1)
    assert facts_of("250 वर्ग मीटर का भूखंड, 9 मीटर सड़क") == {"plot": 250.0, "road": 9.0}
    assert facts_of("built up area 180 sqm") == {}


def test_two_plots_in_one_question_fix_no_row():
    assert "plot" not in facts_of("compare a plot of 100 sq m with a plot of 300 sq m")


def test_a_row_for_another_size_does_not_fit():
    facts = {"plot": 250.0}
    assert misfit("| 100 to 200 | 2.5 | 1.5 |", TOP, facts) and not misfit("| 200 to 300 | 3.0 | 2.0 |", TOP, facts)
    assert not misfit("| 100 to 200 | 2.5 | 1.5 |", TOP, {}) and not misfit("| 100 to 200 | 2.5 | 1.5 |", "| Kind | a | b |", facts)


def test_a_long_table_keeps_its_top_and_the_rows_that_fit():
    rows = [f"| {n * 100} to {n * 100 + 100} | {n}.5 | {n}.0 |" for n in range(1, 41)]
    short = shorten_table("Open spaces\n" + TOP + "\n" + "\n".join(rows), 600, {"plot": 3950.0})
    assert "Plot area (sq.m)" in short and "| 3900 to 4000 |" in short and "rows are left out" in short and len(short) < 800
    assert shorten_table("short text", 600, {}) == "short text"


def test_a_long_table_keeps_the_rows_that_speak_of_the_thing_asked_for():
    from forge_memory.answer.measures import shorten_table

    rows = [f"| {side} set back | {letter}) Plot area above {size} sq.m : {deep} m, {'words ' * 12} |" for side, deep in (("Front", 2.0), ("Side", 1.2), ("Rear", 1.1))
            for letter, size in zip("abcdefgh", range(100, 900, 100), strict=True)]
    short = shorten_table("\n".join(["| Items | As per regulations |", "|---|---|", *rows]), 900, {"plot": 250.0}, "gap at the back of the house minimum rear setback")
    assert "| Rear set back | a) Plot" in short and "Front" not in short and "rows are left out" in short
    chatty = "| Front set back | i) Where the plots on both sides have built up to the side, the back of the house keeps the set back of its neighbours |"
    short = shorten_table("\n".join(["| Items | As per regulations |", "|---|---|", chatty, *rows]), 900, {"plot": 250.0},
                          "How much gap at the back of the house? minimum rear setback, side and back yard distance")
    assert "| Rear set back | b) Plot" in short and "neighbours" not in short


@pytest.mark.parametrize("said, size", [
    ("My plot is 10 m wide and 14 m deep", 140), ("सेरछिप में प्लॉट 10 मीटर चौड़ा और 14 मीटर गहरा है", 140), ("30 x 40 feet plot in Patna", 111.48),
    ("plot ki chaudai 9 m aur lambai 20 m hai", 180), ("plot 12 m by 15 m, road 6 m", 180),
    ("200 sq m plot, 10 m wide and 20 m deep", None), ("ramp 1.2 m wide and 8 m long on my plot", None), ("a hall 10 m wide and 14 m deep", None),
    ("plot on a 9 m road, building 12 m high", None)])
def test_the_size_of_a_plot_from_its_sides(said, size):
    assert plot_from_sides(said) == size


def test_no_way_of_writing_a_figure_breaks_the_reading():
    import random

    from forge_memory.answer.check import _figures
    from forge_memory.answer.measures import bare_amounts, parse_range, shorten_table, units_of

    dice = random.Random(7)
    signs = ["2", "3", "7", "0", "10", "1,200", ",", ".", ", ", " m", " sq m", "-", " to ", "/", "Rs ", "%", "०", "५", " above ", "'", "x"]
    texts = ["2.3,4.7", "1.2.3", "1.,2", ",.", "2,3,4.5.6 m", *("".join(dice.choices(signs, k=dice.randint(1, 9))) for _ in range(4000))]
    for text in texts:
        units_of(text), parse_range(text), bare_amounts(text), _figures(text)
    table = "| Plot (sq m) | Gap |\n|---|---|\n" + "\n".join(f"| {text.replace('|', '')} | 2 |" for text in texts[:300])
    shorten_table(table, 200, {"plot": 200.0}, "front gap")


@pytest.mark.parametrize("title, units", [("rate in Rs. Per sq. m of built up area", {"rs", "rs per sqm"}), ("Fee per sq.ft", {"rs", "rs per sqft"}), ("Area in sq. m", {"sqm"}), ("Area per person in sq. m", {"sqm"})])
def test_a_price_for_an_area_is_money(title, units):
    top = f"| Town | {title} |"
    assert column_units("| A | 1000 |", top) == {"1000": units}


@pytest.mark.parametrize("row, out", [
    ("| Above 200 to 300 | 3.0 | 2.0 |", True), ("| 200 से अधिक व 300 तक | 3.0 | 2.0 |", True), ("| 200 and above | 3.0 | 2.0 |", False),
    ("| Above 100 to 200 | 2.5 | 1.5 |", False), ("| 200 to 300 | 3.0 | 2.0 |", False), ("| >= 200 | 3.0 | 2.0 |", False)])
def test_above_200_is_not_for_a_plot_of_200(row, out):
    assert misfit(row, TOP, {"plot": 200.0}) is out


@pytest.mark.parametrize("words", ["@ Rs.11/- (Rupees Eleven) per sq.ft. of covered area", "Rs. 11/- per sq. ft.", "Rs 11 (Rupees eleven only) per square foot"])
def test_a_rate_with_its_amount_in_words_is_still_a_rate(words):
    assert units_of(words) == {"11": {"rs per sqft"}}
