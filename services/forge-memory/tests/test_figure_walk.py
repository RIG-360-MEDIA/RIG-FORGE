"""A program walks the table; the labels come from a stand-in. All tables are made up."""

from decimal import Decimal as D

import pytest
from made_figures import named, table

from forge_memory.figures.agree import copies_agree, printed_there, steps_fit
from forge_memory.figures.labels import ABOUT, BY_ROW, MADE_FOR, NOTHING, OTHER_CASE
from forge_memory.figures.steps import as_range
from forge_memory.figures.walk import ends_settled, last_name, walk


def read(one, labels):
    got = walk(one, labels)
    return copies_agree(ends_settled(steps_fit(got.entries, got.empty), got.empty)), got.gaps


def short(entries):
    return [(one.type.removeprefix("rules."), one.printed, one.unit, {**{name: as_range(step) for name, step in one.steps.items()}, **one.choices}, bool(one.why)) for one in entries]


GAPS = ["plot size", "front gap", "side gap", "rear gap"]


def test_one_entry_for_each_cell():
    one = table([["Plot size (sq m)", "Front (m)", "Side (m)", "Rear (m)"], ["up to 100", "1.5", "0", "1.0"], ["above 100 and up to 200", "3.0", "1.2", "1.5"], ["above 200", "4.5", "2", "3"]], title="Minimum setbacks for residential buildings")
    entries, gaps = read(one, named(GAPS))
    assert len(entries) == 9 and not gaps and not any(e.why for e in entries), [e.why for e in entries]
    assert short(entries)[3] == ("front_gap", "3.0", "m", {"plot": "(100,200]", "use": "residential"}, False)
    assert (entries[3].row, entries[3].col, entries[3].row_words, entries[3].col_words, entries[3].direction) == (2, 1, "above 100 and up to 200 | 3.0 | 1.2 | 1.5", "Front (m)", "at least")


def test_three_uses_and_six_columns_and_millimetres_that_can_not_be():
    one = table([["Use", "Front setback", "<", "Side and rear setback", "<", "Maximum height", "<"], ["^", "Existing building (in mm)", "New building (in m)"] + ["Existing building (in mm)", "New building (in m)"] * 2,
                 ["Residential", "1.2", "3", "0.9", "1.5", "15", "18"], ["Commercial", "1200", "3", "900", "1.5", "15000", "18"]], heads=2, title="Setbacks")
    old = "old or new building"
    entries, _ = read(one, named(["use of the building", ("front gap", old), ("front gap", old), ("side and rear gap", old), ("side and rear gap", old), ("greatest height", old), ("greatest height", old)]))
    assert len(entries) == 2 * (2 + 4 + 2)
    odd = [e for e in entries if any("millimetres" in why for why in e.why)]
    assert {e.printed for e in odd} == {"1.2", "0.9", "15"} and all(e.unit == "mm" and e.choices["use"] == "residential" for e in odd)  # seen, told, not put right
    assert all(not e.why for e in entries if e not in odd), [e.why for e in entries if e not in odd]
    assert {e.choices["old_new"] for e in entries} == {"old", "new"}


def test_a_merged_case_counts_for_all_its_rows_and_steps_begin_again():
    one = table([["Road width (m)", "Plot size (sq m)", "FAR"], ["up to 12", "up to 500", "1.5"], ["^", "above 500", "2.0"], ["above 12", "up to 500", "2.25"], ["^", "above 500", "2.5"]])
    entries, _ = read(one, named(["road width", "plot size", "floor area ratio"]))
    assert [s[3] for s in short(entries)] == [{"plot": "(,500]", "road": "(,12]", "kind": "basic", "use": "residential"}, {"plot": "(500,)", "road": "(,12]", "kind": "basic", "use": "residential"},
                                              {"plot": "(,500]", "road": "(12,)", "kind": "basic", "use": "residential"}, {"plot": "(500,)", "road": "(12,)", "kind": "basic", "use": "residential"}] and not any(e.why for e in entries), [e.why for e in entries]


def test_one_merged_cell_under_two_figures_is_not_ready():
    one = table([["Plot size (sq m)", "Front (m)", "Rear (m)"], ["up to 100", "1.5", "<"], ["above 100", "3", "2"]], title="Setbacks for residential buildings")
    entries, _ = read(one, named(["plot size", "front gap", "rear gap"]))
    assert [bool(e.why) for e in entries] == [True, True, False, False]


