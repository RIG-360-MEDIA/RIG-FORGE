"""Rules from tables (gap D1): extraction is strict, verification reads the page."""
import math

from forge_ingest.pdf import PageData, Span
from forge_ingest.rules_extract import (TableIn, band_literal, classify, extract, parse_band, parse_value,
                                        single_table_only, table_claims, use_of, use_of_label, area_of, claim_rows)
from forge_ingest.rules_verify import printed_lines, verify

HEADER = [["Sl No.", "Use/activity", "Minimum Plot Size (m 2 )", "Maximum FAR", "Maximum Ground Coverage (Percent)", "Maximum Height (m)"]]


def table(rows, header=HEADER, caption="Table 24 Development Controls for Different Uses", context=None, tid="t1"):
    return TableIn("doc1", "sp73.pdf", 158, 158, caption, context or ["5 DEVELOPMENT CONTROLS"], header, rows, tid)


def test_bands():
    assert parse_band("up to 150") == (0.0, 150.0, True, True)
    assert parse_band(">150 to 300") == (150.0, 300.0, False, True)
    assert parse_band("Above 500") == (500.0, math.inf, False, False)
    assert parse_band("1200 and above") == (1200.0, math.inf, True, False)
    assert parse_band("12 m. and above but below 15 m.") == (12.0, 15.0, True, False)
    assert parse_band("Less than 400") == (0.0, 400.0, True, False)
    assert parse_band("401-4,000") == (401.0, 4000.0, True, True)
    assert parse_band("१५० से ३०० तक") == (150.0, 300.0, True, True)
    assert parse_band("401-4,000 1.25") is None  # a shifted cell is not a band
    assert parse_band("Residential") is None
    assert band_literal((0.0, 150.0, True, True)) == "(,150]"
    assert band_literal((150.0, math.inf, False, False)) == "(150,)"


def test_values_are_one_number_or_nothing():
    assert parse_value("1.80", "far")[0] == 1.8
    assert parse_value("2.50 (see Note)", "far") is None
    assert parse_value("No limit", "height") is None
    assert parse_value("1.25 60", "far") is None
    assert parse_value("35%", "ground_coverage")[0] == 35
    assert parse_value("140", "ground_coverage") is None
    assert parse_value("25", "far") is None
    p = parse_value("1.0 ECS/150 m 2 area of permissible FAR", "parking")
    assert p[0] == 1.0 and p[3]["perSqm"] == 150


def test_uses():
    assert use_of("(Other than Residential)") is None
    assert use_of("Residential") == "residential"
    assert use_of("Group housing") == "group_housing"
    assert use_of_label("Hospital in any system of medicine, nursing home") == "healthcare"
    # a long list of activities is not made "commercial" by "post office" at its end
    assert use_of_label("Community centre, club building, fire station, post office") is None


def test_extract_table_24():
    rows = [
        ["i)", "Residential", "", "", "", ""],
        ["", "a) Plotted", "50", "1.80", "75", "15.0"],
        ["", "b) Group housing", "3,000", "2.50 (see Note)", "35", "No limit"],
        ["", "c) Studio apartments", "2,000", "2.00", "35", "No limit"],
        ["iii)", "Industrial", "", "", "", ""],
        ["", "b) Light and service Industry", "Less than 400", "1.25", "60", "12.0"],
        ["", "", "401-4,000 1.25", "", "50", "15.0"],
        ["", "Above 12,001", "1.00", "", "40", "No limit"],
    ]
    cands, skips = extract(table(rows))
    got = {(c.use_type, c.sub_use, c.parameter): (c.value, band_literal(c.plot_area)) for c in cands}
    assert got[("residential", "Plotted", "far")] == (1.8, "[50,)")
    assert got[("group_housing", "Group housing", "ground_coverage")] == (35, "[3000,)")
    assert ("group_housing", "Group housing", "far") not in got  # "2.50 (see Note)"
    assert ("residential", "Studio apartments", "far") not in got  # label names no use
    assert got[("industrial", "Light and service Industry", "far")] == (1.25, "(,400)")
    # the shifted rows give nothing
    assert not [c for c in cands if c.row_index in (6, 7)]
    assert skips["number_in_label"] == 1 and skips["plot_band_unreadable"] == 1


def test_two_far_columns_are_ambiguous():
    header = [["Road width", "FAR (residential)", "FAR (commercial)"]]
    t = table([["9 to 12", "1.1", "1.5"]], header=header, caption="Residential FAR")
    assert all(c.role != "param" for c in classify(t))


def test_base_and_max_far_are_two_parameters():
    header = [["Road width", "Basic FAR", "Maximum FAR"]]
    t = table([["9 to 12", "1.1", "1.5"]], header=header, caption="Residential FAR")
    assert [c.parameter for c in classify(t) if c.role == "param"] == ["far", "far_max"]
    # a merged "Road Width (m) Base FAR" header: the lone "Max. FAR" is the maximum
    merged = table([["Marriage Hall (Built up)", ">18 - 24m", "2.0", "4.0"], ["Marriage Hall (Built up)", ">24 - 45m", "2.0", "7.0"]],
                   header=[["Use Types", "Road Width (m) Base FAR", "", "Max. FAR"]], caption="Public Amenities")
    assert [c.parameter for c in classify(merged) if c.role == "param"] == ["far_max"]


