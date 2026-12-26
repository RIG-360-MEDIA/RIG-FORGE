"""Does the rule fit the case? Made-up rules and cases: each rule stands on its page, and only some are for the person who asks."""

from __future__ import annotations

from datetime import date

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.check import check
from forge_memory.answer.fits import case_of, fit, is_their_case, ranges_in
from forge_memory.answer.uses import suits, uses_in
from forge_memory.read.ask import NoAnswer
from forge_memory.search.found import Hit
from test_answer import TABLE, StandFinder, StandModel, reply, says


def page(body, heading="", kind="clause", lead="", paper="Sample Building Rules", piece=1):
    return Hit(piece, "f1", 4, [], paper, date(2020, 3, 5), heading, "5", kind, body, "text", "latest", "", None, False, lead=lead)


USES = page("Parking\n| Use | One car space for every |\n|---|---|\n| Schools | 200 sq m |\n| Shops | 50 sq m |\n| Hospitals | 100 sq m |", kind="table")
SIZES = page("| Floors | Plots up to 200 sq m | Plots 200 to 500 sq m | Plots above 500 sq m |\n|---|---|---|---|\n| Front open space | 1.8 | 3.1 | 4.6 |", kind="table")
ACROSS = page("| Road width | Residential | Commercial | Industrial |\n|---|---|---|---|\n| 12 m | 1.75 | 2.4 | 1.1 |", kind="table")

OTHER_CASE = [  # rule, the words quoted, figures of the point, question
    (page("For plots above 500 sq m the front open space is 4.5 m."), None, ["4.5"], "Front gap for my 180 sq m plot?"),
    (page("On roads up to 9 m wide no building may be higher than 10 m."), None, ["10"], "How high on a plot at an 18 m wide road?"),
    (page("In case of buildings exceeding 15 m in height two staircases are needed."), None, ["2"], "House of 9 m height, how many staircases?"),
    (page("The front open space is 6 m.", heading="Chapter 4 > High-rise buildings"), None, ["6"], "Front gap for a house of 8 m height?"),
    (page("The front open space is 3 m.", heading="Table for low-rise buildings"), None, ["3"], "Front gap for a tower of 45 m height?"),
    (page("The side open space is 3 m.", heading="Part 3 > Industrial buildings"), None, ["3"], "Side gap for my house on a 300 sq m plot?"),
    (page("The side open space is 3 m.", heading="Part 3 > Residential buildings"), None, ["3"], "Side gap for a hospital?"),
    (page("One stair is enough for every hostel."), None, ["1"], "How many stairs for a cinema hall?"),
    (page("The cover is 60 percent for all buildings other than residential buildings."), None, ["60"], "Ground cover of a bungalow?"),
    (page("The height is 11 m.", heading="Additions and alterations to existing buildings"), None, ["11"], "How high may I build a new house?"),
    (USES, "| Schools | 200 sq m |", ["200"], "Car spaces for a shop of 400 sq m?"),
    (USES, "| Shops | 50 sq m |", ["50"], "Car spaces for a hospital?"),
    (SIZES, "| Front open space | 1.8 | 3.1 | 4.6 |", ["4.6"], "Front gap for a plot of 250 sq m?"),
    (SIZES, "| Front open space | 1.8 | 3.1 | 4.6 |", ["1.8"], "Front gap, plot 700 sq m?"),
    (ACROSS, "| 12 m | 1.75 | 2.4 | 1.1 |", ["2.4"], "FAR for a factory on a 12 m road?"),
    (page("| Storeys | Cover |\n|---|---|\n| 3 | 50 |", heading="Table 4", lead="For plots above 1000 sq m the following counts:", kind="table"), "| 3 | 50 |", ["50"], "Cover on a 300 sq m plot with 3 floors?"),
    (page("५०० वर्ग मीटर से अधिक के भूखण्ड पर सामने 6 मीटर। भूखण्ड 500 वर्ग मीटर से अधिक पर 6 मीटर"), None, ["6"], "200 वर्ग मीटर के प्लॉट पर सामने कितनी जगह?"),
    (page("The gap is 5 m.", heading="Rules for commercial zone"), None, ["5"], "Gap for a plot in the industrial zone?"),
    (page("FAR is 3.", heading="Hotels"), None, ["3"], "FAR for a primary school?"),
    (page("For plots between 100 sq m and 250 sq m the rear gap is 1.5 m."), None, ["1.5"], "Rear gap, my plot is 90 sq m"),
]
SAME_CASE = [
    (page("For plots above 500 sq m the front open space is 4.5 m."), None, ["4.5"], "Front gap for my 800 sq m plot?"),
    (page("The height of the building shall not exceed 15 m on roads up to 9 m wide."), None, ["15"], "How high on a plot at a 9 m wide road?"),
    (page("The height of a building shall not be more than 15 m."), None, ["15"], "I want to build 18 m high, is this allowed?"),
    (page("Every plot shall have a road of not less than 9 m."), None, ["9"], "My road is 6 m wide. What is asked?"),
    (page("The side open space is 3 m.", heading="Part 3 > Residential buildings"), None, ["3"], "Side gap for a bungalow?"),
    (page("The side open space is 3 m.", heading="Part 3 > Institutional buildings"), None, ["3"], "Side gap for a nursing home?"),
    (page("Every dwelling needs a kitchen of 5 sq m."), None, ["5"], "How large must the kitchen of a flat be?"),
    (page("The cover is 60 percent for all buildings other than residential buildings."), None, ["60"], "Ground cover of a shop?"),
    (USES, "| Shops | 50 sq m |", ["50"], "Car spaces for a shop of 400 sq m?"),
    (USES, "| Hospitals | 100 sq m |", ["100"], "Car spaces for a nursing home?"),
    (SIZES, "| Front open space | 1.8 | 3.1 | 4.6 |", ["3.1"], "Front gap for a plot of 250 sq m?"),
    (ACROSS, "| 12 m | 1.75 | 2.4 | 1.1 |", ["1.1"], "FAR for a factory on a 12 m road?"),
    (page("For plots up to 200 sq m 1.5 m, for plots above 200 sq m 3 m."), None, ["3"], "Rear gap for 350 sq m plot?"),
    (page("The front open space is 6 m.", heading="Chapter 4 > High-rise buildings"), None, ["6"], "Front gap for a tower of 45 m height?"),
    (page("The parapet is 1 m high."), None, ["1"], "How high is the parapet of a factory?"),
    (page("The gap is 3 m.", heading="Residential, commercial and industrial buildings"), None, ["3"], "Gap for a warehouse?"),
    (page("A hotel needs a lift.", heading="Commercial buildings"), None, [], "Does a guest house need a lift?"),
]