def test_a_heading_over_the_rows_names_their_use():
    one = table([["Plot size (sq m)", "Ground coverage (%)"], ["A. Residential", "<"], ["up to 500", "60"], ["above 500", "50"], ["B. Industrial", "<"], ["up to 500", "40"], ["above 500", "35"]])
    entries, _ = read(one, named(["plot size", "ground cover"]))
    assert [(e.choices["use"], e.printed, e.unit) for e in entries] == [("residential", "60", "percent"), ("residential", "50", "percent"), ("industrial", "40", "percent"), ("industrial", "35", "percent")]
    assert not any(e.why for e in entries), [e.why for e in entries]


def test_a_torn_table_takes_the_open_heading_from_the_page_before():
    first = table([["Plot size (sq m)", "FAR"], ["Industrial", "<"], ["up to 500", "1.0"]], piece=1, chain=1)
    second = table([["Plot size (sq m)", "FAR"], ["above 500", "1.5"]], piece=2, chain=1, above=last_name(first))
    found = [*walk(first, named(["plot size", "floor area ratio"])).entries, *walk(second, named(["plot size", "floor area ratio"])).entries]
    assert [e.choices["use"] for e in found] == ["industrial", "industrial"] and not any(e.why for e in steps_fit(found))


def test_figures_named_in_the_first_column():
    one = table([["Item", "Provision"], ["Maximum FAR", "2.0"], ["Maximum ground coverage", "40%"], ["Front setback", "9 m"], ["Officer", "Collector"]], title="Hospital buildings")
    entries, gaps = read(one, named([NOTHING, BY_ROW], {1: "floor area ratio", 2: "ground cover", 3: "front gap", 4: NOTHING}))
    assert [(s[0], s[1], s[2], s[3]["use"]) for s in short(entries)] == [("far", "2.0", "ratio", "hospital"), ("ground_cover", "40%", "percent", "hospital"), ("front_gap", "9 m", "m", "hospital")]
    assert not any(e.why for e in entries) and not gaps, [e.why for e in entries]


def test_plots_across_the_top():
    one = table([["Description", "Plot size", "<"], ["^", "Up to 500 sq m", "Above 500 sq m"], ["Front (m)", "3", "6"], ["Rear (m)", "2", "3"]], heads=2, title="Minimum setbacks for shops")
    entries, _ = read(one, named([NOTHING, (BY_ROW, "plot size"), (BY_ROW, "plot size")], {2: "front gap", 3: "rear gap"}))
    assert [s[:4] for s in short(entries)][:2] == [("front_gap", "3", "m", {"plot": "(,500]", "use": "shop"}), ("front_gap", "6", "m", {"plot": "(500,)", "use": "shop"})] and not any(e.why for e in entries), [e.why for e in entries]


def test_hindi_heads_and_digits():
    one = table([["क्र0", "भूखण्ड का क्षेत्रफल (वर्ग मी.)", "अग्र भाग (मी.)", "पृष्ठ भाग (मी.)"], ["१", "१०० तक", "१.५", "१.०"], ["२", "१०० से अधिक २०० तक", "३.०", "१.५"]], title="आवासीय भवनों हेतु न्यूनतम सेटबैक")
    entries, _ = read(one, named([NOTHING, "plot size", "front gap", "rear gap"]))
    assert [(e.num, e.printed, e.unit) for e in entries] == [(D("1.5"), "१.५", "m"), (D("1.0"), "१.०", "m"), (D("3.0"), "३.०", "m"), (D("1.5"), "१.५", "m")]
    assert as_range(entries[2].steps["plot"]) == "(100,200]" and not any(e.why for e in entries), [e.why for e in entries]


@pytest.mark.parametrize(("values", "units", "ready"), [(["150", "225"], {"percent"}, True), (["1.5", "2.25"], {"ratio"}, True), (["1.5", "225"], {"ratio", "percent"}, False)])
def test_far_as_percent_or_ratio(values, units, ready):
    one = table([["Plot size (sq m)", "FAR"], ["up to 500", values[0]], ["above 500", values[1]]])
    entries, _ = read(one, named(["plot size", "floor area ratio"]))
    assert {e.unit for e in entries} == units and all(bool(e.why) != ready for e in entries)