def test_built_up_and_new_areas_are_conditions():
    assert area_of("Group Housing (Built up)") == "built_up"
    assert area_of("Other Commercial (Non- Built)") == "non_built_up"
    assert area_of("Plotted (Built-up/Non-Built-up)") is None
    header = [["Use Types", "Road Width (m)", "Base FAR", "Max. FAR"]]
    rows = [["Group Housing (Built up)", "9 – 12m", "1.5", "2.0"], ["Group Housing (Non Built up)", "9 – 12m", "2.5", "3.0"]]
    cands, _ = extract(table(rows, header=header, caption="Group Housing"))
    assert {(c.parameter, c.conditions.get("area"), c.value) for c in cands} == {
        ("far", "built_up", 1.5), ("far_max", "built_up", 2.0), ("far", "non_built_up", 2.5), ("far_max", "non_built_up", 3.0)}
    assert all(c.road_width == (9.0, 12.0, True, True) for c in cands)


def test_room_heights_are_not_building_heights():
    header = [["Room", "Minimum Height (m)"]]
    cands, _ = extract(table([["Special ward for hospital", "3.6"]], header=header, caption="Hospital rooms"))
    assert cands == []


def test_same_parameter_in_two_tables_does_not_answer():
    rows = [["", "Hotels", "", "3.00", "30", "24.0"]]
    a, _ = extract(table(rows, tid="t1"))
    b, _ = extract(table([["", "Hotels", "", "1.80", "45", "15.0"]], tid="t2", caption="Table 69 Development Controls"))
    flags = {(c.table_id, c.parameter): ok for c, ok, _ in single_table_only(a + b)}
    assert flags[("t1", "far")] is False and flags[("t2", "far")] is False


def _page(lines, number=1):
    spans, y = [], 800.0
    for line in lines:
        x = 50.0
        for word in line.split():
            spans.append(Span(word, "F", x, y, x + 6 * len(word), y + 10, False))
            x += 6 * len(word) + 6
        y -= 14
    return PageData(number - 1, 600, 842, "\n".join(lines), spans, 0.0)


def test_verify_reads_the_printed_row():
    rows = [["", "a) Plotted", "50", "1.80", "75", "15.0"]]
    c = [x for x in extract(table(rows))[0] if x.parameter == "far"][0]
    page = _page(["i) Residential", "a) Plotted 50 1.80 75 15.0", "b) Group housing 3,000 2.50 35 No limit"])
    assert printed_lines(page)[1] == "a) Plotted 50 1.80 75 15.0"
    v = verify(c, {158: page})
    assert v.ok and v.page == 158
    # the figure from a neighbouring row, or a dropped cell, fails
    bad = _page(["a) Plotted 50 1.80 70 15.0"])
    assert not verify(c, {158: bad}).ok
    assert verify(c, {158: PageData(157, 600, 842, "", [], 1.0)}).reason == "no_text_layer"


def test_a_table_whose_rows_fail_still_blocks_another_table():
    # Residential FAR printed in two tables; if one table's rows cannot be
    # read, the other's rows must not answer alone.
    header = [["Use", "Road width (m)", "Base FAR"]]
    ok = table([["Residential", "9 to 12", "1.50"]], header=header, caption="FAR", tid="t1")
    broken = table([["Residential 2", "9 to 12 1.75", ""], ["Residential", "12 to 18", "1.75 (see note)"]],
                   header=header, caption="FAR", tid="t2")
    cands, _ = extract(ok)
    assert cands and extract(broken)[0] == []
    claims = {}
    for t in (ok, broken):
        for key in table_claims(t):
            claims.setdefault(key, set()).add(t.table_id)
    assert [flag for _, flag, _ in single_table_only(cands, claims)] == [False]


def test_tables_for_different_areas_or_fully_read_do_not_block():
    header = [["Use", "Road width (m)", "Base FAR"]]
    new = table([["Residential", "9 to 12", "1.50"]], header=header, caption="FAR in new areas", tid="t1")
    old = table([["Residential", "9 to 12", "1.75"]], header=header, caption="FAR in built-up areas", tid="t2")
    plain = table([["Residential", "9 to 12", "1.50"]], header=header, caption="FAR", tid="t3")
    def flags(tables):
        cands, claims, rows = [], {}, {}
        for t in tables:
            cands += extract(t)[0]
            for key, n in claim_rows(t).items():
                claims.setdefault(key, set()).add(t.table_id)
                rows[(t.table_id, key)] = n
        return [ok for _, ok, _ in single_table_only(cands, claims, rows)]
    assert flags([new, old]) == [True, True]
    # every row of both tables read: which applies is settled at answer time
    assert flags([new, plain]) == [True, True]
