"""Steps of a table: "up to 100", "above 100 and up to 200"."""

from decimal import Decimal as D

import pytest

from forge_memory.figures.steps import as_range, follow_on, in_base, misfits, settled, shared, step_of

OPEN = None


@pytest.mark.parametrize(("text", "low", "high", "with_low", "with_high"), [
    ("up to 100", None, 100, None, True), ("Upto 100 sq.m", None, 100, None, True), ("above 100 and up to 200", 100, 200, False, True), ("Above 100 sq.m. and upto 200 sq.m.", 100, 200, False, True),
    ("Above24", 24, None, False, None), ("9.0 m and below 15 m", 9, 15, None, False), ("9 and above but not exceeding 15", 9, 15, True, True), ("below 12 m", None, 12, None, False),
    ("100 to 200", 100, 200, None, None), ("100 - 200", 100, 200, None, None), ("24 m and above", 24, None, True, None), ("More than 1,50,000 sq m", 150000, None, False, None),
    ("not less than 18 m", 18, None, True, None), ("not exceeding 15 m", None, 15, None, True), ("500 sqm onwards", 500, None, True, None), ("> 500", 500, None, False, None),
    ("१०० वर्ग मीटर तक", None, 100, None, True), ("100 से अधिक 200 तक", 100, 200, False, True), ("१०० वर्ग मी. से अधिक", 100, None, False, None), ("12 मीटर से कम", None, 12, None, False),
    ("up to 100 sq m (1076 sq ft)", None, 100, None, True), ("Above 12.5 m but below 15 m", D("12.5"), 15, False, False), ("greater than 9 m and up to 12 m", 9, 12, False, True)])
def test_the_ends_and_whether_they_belong_to_it(text, low, high, with_low, with_high):
    got = step_of(text)
    assert got and (got.low, got.high, got.with_low, got.with_high) == (low, high, with_low, with_high) and not got.left


@pytest.mark.parametrize("text", ["100", "Residential", "", "2,00 to 3,00", "10, 20, 30", "200 to 100", "100 (unclear)", "all plots", "100 or 200", "Type 4"])
def test_what_is_no_clear_step_is_none(text):
    assert step_of(text) is None


def test_a_bare_figure_takes_the_word_of_its_heading():
    assert step_of("15", "Up to").high == 15 and step_of("15", "Height above (m)").low == 15 and step_of("15", "Height") is None


def test_other_words_in_the_cell_are_kept():
    assert "Corner" in step_of("Corner plots up to 100 sq m").left


def test_the_unit_comes_from_the_cell_or_from_above_or_it_is_not_known():
    assert in_base(step_of("up to 1 hectare"), "plot", "")[0].high == 10000
    assert in_base(step_of("up to 100"), "plot", "Plot size (sq m)")[0].high == 100
    assert in_base(step_of("up to 40 feet"), "road", "")[0].high == D("12.192")
    assert in_base(step_of("up to 100"), "plot", "Plot size")[0] is None
    assert in_base(step_of("up to 100"), "plot", "plot size in sq yards and sq m")[0] is None
    assert in_base(step_of("up to 60 मी"), "plot", "भूखण्ड का क्षेत्रफल (वर्ग मी.)")[0].high == 60


def test_steps_that_only_say_up_to_follow_each_other():
    got = follow_on([step_of(t) for t in ("up to 10", "up to 15", "up to 18")])
    assert [(s.low, s.high, s.with_low) for s in got] == [(None, 10, None), (10, 15, False), (15, 18, False)]
    got = follow_on([step_of(t) for t in ("above 10", "above 15")])
    assert [(s.low, s.high, s.with_high) for s in got] == [(10, 15, True), (15, None, None)]


def test_a_shared_end_that_nobody_claims_belongs_to_none():
    one, two = settled([step_of("100 to 200"), step_of("200 to 300")])
    assert not one.holds(D(200)) and not two.holds(D(200)) and one.holds(D(150)) and one.holds(D(100)) and two.holds(D(300))
    one, two = settled([step_of("up to 200"), step_of("200 to 300")])
    assert one.holds(D(200)) and not two.holds(D(200))
    assert [as_range(one), as_range(two)] == ["(,200]", "(200,300]"]


def steps(*texts):
    return [step_of(text) for text in texts]


def test_a_hole_and_an_overlap_are_seen_and_a_printed_step_is_none():
    assert misfits(steps("up to 100", "101 to 200", "above 200")) == {}
    assert misfits(steps("up to 12.00 m", "12.01 to 15.00 m")) == {}
    assert set(misfits(steps("up to 100", "150 to 200", "above 200"))) == {0, 1}
    assert set(misfits(steps("up to 100", "above 100 up to 250", "above 200"))) == {1, 2}
    assert misfits(steps("up to 100", "up to 100", "above 100")) == {}  # the same step in two rows


def test_two_conditions_on_one_measure_narrow_each_other():
    got = shared(step_of("above 100"), step_of("up to 200"))
    assert (got.low, got.high) == (100, 200) and shared(step_of("up to 100"), step_of("above 200")) is None
