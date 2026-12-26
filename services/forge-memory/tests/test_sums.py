"""Sums are done by code. Every figure that goes in must be proven, units must fit, and nothing is guessed."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.sums import OWN, CannotSum, Sum, calculate  # noqa: E402
from test_answer import hit  # noqa: E402

RATIO = hit(1, "Floor area ratio for residential plots shall be 1.5 and ground cover 60 percent.")
TABLE = hit(2, "Open spaces\n| Plot area | Front (m) | Rear (m) |\n|---|---|---|\n| 100 to 200 | 2.5 | 1.5 |\n| 200 to 300 | 3.0 | 2.0 |", kind="table")
CARS = hit(3, "One car space for every 75 sq.m of floor area. Approval is valid for 3 years from 14 March 2024.")
SOURCES = {1: RATIO, 2: TABLE, 3: CARS}
SAID = "My plot is 200 sq m, 10 m wide and 20 m deep. We kept 2.5 m in front. Built 460 sq m, 7 rooms."


def put(name, value, unit="", source=0, words=""):
    return {"name": name, "value": value, "unit": unit, "source": source, "words": words}


def run(formula, *inputs, unit="", what="Result", said=SAID, kind="own"):
    got = calculate({"kind": kind, "what": what, "formula": formula, "unit": unit, "inputs": list(inputs)}, SOURCES.get, said)
    return Sum(got.line.removesuffix(OWN), got.sources)


def named(kind, *inputs, said=SAID, what="Result", unit=""):
    return calculate({"kind": kind, "what": what, "formula": "", "unit": unit, "inputs": list(inputs)}, SOURCES.get, said).line


FAR = put("far", "1.5", "", 1, "Floor area ratio for residential plots shall be 1.5")


def test_a_floor_area_shows_its_figures_and_remembers_its_pages():
    got = run("plot * far", put("plot", "200", "sqm"), FAR, what="Floor area allowed")
    assert got.line == "Floor area allowed: 200 sqm × 1.5 = 300 sqm" and got.sources == (1,)


def test_a_percent_is_a_share():
    got = run("plot * cover", put("plot", "200", "sqm"), put("cover", "60", "percent", 1, "ground cover 60 percent"))
    assert got.line.endswith("= 120 sqm")


def test_what_is_left_after_open_spaces():
    front = put("front", "3.0", "m", 2, "| 200 to 300 | 3.0 | 2.0 |")
    rear = put("rear", "2.0", "m", 2, "| 200 to 300 | 3.0 | 2.0 |")
    assert run("deep - front - rear", put("deep", "20", "m"), front, rear).line.endswith("= 15 m")


def test_cars_are_rounded_up_only_when_asked():
    per = put("per", "75", "sqm", 3, "One car space for every 75 sq.m")
    assert run("ceil(built / per)", put("built", "460", "sqm"), per).line.endswith("= 7")
    assert "≈ 6.13" in run("built / per", put("built", "460", "sqm"), per).line


def test_a_check_says_yes_or_no():
    needed = put("needed", "3.0", "m", 2, "| 200 to 300 | 3.0 | 2.0 |")
    got = run("kept >= needed", put("kept", "2.5", "m"), needed, what="Front open space")
    assert got.line == "Front open space: 2.5 m ≥ 3 m: no"
    assert run("needed >= kept", put("kept", "2.5", "m"), needed).line.endswith(": yes")


def test_feet_and_gaj_are_turned_into_metres_by_code():
    assert run("plot", put("plot", "200", "gaj"), unit="sqm", said="200 gaj plot").line.endswith("≈ 167.23 sqm")
    assert run("road", put("road", "30", "ft"), unit="m", said="30 feet road").line.endswith("= 9.14 m") is False
    assert "≈ 9.14 m" in run("road", put("road", "30", "ft"), unit="m", said="30 feet road").line


def test_a_last_day_is_counted_on_the_calendar():
    start = put("start", "2024-03-14", "date", 3, "3 years from 14 March 2024")
    years = put("years", "3", "year", 3, "valid for 3 years")
    assert run("start + years", start, years).line.endswith("= 2027-03-14")


@pytest.mark.parametrize("formula, inputs, why", [
    ("plot * far", [put("plot", "250", "sqm"), FAR], "nobody said 250"),
    ("plot * far", [put("plot", "200", "sqm"), put("far", "2.5", "", 1, "Floor area ratio for residential plots shall be 1.5")], "not in the words"),
    ("plot * far", [put("plot", "200", "sqm"), put("far", "1.5", "", 1, "Floor area ratio in the core area is 1.5")], "do not stand"),
    ("plot * far", [put("plot", "200", "sqm"), put("far", "1.5", "", 9, "Floor area ratio")], "no source 9"),
    ("plot + wide", [put("plot", "200", "sqm"), put("wide", "10", "m")], "can not be added"),
    ("plot * 1.5", [put("plot", "200", "sqm")], "1.5 must be an input"),
    ("plot * far", [put("plot", "200", "sqm")], "far"),
    ("plot", [put("plot", "200", "sqm"), put("wide", "10", "m")], "wide"),
    ("plot", [put("plot", "200", "bigha")], "bigha"),
    ("plot / none", [put("plot", "200", "sqm"), put("none", "0", "")], "zero"),
    ("__import__('os')", [], "can not be read"),
    ("plot.real", [put("plot", "200", "sqm")], "can not be read"),
    ("plot ** rooms", [put("plot", "200", "sqm"), put("rooms", "7", "")], "can not be read"),
])
def test_what_is_not_proven_or_does_not_fit_is_refused(formula, inputs, why):
    said = SAID + " 0 of 200 bigha" if why in ("bigha", "zero") else SAID
    with pytest.raises(CannotSum, match=why):
        run(formula, *inputs, said=said)


def test_a_figure_that_is_hard_to_read_never_goes_into_a_sum():
    SOURCES[4] = hit(4, "| 200 to 300 | 3.0 or 30 (unclear) | 2.0 |", kind="table")
    with pytest.raises(CannotSum, match="hard to read"):
        run("front", put("front", "3.0", "m", 4, "| 200 to 300 | 3.0 or 30 (unclear) | 2.0 |"))


def test_a_result_can_go_into_the_next_sum():
    first = run("plot * far", put("plot", "200", "sqm"), FAR)
    SOURCES[5] = first.as_hit(5)
    got = run("floor / per", put("floor", "300", "sqm", 5, "= 300 sqm"), put("per", "75", "sqm", 3, "One car space for every 75 sq.m"))
    assert got.line.endswith("= 4") and got.sources == (5, 3)


def test_the_result_must_be_in_a_unit_that_fits():
    with pytest.raises(CannotSum, match="unit"):
        run("plot * far", put("plot", "200", "sqm"), FAR, unit="m")


# ---- sums with a name: the page must speak of the right thing, in the right unit

FACTS = {
    11: hit(11, "The maximum floor area ratio shall be 1.5. The ground cover shall not exceed 60 percent."),
    12: hit(12, "Side open space: minimum 2.5 m. The height shall not exceed 12 m."),
    13: hit(13, "Our client accepts a floor area ratio of 2.5.", origin="office", code="office"),
}
SOURCES.update(FACTS)
PLOT = put("plot", "200", "sqm")


def test_named_sums():
    assert named("floor_area", PLOT, put("ratio", "1.5", "", 11, "maximum floor area ratio shall be 1.5"), what="Floor area") == "Floor area: 200 sqm × 1.5 = 300 sqm"
    assert named("ground_cover", PLOT, put("share", "60", "percent", 11, "ground cover shall not exceed 60 percent")).endswith("= 120 sqm")
    front, rear = (put("takes", v, "m", 2, "| 200 to 300 | 3.0 | 2.0 |") for v in ("3.0", "2.0"))
    assert named("left_after", put("whole", "20", "m"), front, rear) == "Result: 20 m − 3 m − 2 m = 15 m"
    assert named("total", front, rear).endswith("= 5 m")
    assert named("is_enough", put("kept", "2.5", "m"), put("least", "2.5", "m", 12, "Side open space: minimum 2.5 m")).endswith(": yes")
    assert named("is_within", put("kept", "10", "m"), put("most", "12", "m", 12, "height shall not exceed 12 m")).endswith(": yes")
    assert named("how_many", put("amount", "460", "sqm"), put("per", "75", "sqm", 3, "One car space for every 75 sq.m")).endswith("= 7")
    assert named("last_day", put("start", "2024-03-14", "date", 3, "3 years from 14 March 2024"), put("period", "3", "year", 3, "valid for 3 years")).endswith("= 2027-03-14")


@pytest.mark.parametrize("kind, inputs, said, why", [
    ("floor_area", [PLOT, put("ratio", "60", "percent", 11, "ground cover shall not exceed 60 percent")], SAID, "floor area ratio"),
    ("floor_area", [PLOT, PLOT, put("ratio", "1.5", "", 11, "maximum floor area ratio shall be 1.5")], SAID, "needs these inputs"),
    ("left_after", [put("whole", "20", "m"), put("takes", "2.5", "m", 2, "| 100 to 200 | 2.5 | 1.5 |")], "My plot is 250 sq m, 20 m deep", "another plot size"),
    ("is_within", [put("kept", "2", "m"), put("most", "2.5", "m", 12, "Side open space: minimum 2.5 m")], "we kept 2 m", "opposite"),
    ("is_enough", [put("kept", "15", "m"), put("least", "12", "m", 12, "height shall not exceed 12 m")], "15 m high", "opposite"),
    ("floor_area", [PLOT, put("ratio", "1.5")], SAID + " ratio 1.5", "needs a source"),
    ("floor_area", [put("plot", "200", "sqm"), put("ratio", "1.5", "", 11, "maximum floor area ratio shall be 1.5")], "a plot of 200", "unit of 200"),
])
def test_right_figures_with_a_wrong_meaning_are_refused(kind, inputs, said, why):
    with pytest.raises(CannotSum, match=why):
        named(kind, *inputs, said=said)


def test_what_an_office_file_says_is_never_shown_as_the_rule():
    assert "not from a rule" in named("floor_area", PLOT, put("ratio", "2.5", "", 13, "accepts a floor area ratio of 2.5"))


def test_a_sum_without_a_name_says_so():
    line = calculate({"kind": "own", "what": "x", "formula": "plot * 2", "unit": "", "inputs": [PLOT]}, SOURCES.get, SAID).line
    assert line.endswith(OWN) and "400 sqm" in line


def test_a_row_copied_without_its_first_bar_still_knows_its_columns():
    table = "| Ground area | First storey (Rs) | Second and further storeys (Rs) |\n|---|---|---|\n| more than 100 but not above 250 | 200 | 400 per storey |"
    page = hit(9, table)
    row = "more than 100 but not above 250 | 200 | 400 per storey"
    takes = [{"name": "takes", "source": 1, "words": row, "value": value, "unit": "rs"} for value in ("200", "400", "400", "400")]
    done = calculate({"kind": "total", "what": "total_plan_fee", "formula": "", "unit": "rs", "inputs": takes}, lambda n: page, "")
    assert "total plan fee: 200 rs + 400 rs + 400 rs + 400 rs = 1400 rs" in done.line


WIDE = hit(10, "| Plot (sq.m) | FAR | Coverage (%) | Height (in m) | Front (in m) |\n|---|---|---|---|---|\n| 150 to 300 | 3.00 | 60 | 19.00 | 3.00 |", kind="table")


def test_a_ratio_has_no_unit_whatever_the_model_calls_it():
    said = "My plot is 200 sq m."
    plot, far = put("plot", "200", "sqm"), put("far", "3.00", "sqm", 10, "| 150 to 300 | 3.00 | 60 | 19.00 | 3.00 |")
    done = calculate({"kind": "own", "what": "Floor area", "formula": "plot * far", "unit": "sqm", "inputs": [plot, far]}, lambda n: WIDE, said)
    assert "200 sqm × 3 = 600 sqm" in done.line
    named_so = calculate({"kind": "floor_area", "what": "Floor area", "formula": "", "unit": "sqm", "inputs": [plot, {**far, "name": "ratio", "unit": "m"}]}, lambda n: WIDE, said)
    assert "= 600 sqm" in named_so.line


def test_the_unit_of_the_page_wins_over_the_one_the_model_wrote():
    high = put("a", "19.00", "ft", 10, "150 to 300 | 3.00 | 60 | 19.00")
    front = put("b", "3.00", "m", 10, "| 150 to 300 | 3.00 | 60 | 19.00 | 3.00 |")
    assert "19 m − 3 m = 16 m" in calculate({"kind": "difference", "what": "x", "formula": "", "unit": "m", "inputs": [high, front]}, lambda n: WIDE, "").line


def test_the_parts_of_a_total_may_carry_their_own_names():
    fee = [put(name, "60000", "rs", 11, "Rs. 60,000") for name in ("first tower", "second tower")]
    page = hit(11, "The fee for a tower shall be Rs. 60,000.")
    assert "120000 rs" in calculate({"kind": "total", "what": "x", "formula": "", "unit": "rs", "inputs": fee}, lambda n: page, "").line.replace(",", "")


def test_the_unit_that_the_person_said_wins_over_the_one_the_model_wrote():
    ratio = put("ratio", "1.5", "", 11, "maximum floor area ratio shall be 1.5")
    assert "200 gaj × 1.5" in named("floor_area", put("plot", "200", "sqm"), ratio, said="a 200 gaj plot") and "250.84 sqm" in named("floor_area", put("plot", "200", "sqm"), ratio, said="a 200 gaj plot")
    assert "20 m − 10 ft" in named("left_after", put("whole", "20", "m"), put("takes", "10", "m"), said="20 m deep, 10 feet kept")


def test_a_rate_per_square_foot_fits_an_area_in_square_feet_whichever_way_round_it_is_put():
    page = hit(12, "| Roof charge for 3 years | 300 per sq ft | 200 per sq ft |")
    inputs = [put("amount", "300", "rs per sqm", 12, "| Roof charge for 3 years | 300 per sq ft | 200 per sq ft |"), put("rate", "120", "sqm")]
    line = calculate({"kind": "fee", "what": "Roof charge", "formula": "", "unit": "rs", "inputs": inputs}, lambda n: page, "120 sq ft of roof").line
    assert line.endswith("= 36000 rs")


def test_a_limit_that_was_worked_out_before_is_a_limit():
    allowed = calculate({"kind": "floor_area", "what": "Floor area allowed", "formula": "", "unit": "sqm", "inputs": [
        put("plot", "250", "sqm"), put("ratio", "3.00", "", 10, "| 150 to 300 | 3.00 | 60 | 19.00 | 3.00 |")]}, lambda n: WIDE, "a plot of 250 sq m").as_hit(1)
    check = {"kind": "is_within", "what": "Floor area", "formula": "", "unit": "", "inputs": [put("kept", "1250", "sqm"), put("most", "750", "sqm", 1, "= 750 sqm")]}
    line = calculate(check, lambda n: allowed, "all floors 1250 sq m").line
    assert line == "Floor area: 1250 sqm ≤ 750 sqm: no"


# ---- the two sums that went wrong most often: the open spaces on both sides, and a yearly fee for several years

GAPS = hit(21, "| Plot area | Front (m) | Rear (m) | Each side (m) |\n|---|---|---|---|\n| 100 to 200 | 1.5 | 0.9 | 0.9 |", kind="table")
ROW = "| 100 to 200 | 1.5 | 0.9 | 0.9 |"
DEEP = "The plot is 10 m wide and 14 m deep (plot of 140 sq m)."


def _building(*gaps, said=DEEP):
    inputs = [put("width", "10", "m"), put("depth", "14", "m"), *(put(name, value, "m", 21, ROW) for name, value in gaps)]
    return calculate({"kind": "buildable", "what": "One floor at most", "formula": "", "unit": "", "inputs": inputs}, lambda n: GAPS, said).line


def test_what_may_be_built_inside_the_open_spaces_takes_both_sides_away():
    line = _building(("front", "1.5"), ("back", "0.9"), ("left", "0.9"), ("right", "0.9"))
    assert line == "One floor at most: (10 m − 0.9 m − 0.9 m) × (14 m − 1.5 m − 0.9 m) = 95.12 sqm"


def test_a_side_that_was_forgotten_is_asked_for():
    with pytest.raises(CannotSum, match="left.*right.*each side"):
        _building(("front", "1.5"), ("back", "0.9"), ("left", "0.9"))


def test_nothing_is_left_when_the_open_spaces_are_wider_than_the_plot():
    inputs = [put("width", "1.5", "m"), put("depth", "14", "m"), *(put(n, v, "m", 21, ROW) for n, v in (("front", "1.5"), ("back", "0.9"), ("left", "0.9"), ("right", "0.9")))]
    with pytest.raises(CannotSum, match="nothing is left"):
        calculate({"kind": "buildable", "what": "x", "formula": "", "unit": "", "inputs": inputs}, lambda n: GAPS, "a strip 1.5 m wide and 14 m deep")


YEARLY = hit(22, "(ii) Renewal fees per annum\n(iii) For Group/ Firm\nRs. 2000.00 (Two Thousand)")
ONCE = hit(23, "Fee for the permit of a firm\nRs. 2000.00 (Two Thousand)")
MONTHLY = hit(24, "Rent per month\nRs. 500 for a stall")


def _fee(page, value, words, years="3", unit="year", said="We renew for 3 years at one go"):
    inputs = [put("amount", years, unit), put("rate", value, "rs", 22, words)]
    return calculate({"kind": "fee", "what": "Renewal", "formula": "", "unit": "", "inputs": inputs}, lambda n: page, said).line


def test_a_yearly_fee_counts_once_for_every_year():
    assert _fee(YEARLY, "2000.00", "(iii) For Group/ Firm\nRs. 2000.00 (Two Thousand)") == "Renewal: 3 year × 2000 rs = 6000 rs"


def test_years_of_a_monthly_rent_are_counted_in_months():
    assert _fee(MONTHLY, "500", "Rs. 500 for a stall", "2", "year", "a stall for 2 years").endswith("= 12000 rs")


def test_a_fee_that_does_not_say_per_what_is_not_multiplied_with_years():
    with pytest.raises(CannotSum, match="for how long"):
        _fee(ONCE, "2000.00", "Rs. 2000.00 (Two Thousand)")


def test_one_figure_alone_is_no_total():
    with pytest.raises(CannotSum, match="at least two"):
        named("total", put("takes", "3.0", "m", 2, "| 200 to 300 | 3.0 | 2.0 |"))


FEES = hit(9, "Fees for building permission\n| Ground area | For the first storey | Second and subsequent storey |\n|---|---|---|\n"
              "| upto 100 sq. m | 100 | 200 per storey |\n| more than 100 sq.m but not exceeding 250 sq.m | 200 | 400 per storey |\n| more than 250 sq.m but not exceeding 500 sq.m | 400 | 800 per storey |", kind="table")


def test_a_bare_figure_from_a_table_stands_for_the_row_that_fits_the_person():
    parts = [put(name, value, "rs", 1, words) for name, value, words in (("first", "200", "200"), ("second", "400", "400 per storey"), ("third", "400", "400 per storey"))]
    ask = {"kind": "total", "what": "Fee", "formula": "200 + 400 + 400", "unit": "rs", "inputs": parts}
    assert "= 1,000 rs" in calculate(ask, {1: FEES}.get, "ground area of 180 sq m").line.replace("₹", "rs").replace("Rs", "rs").replace("1000", "1,000")
    twice = hit(9, FEES.body + "\n| for a school | 200 | 100 |", kind="table")
    with pytest.raises(CannotSum, match="do not stand"):  # two rows could be meant, so nothing is guessed
        calculate(ask, {1: twice}.get, "ground area of 180 sq m")


def test_a_figure_turned_into_itself_is_no_sum():
    with pytest.raises(CannotSum, match="nothing to work out"):
        named("change_unit", put("value", "2.5", "m"), unit="m")


STREET = [put("street_width", "8", "m"), put("yard_width", "3", "m")]


@pytest.mark.parametrize(("formula", "result"), [("2 * street_width + 2 * yard_width", "= 22 m"), ("street_width + yard_width", "= 11 m"), ("", "= 11 m"), ("street + yard", "= 11 m")])
def test_a_formula_beside_a_named_sum_is_never_dropped_without_a_word(formula, result):
    line = calculate({"kind": "total", "what": "Height", "formula": formula, "unit": "m", "inputs": STREET}, SOURCES.get, "The road is 8 m wide, 3 m are left in front.").line
    assert result in line and (OWN in line) == ("22" in result)