def of(rule, words, figures, question):
    return fit(words or rule.body, rule, case_of(question), figures)


@pytest.mark.parametrize("rule, words, figures, question", OTHER_CASE)
def test_a_rule_for_another_case_can_not_carry_the_answer(rule, words, figures, question):
    assert of(rule, words, figures, question).against


@pytest.mark.parametrize("rule, words, figures, question", SAME_CASE)
def test_a_rule_for_this_case_passes(rule, words, figures, question):
    assert not of(rule, words, figures, question).against


@pytest.mark.parametrize("rule, question, kind", [
    (page("For plots above 500 sq m the front open space is 4.5 m."), "Front gap for my house?", "plot"),
    (page("The front open space is 6 m.", heading="High-rise buildings"), "Front gap for an office?", "height"),
    (page("FAR is 4.", heading="Transit Oriented Development"), "FAR on my 400 sq m plot?", "scheme"),
    (page("The side open space is 3 m.", heading="Group housing"), "Side gap for a residential building?", "use"),
    (page("The front gap is 1 m.", heading="Setbacks in the core area"), "Front gap on a 150 sq m plot?", "scheme"),
    (page("The gap may stay.", heading="Existing buildings"), "What gap do I need?", "new_or_old"),
])
def test_what_the_person_did_not_say_is_kept_as_a_condition(rule, question, kind):
    got = fit(rule.body, rule, case_of(question), [])
    assert not got.against and kind in [what for what, _ in got.unsure]


def test_a_scheme_that_is_asked_for_is_no_condition():
    rule = page("FAR is 4.", heading="Transit Oriented Development")
    assert not fit(rule.body, rule, case_of("FAR near the metro station?"), ["4"]).unsure


def test_a_special_case_that_is_the_persons_own_is_none():
    assert is_their_case("High-Rise Buildings", case_of("On a 34 m tall tower, how much setback?"))
    assert is_their_case("Industrial plots up to 2025 sq.m", case_of("Factory on a 1500 sq m plot"))
    assert not is_their_case("access for disabled people", case_of("How wide is the door of a shop?"))
    assert not is_their_case("plots above 500 sq m", case_of("House on a 200 sq m plot"))