def test_parking_is_counted_for_something():
    one = table([["Use", "Parking standard (ECS per 100 sq m of floor area)"], ["Residential", "1.5"], ["Commercial", "3"]], title="Parking spaces")
    entries, _ = read(one, named(["use of the building", "number of parking places"]))
    assert [(e.num, e.unit, e.per, e.per_what) for e in entries][0] == (D("1.5"), "ecs", D(100), "sq m of floor area") and not any(e.why for e in entries), [e.why for e in entries]


def test_parking_places_in_a_basement_are_a_rule_of_their_own():
    one = table([["Use", "Parking standard (ECS per 100 sq m of floor area)"], ["Residential", "1.5"], ["Commercial", "3"]], title="Parking spaces in the basement")
    assert all(e.why for e in read(one, named(["use of the building", "number of parking places"]))[0])


# What the first run over real tables showed: each of these gave figures that were right on the page and wrong as an answer.
@pytest.mark.parametrize(("title", "word"), [
    ("Minimum setbacks", "for which use"), ("Table 4: Fire training institutes", "names something else"), ("Difference of FAR between the notifications", "another thing"),
    ("Setbacks for guest houses at the airport", "names something else"), ("Existing FAR and additional FAR of residential buildings", "bought or extra")])
def test_a_title_that_no_program_understands_keeps_all_figures_back(title, word):
    entries, _ = read(table([["Plot size (sq m)", "FAR"], ["up to 100", "1.5"], ["above 100", "2"]], title=title), named(["plot size", "floor area ratio"]))
    assert entries and all(any(word in why for why in e.why) for e in entries), [e.why for e in entries]


def test_a_college_for_firemen_is_not_every_college():
    entries, _ = read(table([["Category", "FAR"], ["College", "150"], ["Fire training college", "120"]], title="Development controls"), named(["use of the building", "floor area ratio"]))
    assert [bool(e.why) for e in entries] == [False, True], [e.why for e in entries]


@pytest.mark.parametrize("near", ["Guest house", "Coaching centre", "Dharamshala", "Nursing home", "Bank"])
def test_a_near_kind_is_not_filed_under_its_bigger_sister(near):
    names = named(["use of the building", "floor area ratio"])
    entries, _ = read(table([["Category", "FAR"], [near, "150"], ["School", "120"]], title="Development controls"), names)
    assert [bool(e.why) for e in entries] == [True, False] and all(e.why for e in read(table([["Category", "FAR"], ["Ground floor", "150"]], title=f"{near}s"), names)[0])
    both, _ = read(table([["Category", "FAR"], ["Hotel / Guest house", "150"]], title="Development controls"), names)
    assert [(e.choices["use"], e.why) for e in both] == [("hotel", ())]


def test_a_sorting_of_buildings_by_height_is_no_greatest_height():
    entries, _ = read(table([["Item", "Low", "High"], ["Height of the building", "up to 10 m", "up to 24 m"]]), named([NOTHING, BY_ROW, BY_ROW], {1: "greatest height"}))
    assert all(e.why for e in entries)


def test_a_remark_beside_the_figure_and_an_empty_cell():
    remark = table([["Use", "FAR", "Remarks"], ["Office", "150", "up to 25% more FAR for staff rooms"], ["Shop", "100", ""]], title="Development controls")
    assert [bool(e.why) for e in read(remark, named(["use of the building", "floor area ratio", NOTHING]))[0]] == [True, False]
    empty = table([["Plot size (sq m)", "Rear (m)"], ["up to 60", "0"], ["60 to 150", "-"], ["above 150", "3"]], title="Setbacks for residential buildings")
    entries, _ = read(empty, named(["plot size", "rear gap"]))
    assert not any(e.why for e in entries)  # a dash is no hole in the steps
    ends = table([["Plot size (sq m)", "Rear (m)"], ["0 to 60", "1"], ["60 to 150", "-"], ["above 150", "3"]], title="Setbacks for residential buildings")
    assert as_range(read(ends, named(["plot size", "rear gap"]))[0][0].steps["plot"]) == "[0,60)"  # exactly 60 belongs to neither row


def test_the_title_of_the_gaps_says_nothing_against_the_floor_area():
    one = table([["Plot size (sq m)", "Front (m)", "FAR"], ["up to 100", "1.5", "1.5"], ["above 100", "3", "2"]], title="Minimum setbacks for residential buildings")
    assert not any(e.why for e in read(one, named(["plot size", "front gap", "floor area ratio"]))[0])


