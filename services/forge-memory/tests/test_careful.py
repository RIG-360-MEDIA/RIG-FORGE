"""The last looks before an answer goes out: a later change, a special case, a place where the paper does not count."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from dataclasses import replace  # noqa: E402
from datetime import date  # noqa: E402

from forge_memory.answer.careful import AREA, in_doubt, struck, without_replaced  # noqa: E402
from forge_memory.answer.check import Part  # noqa: E402
from forge_memory.answer.engine import Answerer, Place  # noqa: E402
from forge_memory.answer.tell import about  # noqa: E402
from forge_memory.search.found import Hit  # noqa: E402
from test_answer import NOTHING, StandFinder, StandModel, hit, says  # noqa: E402

TOWN = Place(7, "Sample State", "Lakeside")
OLD = replace(hit(1, "5. The front setback shall not be less than 3 m."), changes=(2,))
NEW = hit(2, "In clause 5 for the figure 3 m the figure 4 m shall be substituted.", code="change", paper="Sample Building (Amendment) Rules")
PART = Part("At least 3 m.", "front setback shall not be less than 3 m", OLD)
OLD_SAID = says("At least 3 m.", "front setback shall not be less than 3 m")


class Careful(StandModel):
    """looks: what the second look says of a point that holds this text. covers: what is said about the place."""

    def __init__(self, *answers, looks=(), covers=None, missing="", undecided="", **more):
        super().__init__(*answers, **more)
        self.looks, self.covers, self.asked_covers, self.missing = dict(looks), covers, 0, missing
        self.undecided = undecided

    def ask(self, system, question, form, *, longest=1500):
        keys = form["properties"]
        if "covers" in keys:
            self.asked_covers += 1
            return self.covers
        if "looks" in keys:
            return {"missing": self.missing, "undecided": self.undecided, "looks": [{"says": "", "holds": True, **next((more for text, more in self.looks.items() if text in point), {})} for point in question.split("\nPoint: ")[1:]]}
        return super().ask(system, question, form, longest=longest)


def reply(finder, model, question="How much front setback?", here=Place(7, "Sample State"), extent=None):
    return Answerer(finder, model, lambda name: None, extent=extent).answer("seal", question, here)


def test_a_figure_that_a_later_paper_changes_is_read_again_with_it():
    now = says("At least 4 m after the change.", "for the figure 3 m the figure 4 m shall be substituted", 2)
    model = Careful(OLD_SAID, now)
    got = reply(StandFinder([OLD, NEW]), model)
    assert [part.text for part in got.parts] == ["At least 4 m after the change."] and "Source 1 is the older text" in model.seen[-1]


def test_a_change_of_something_else_leaves_the_point():
    got = reply(StandFinder([OLD, NEW]), Careful(OLD_SAID, OLD_SAID))
    assert [part.text for part in got.parts] == ["At least 3 m."] and any("not this point" in line for line in got.warnings)
    assert [part.text for part in reply(StandFinder([OLD, NEW]), Careful(OLD_SAID, NOTHING)).parts] == ["At least 3 m."]


def test_the_rule_for_the_special_case_comes_instead_of_the_general_one():
    general, special = hit(1), hit(3, "For a corner shop the front setback shall not be less than 6 m.")
    model = Careful(OLD_SAID, says("At least 6 m for a corner shop.", "the front setback shall not be less than 6 m"), looks={"At least 3 m": {"case_left": "corner shop"}})
    finder = StandFinder([general], [special])
    got = reply(finder, model, "How much front setback for a corner shop?")
    assert [part.text for part in got.parts] == ["At least 6 m for a corner shop."] and finder.asked[-1].question.startswith("corner shop: ")


def test_a_general_rule_is_told_as_one_when_no_special_one_is_found():
    got = reply(StandFinder([hit(1)], [hit(3, "Doors open outwards.")]), Careful(OLD_SAID, looks={"At least 3 m": {"case_left": "corner shop"}}), "How much front setback for a corner shop?")
    assert got.status == "answered" and any("general rule. I found no special rule for corner shop" in line for line in got.warnings)


def test_a_town_is_no_special_case():
    model = Careful(OLD_SAID, looks={"At least 3 m": {"case_left": "Lakeside town"}})
    finder = StandFinder([hit(1)])
    got = reply(finder, model, here=TOWN)
    assert not any("Lakeside" in ask.question for ask in finder.asked)
    assert got.status == "answered" and not any("general rule" in line for line in got.warnings)


def test_a_change_that_nobody_looked_at_is_told_once_with_all_its_pages():
    old = replace(OLD, changes=(2, 4))
    lines = about([replace(PART, source=old)], [old, NEW, replace(NEW, piece=4, page=NEW.page + 3)], "en")
    assert len([line for line in lines if "Later papers change this clause" in line and f"page {NEW.page}, {NEW.page + 3}" in line]) == 1


def test_what_an_answer_leaves_out_is_said():
    got = reply(StandFinder([hit(1)]), Careful(OLD_SAID, missing="the rear setback"), "How much front and rear setback?")
    assert got.status == "answered" and got.open == ["the rear setback"] and "the rear setback" in got.text
    assert reply(StandFinder([hit(1)]), Careful(OLD_SAID)).open == []


LEFT_OUT = hit(9, "1. (2) These rules shall apply to all municipal areas but not to the Cantonment of Lakeside.")


def covers(answer, words="not to the Cantonment of Lakeside", source=1):
    return {"area": "Lakeside", "says": "", "words": words, "source": source, "covers": answer}


def test_no_figure_for_a_place_that_the_paper_leaves_out_itself():
    seen = []
    got = reply(StandFinder([hit(1)]), Careful(OLD_SAID, covers=covers("no")), here=TOWN, extent=lambda seal, place, files, day: seen.append(files) or [LEFT_OUT])
    assert got.status == "not_found" and got.parts == [] and "3 m" not in got.text and "not to the Cantonment of Lakeside" in got.text and seen == [["f1"]]


@pytest.mark.parametrize("said", [covers("not_said"), covers("yes"), covers("no", "never in Lakeside at all, by order"), covers("no", source=4)])
def test_only_words_of_the_paper_stop_an_answer(said):
    got = reply(StandFinder([hit(1)]), Careful(OLD_SAID, covers=said), here=TOWN, extent=lambda *a: [LEFT_OUT])
    assert got.status == "answered" and got.parts


def test_a_plain_question_about_a_place_we_hold_costs_no_extra_look():
    model = Careful(OLD_SAID, covers=covers("no"))
    assert reply(StandFinder([hit(1)]), model, extent=lambda *a: [LEFT_OUT]).status == "answered" and model.asked_covers == 0


@pytest.mark.parametrize("question, doubt", [("setback in the cantonment", True), ("गाँव में घर", True), ("Gram Panchayat area me ghar", True), ("sez building", True), ("front setback of a house", False),
                                             ("support for a wall", False)])
def test_which_questions_are_in_doubt(question, doubt):
    assert bool(AREA.search(question)) is doubt and in_doubt(Place(7, "Sample State"), question) is doubt and not in_doubt(None, question)


def test_a_change_that_can_not_be_shown_is_told_to_the_reader():
    from dataclasses import replace as put

    from test_answer import hit

    from forge_memory.answer.check import Part

    page = put(hit(1, "a basement is 3 metres deep"), unseen_change=True)
    lines = about([Part("3 metres", "3 metres deep", page)], [page], "en")
    assert any("a later paper changes the rule" in line for line in lines)


def test_the_kind_of_a_place_is_no_place():
    from forge_memory.read.places import ALSO_CALLED, names_no_place

    assert all(map(names_no_place, ("development authority", "Our village gram panchayat", "municipal area")))
    assert not any(map(names_no_place, ("Lucknow Development Authority", "Yanam", "नगर")))
    assert ALSO_CALLED["yanam"] == "Puducherry"


def test_a_change_without_a_clause_number_is_found_by_its_words():
    from datetime import date

    from test_answer import hit

    from forge_memory.answer.careful import newest
    from forge_memory.answer.check import Part
    from forge_memory.search.found import Ask, Found

    old = hit(1, "Baby Feeding Room facility shall be provided in Shopping Malls and Public Buildings where more than 15 women are employed.", clause=None)
    new = hit(2, "Baby Feeding Room facility shall be provided in Shopping Malls and Public Buildings where more than 50 women are employed.",
              file="later", code="change", dated=date(2025, 1, 9))
    older = hit(3, new.body.replace("50", "10"), file="before", code="change", dated=date(2015, 1, 9))
    other = hit(4, "The width of a staircase shall be 1 m.", file="other", code="change", dated=date(2026, 1, 9))
    seen = []

    def read_once(question, said, language, hits):
        seen.append([one.piece for one in hits])
        return "answers", [Part("more than 50 women", new.body, new)], ""

    read = ("answers", [Part("more than 15 women", old.body, old)], "", [old])
    _, parts, _, _ = newest(read_once, lambda ask: Found([other, older, new, old], ()), Ask("how many women", 1), "", "en", read)
    assert seen == [[1, 2]] and [part.text for part in parts] == ["more than 50 women"]


def test_letters_of_a_broken_font_are_seen():
    from forge_memory.search.find import garbled

    assert garbled('भवन इन,B,4";B #  "5-,- () U N (  "    -d" #" ;< B    " <भवन के पूरा होने #$*g घ B f-g + सुिवधा ;b + #')
    assert not garbled("| Plot size | Setback |\n|---|---|\n| 200 - 300 | 1.0 |\n| 300 - 500 | 1.5 | ........................ for all roads")
    assert not garbled("36 मीटर से ऊपर और 48 मीटर तक की ऊँचाई वाली इमारत के लिए चारों ओर न्यूनतम 10 मीटर खुली जगह छोड़नी होगी।")


def test_a_missing_deciding_fact_is_asked_for_and_the_cases_are_shown():
    page = hit(1, "The staircase shall be 1.0 m wide in houses.\nThe staircase shall be 2.0 m wide in hospitals.")
    one = says("At least 1.0 m.", "staircase shall be 1.0 m wide in houses")
    both = {**one, "parts": [{"source": 1, "words": "staircase shall be 1.0 m wide in houses", "text": "Houses: 1.0 m."},
                             {"source": 1, "words": "staircase shall be 2.0 m wide in hospitals", "text": "Hospitals: 2.0 m."}]}
    got = reply(StandFinder([page]), Careful(one, both, undecided="use of the building"), "How wide must the staircase be?")
    assert got.status == "ask" and "use of the building" in got.text and [part.text for part in got.parts] == ["Houses: 1.0 m.", "Hospitals: 2.0 m."]
    alone = reply(StandFinder([page]), Careful(one, one, undecided="use of the building"), "How wide must the staircase be?")
    assert alone.status == "answered" and len(alone.parts) == 1, "the pages know no other case: the figure is said"
    assert any("use of the building" in line for line in alone.warnings), "with what it hangs on"


def test_an_old_point_never_stays_beside_the_new_one():
    now = says("At least 4 m after the change.", "for the figure 3 m the figure 4 m shall be substituted", 2)
    two = {**OLD_SAID, "parts": [*OLD_SAID["parts"], {**now["parts"][0]}]}
    got = reply(StandFinder([OLD, NEW]), Careful(two, now))
    assert [part.text for part in got.parts] == ["At least 4 m after the change."]


def table(number, **more):
    return replace(hit(1, f"TABLE - {number} Size of plots\n| Use of the building | Minimum area of plot in sqm | Road |\n|---|---|---|\n| Nursing homes | 300 | 9 |", kind="table",
                       heading=f"52. Plots > TABLE - {number} Size of plots"), changes=(2,), **more)


def later(body, n=2, **more):
    return hit(n, body, **{"code": "change", "dated": date(2026, 7, 29), "paper": "Sample Building (Amendment) Rules", **more})


ROW = says("The minimum plot is 300 sqm.", "Nursing homes | 300 | 9")


def test_a_table_that_a_later_paper_takes_out_is_never_given_as_the_rule():
    got = reply(StandFinder([table(13), later("VI. In Rule 52, table-13,shall be omitted.")]), Careful(ROW), "Minimum plot of a nursing home?")
    assert "300" not in got.text and "Table 13" in got.text and "2026-07-29" in got.text and got.parts[0].source.piece == 2


@pytest.mark.parametrize("body", ["under Table -13, Note(2) shall be omitted", "Table 13a shall be omitted.", 'the words "as per Table 13" shall be deleted', "In Table 14, item 3 shall be omitted.",
                                  "Item 3 of Table 13 shall be omitted."])
def test_a_small_piece_taken_out_leaves_the_table(body):
    assert struck(Part("300 sqm", "Nursing homes | 300 | 9", table(13)), [later(body)], "en") is None


@pytest.mark.parametrize("body, gone", [("In the said rules, rule 118 shall be omitted", True), ("Rule-118 is hereby deleted", True), ("Sub-rule (3) of rule 118 shall be deleted", False),
                                        ("In rule 118 the words old and new shall be deleted", False), ("Rule 11 shall be omitted", False)])
def test_a_whole_rule_taken_out_is_told_and_a_part_of_it_is_not(body, gone):
    old = hit(1, "Fences are 2 m high.", heading="Chapter 9 > 118. Fences")
    assert bool(struck(Part("2 m", "Fences are 2 m high", old), [later(body)], "en")) is gone
    assert struck(Part("2 m", "Fences are 2 m high", old), [later(body, dated=date(2010, 1, 1))], "en") is None, "an older paper takes nothing out of a newer one"


def test_a_table_row_finds_its_newer_table_by_the_titles_of_the_columns():
    new = later("| Use of the building | Minimum area of plot in sqm | Road |\n|---|---|---|\n| Nursing homes | 500 | 9 |", 5)
    finder = StandFinder([replace(table(13), changes=())], [new])
    got = reply(finder, Careful(ROW, says("The minimum plot is 500 sqm.", "Nursing homes | 500 | 9", 2)), "Minimum plot of a nursing home?")
    assert [part.text for part in got.parts] == ["The minimum plot is 500 sqm."] and "Minimum area" in finder.asked[1].question


@pytest.mark.parametrize("detail, status", [("the difference between the amendments of 2025 and 2026", "answered"), ("स्रोतों में संशोधनों का अंतर", "answered"), ("the width of the road", "ask")])
def test_nobody_is_asked_which_paper_counts(detail, status):
    two = {"verdict": "depends", "detail": detail, "parts": [{"words": "for small roads 3 m", "source": 1, "text": "3 m for small roads."}, {"words": "for wide roads 6 m", "source": 1, "text": "6 m for wide roads."}]}
    assert reply(StandFinder([hit(1, "Setback for small roads 3 m, for wide roads 6 m.")]), Careful(two)).status == status


OPEN_SPACE = "| Height of building Above | Up to | Minimum abutting road width | Minimum all-round open space (in meters) |\n|---|---|---|---|\n"


def _table(n, day, row, heading, **more):
    base = dict(piece=n, file=f"f{n}", page=4, spots=[], paper="Rules", dated=day, heading=heading, clause="1", kind="table", body=OPEN_SPACE + row, how="text", code="change",
                words="", only_in=None, by_person=False, place=7)
    return Hit(**{**base, **more})


def test_a_table_that_is_printed_anew_takes_the_old_one_away():
    old = _table(1, date(2025, 6, 26), "| 40 | 45 | 24 | 13 |", "road width and open space for High Rise Buildings")
    new = _table(2, date(2026, 7, 29), "| 36 | 48 | 18 | 10 |", "1. In sub rule (1), Table-18 the following shall be substituted, namely,-")
    first = _table(3, date(2018, 7, 9), "| 40 | 45 | 24 | 13 |", "66. Open Spaces > TABLE - 18 open space for High Rise Buildings", code="latest")
    assert without_replaced([old, new, first]) == [new]
    assert without_replaced([old, first]) == [old, first], "nothing newer is there"


@pytest.mark.parametrize("change", [{"heading": "In Table-18, row 3 shall be substituted, namely,-"}, {"heading": "after sub rule (10), the following shall be added, namely,-"}, {"place": 8},
                                    {"heading": "In Table-17 the following shall be substituted, namely,-"}, {"dated": date(2017, 1, 1)}, {"body": "| Use | Parking spaces needed for every flat or shop |\n|---|---|\n| Shop | 2 |"}])
def test_another_table_or_a_single_row_takes_nothing_away(change):
    old = _table(1, date(2018, 7, 9), "| 40 | 45 | 24 | 13 |", "66. Open Spaces > TABLE - 18 open space", code="latest")
    new = _table(2, date(2026, 7, 29), "| 36 | 48 | 18 | 10 |", "Table-18 the following shall be substituted, namely,-")
    other = replace(new, **change)
    assert without_replaced([old, new]) == [new] and without_replaced([old, other]) == [old, other]


ROWS = "| 7 | 750 - 1000 | Stilt and one cellar floor | 15 | All type of roads | 3 | 4.0 |\n|---|---|---|---|---|---|---|\n"
SAID = "VII. In Rule 57,-\nIn sub rule (2), clause(a), table-17 the following shall be substituted, namely,-\n(a)The setbacks as per Table-17 shall be followed."


def test_the_later_pages_of_an_old_table_go_too_and_a_stale_heading_does_not_hide_the_new_one():
    new = _table(5, date(2026, 7, 29), "| 750 - 1000 | Stilt and one cellar floor | All type of roads | 3 |", "3. after clause (ii), the following clause (iii) shall… > Table-17 Setbacks", lead=SAID)
    rest = _table(6, date(2025, 6, 26), "", "2. after sub-rule (7), the following shall be inserted", lead=SAID, body=ROWS)
    glued = _table(7, date(2025, 12, 19), "", "5. In sub-rule (5) > Table-17MinimumSetbacks andheight", lead=SAID, body=ROWS)
    assert without_replaced([rest, glued, new]) == [new]
    assert without_replaced([rest, replace(new, lead="table-18 the following shall be substituted, namely,-")]) != [new], "that sentence is about another table"
    other = replace(rest, body="| Shop | Parking spaces for every visitor of the hall |\n|---|---|\n")
    assert without_replaced([other, new]) == [other, new]