def test_a_group_let_off_in_a_proviso_does_not_make_the_rule_a_special_one():
    words = "Lift shall be provided for buildings above 10 meters height in case of apartment building: Provided that provision of lift for EWS/LIG houses with a height less than 15 meters shall not be insisted upon."
    asked = case_of("4 storey apartment block, about 13 m high. From what height is a lift compulsory?")
    assert "scheme" not in [kind for kind, _ in fit(words, page(words), asked, ["10"]).unsure]
    assert "scheme" in [kind for kind, _ in fit("The front gap for affordable housing is 1 m.", page("The front gap for affordable housing is 1 m."), asked, ["1"]).unsure]


def test_a_tower_is_no_low_risk_building():
    title = "Minimum setbacks for other than low-risk buildings"
    assert is_their_case(title, case_of("45 मीटर ऊँचा अपार्टमेंट बना रहे हैं। चारों तरफ कितना सेटबैक?"))
    assert not is_their_case(title, case_of("Setback for a house 9 m high?"))


def test_a_limit_is_no_condition():
    assert ranges_in("The height of the building shall not exceed 15 m.") == []
    assert ranges_in("The plot shall not be less than 200 sq m.") == []
    assert [(one.what, one.low, one.high) for one in ranges_in("for plots above 100 sq m and up to 300 sq m")] == [("plot", 100, 300)]


def test_uses_are_read_in_three_ways_of_typing():
    assert "house" in uses_in("mere ghar ke liye") and "shop" in uses_in("दुकान के लिए") and "school" in uses_in("a primary school")
    assert uses_in("our office files on the flat roof") == frozenset()
    assert "residential" not in uses_in("a shop in the residential zone")
    assert suits(frozenset({"clinic"}), frozenset({"institutional"})) == "yes"
    assert suits(frozenset({"residential"}), frozenset({"group housing"})) == "narrower"


def test_the_check_refuses_it_and_says_why():
    good, wrong = check([{"source": 1, "words": "For plots above 500 sq m the front open space is 4.5 m.", "text": "Leave 4.5 m in front."}],
                        [OTHER_CASE[0][0]], "Front gap for my 180 sq m plot?")
    assert good == [] and "180" in wrong[0] and "plot" in wrong[0]


# What the reader sees of it

def told(pages, *answers, question, holds=()):
    model = StandModel(*answers)
    model.holds = list(holds)
    return reply(StandFinder(pages), model, question)


def test_a_rule_of_a_special_project_alone_is_no_answer_but_a_question():
    got = told([page("FAR is 4.", heading="Transit Oriented Development")], says("The FAR is 4.", "FAR is 4."), question="FAR on my 400 sq m plot?")
    assert got.status == "ask" and got.missing == "transit zone (TOD)" and "Is that your case?" in got.text and "FAR is 4" in got.text


def test_beside_the_general_rule_the_special_one_says_for_whom_it_is():
    both = {"verdict": "answer", "detail": "", "parts": [{"words": "FAR is 2.", "source": 1, "text": "The FAR is 2."}, {"words": "FAR is 4.", "source": 2, "text": "The FAR is 4."}]}
    got = told([page("FAR is 2."), page("FAR is 4.", piece=2, heading="Transit Oriented Development")], both, question="FAR on my 400 sq m plot?")
    lines = got.text.split("\n")
    assert got.status == "answered" and lines[0] == "The FAR is 2." and lines[1].startswith("Only if this is your case, for “transit zone (TOD)”")


def test_a_condition_nobody_spoke_of_stands_in_front_of_the_figure():
    rule = page("For plots above 500 sq m the front open space is 4.5 m.")
    got = told([rule], says("Leave 4.5 m in front.", rule.body), question="Front gap for my house?")
    assert got.text.startswith("Only if this is your case, plot size “above 500 sq m”: Leave 4.5 m")
    got = told([rule], says("On plots above 500 sq m leave 4.5 m in front.", rule.body), question="Front gap for my house?")
    assert got.text == "On plots above 500 sq m leave 4.5 m in front.", "a point that says it itself is left as it is"


def test_a_row_that_hangs_on_what_was_not_said_is_asked_back():
    first, second = "| 100 to 200 | 2.5 | 1.5 |", "| 200 to 300 | 3.0 | 2.0 |"
    cases = {"verdict": "depends", "detail": "plot", "parts": [{"words": first, "source": 1, "text": "100 to 200 sq m: 2.5 m"}, {"words": second, "source": 1, "text": "200 to 300 sq m: 3.0 m"}]}
    got = told([page(TABLE, kind="table")], says("Leave 3.0 m in front.", second), cases, question="Front gap for my house?")
    assert got.status == "ask" and got.missing == "plot size" and [part.text for part in got.parts] == ["100 to 200 sq m: 2.5 m", "200 to 300 sq m: 3.0 m"]