def test_the_space_of_one_car_is_no_number_of_places():
    one = table([["Kind of parking", "Area in sq m per ECS"], ["Open", "23"], ["Basement", "32"]], title="Parking")
    entries, _ = read(one, named([OTHER_CASE, "number of parking places"]))
    assert all(e.why for e in entries)


@pytest.mark.parametrize(("change", "word"), [
    ({"title": "Setbacks in slum rehabilitation schemes"}, "special case"), ({"notes": ("Note: Front setback may be 1 m in old lanes.",)}, "note"), ({"only_for": "hill towns above 1500 m"}, "")])
def test_a_special_case_is_told_and_not_used(change, word):
    one = table([["Plot size (sq m)", "Front setback (m)"], ["up to 100", "1.5"], ["above 100", "3"]], **change)
    entries, _ = read(one, named(["plot size", "front gap"]))
    assert entries and all(any(word in why for why in e.why) for e in entries), [e.why for e in entries]


def test_a_star_keeps_the_figure_from_being_ready():
    entries, _ = read(table([["Plot size (sq m)", "FAR"], ["up to 100", "90*"], ["above 100", "120"]]), named(["plot size", "floor area ratio"]))
    assert [bool(e.why) for e in entries] == [True, False]


def test_a_wrong_label_is_caught_by_the_words_of_the_page():
    one = table([["Plot size (sq m)", "Rear (m)", "Fee (Rs)", "Existing FAR"], ["up to 100", "1.5", "200", "1.0"], ["above 100", "3", "300", "1.5"]], title="Setbacks")
    entries, _ = read(one, named(["plot size", "front gap", "greatest height", "floor area ratio"]))
    assert all(e.why for e in entries)


def test_a_column_with_cases_that_was_not_named():
    one = table([["Plot size (sq m)", "Road width (m)", "FAR"], ["up to 500", "up to 9", "1.5"], ["above 500", "above 9", "2"]])
    entries, _ = read(one, named(["plot size", NOTHING, "floor area ratio"]))
    assert all(any("not named" in why for why in e.why) for e in entries)


def test_no_unit_no_entry_and_the_place_is_told():
    entries, gaps = read(table([["Plot size (sq m)", "Front"], ["up to 100", "1.5"], ["above 100", "words"]], title="Setbacks"), named(["plot size", "front gap"]))
    assert not entries and [gap.why for gap in gaps] == ["its unit is not said", "words stand there instead of a figure"]


def test_other_tables_give_nothing():
    one = table([["Plot size (sq m)", "Front (m)"], ["up to 100", "1.5"]], title="Setbacks")
    assert not walk(one, named(["plot size", "front gap"], about=ABOUT[1])).entries
    assert all(e.why for e in walk(one, named(["plot size", "front gap"], made_for=MADE_FOR[2])).entries)


def test_a_ditto_repeats_the_cell_above():
    entries, _ = read(table([["Plot size (sq m)", "FAR"], ["up to 100", "1.5"], ["above 100", "-do-"]]), named(["plot size", "floor area ratio"]))
    assert [e.printed for e in entries] == ["1.5", "1.5"]


def test_two_copies_must_say_the_same():
    rows = [["Plot size (sq m)", "FAR"], ["up to 100", "1.5"], ["above 100", "2"]]
    other = [["Plot size (sq m)", "FAR"], ["up to 100", "150"], ["above 100", "250"]]
    names = named(["plot size", "floor area ratio"])
    both = copies_agree([*walk(table(rows, piece=1), names).entries, *walk(table(other, piece=2), names).entries])
    assert [bool(e.why) for e in both] == [False, True, False, True]  # 150 % is 1.5; 250 % is not 2


def test_a_hole_in_the_steps_is_told():
    entries, _ = read(table([["Plot size (sq m)", "FAR"], ["up to 100", "1.5"], ["150 to 200", "2"], ["above 200", "2.5"]]), named(["plot size", "floor area ratio"]))
    assert [bool(e.why) for e in entries] == [True, True, False]


def test_the_figure_must_stand_in_the_first_reading_too():
    entries = walk(table([["Plot size (sq m)", "FAR"], ["up to 100", "1.5"], ["above 100", "2.5"]]), named(["plot size", "floor area ratio"])).entries
    assert [bool(e.why) for e in printed_there(entries, {1: "up to 100 1.5 above 100 2.8"})] == [False, True]