def test_an_answer_nobody_looked_at_twice_says_so():
    class Slow(StandModel):
        def ask(self, system, question, form, *, longest=1500):
            if "looks" in form["properties"]:
                raise NoAnswer("too slow")
            return super().ask(system, question, form, longest=longest)

    got = reply(StandFinder([page("The front gap is 3 m.")]), Slow(says("It is 3 m.", "The front gap is 3 m.")), "Front gap?")
    assert got.status == "answered" and "not double-checked" in got.warnings[0]


SLABS = "| Plot area (sq.m) | FAR (%) |\n|---|---|\n| Above 50 to 150 | 200 |"


def test_the_title_right_above_a_table_says_for_whom_its_rows_are():
    shops = page(f"(ii) Commercial\n{SLABS}", heading="6.3 Proportion of the site", kind="table")
    asked = lambda said: fit("| Above 50 to 150 | 200 |", shops, case_of(said), ["200"])  # noqa: E731
    assert asked("FAR for a house on a 120 sq m plot?").kind == "use"
    assert any("ommercial" in words for _, words in asked("FAR on a 120 sq m plot?").unsure)  # nobody said for what: told, never silent
    assert not asked("FAR for a shop on a 120 sq m plot?").unsure


SMALL_LAW = "| Parameter | Permissible Limits |\n|---|---|\n| Minimum Site area | 200 sq. meters |\n| Maximum Ground Coverage | 40% of Net Plot Area |"


def test_a_table_in_a_paper_of_changes_that_names_no_building_carries_no_answer_alone():
    case = case_of("How much of my 200 sq m house plot may I cover?")
    row = "| Maximum Ground Coverage | 40% of Net Plot Area |"
    changed = page(SMALL_LAW, kind="table", lead="This clause is substituted by following:", paper="Sample Building Rules: change of 2019-12-31")
    assert any(kind == "scheme" for kind, _ in fit(row, changed, case, ["40"]).unsure)
    # The same table in the rules themselves, or with the kind of building said above it, is read as before.
    assert not fit(row, page(SMALL_LAW, kind="table", lead="The limits are these:"), case, ["40"]).unsure
    named = page(SMALL_LAW, kind="table", lead="Clause 4.12, residential plotted, is substituted by following:", paper="Sample Building Rules: change of 2019-12-31")
    assert not any(kind == "scheme" for kind, _ in fit(row, named, case, ["40"]).unsure)


def test_a_rate_of_parking_is_no_width_of_a_street():
    table = page("| Floor area of the flat | Off-street parking spaces at the rate of |\n|---|---|\n| Up to 75 sq m | 1 for every 2 dwelling units |\n| 75 to 185 sq m | 1 for every dwelling unit |\n| 185 to 300 sq m | 1.5 for every dwelling unit |", kind="table")
    got = fit("| Up to 75 sq m | 1 for every 2 dwelling units |\n| 75 to 185 sq m | 1 for every dwelling unit |", table, case_of("Every flat is around 150 sqm. How many car spaces per flat?"), ["1"])
    assert not any(kind == "road" for kind, _ in got.unsure)


@pytest.mark.parametrize(("paper", "asked", "special"), [
    ("RIICO Building Regulations 2025", "Rear gap for a house on 200 sq m in Sikar?", True),
    ("RIICO Building Regulations 2025", "Rear gap for a factory in a RIICO area?", False),
    ("Comprehensive Development Control and Promotion Regulations for Maharashtra Industrial Development Corporation, 2023", "Front gap of a bungalow in Pune?", True),
    ("Uttar Pradesh State Industrial Development Area Land Development and Building Regulations, 2018", "Front gap of a house?", True),
    ("New Okhla Industrial Development Area Building Regulations, 2010", "Front gap of a house in Noida?", False),
    ("Model Rajasthan Building Regulations, 2025", "Rear gap for a house?", False)])
def test_the_rules_of_an_industrial_corporation_are_no_rules_for_every_house(paper, asked, special):
    from forge_memory.search.schemes import scheme_named

    assert (scheme_named(paper, asked) == "land of a state industrial corporation") == special
