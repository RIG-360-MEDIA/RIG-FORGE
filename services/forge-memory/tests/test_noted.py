"""Cards from the collectors' notes. An older edition must never look like today's rule because nobody wrote down that it was replaced."""

from __future__ import annotations

from datetime import date

import pytest

pytest.importorskip("psycopg")
pytest.importorskip("rapidfuzz")

from forge_memory.read.days import NOT_SHOWN
from forge_memory.read.noted import card_of, clauses_in, edition, in_parts, older_editions, order_in_doubt, state_name, with_copies

ROW = {"id": "a", "state": "Kerala", "law": "Sample Building Rules, 2019", "place": "", "role": "main", "stage": "final", "dated": "2019-11-08", "number": "", "replaces": [],
       "replaced_by": "", "day_seen": True, "sure": True, "note": "Sample rules, 2019-11-08"}


def test_a_line_becomes_a_card_that_says_where_it_comes_from():
    card = card_of(ROW, {1: "x", 2: "y"})
    assert (card.start, card.end, card.stage, card.dated, card.agreed) == (1, 2, "final", date(2019, 11, 8), True)
    assert card.proof[0]["field"] == "note" and card.notes == ()


def test_a_full_text_with_changes_says_up_to_which_day():
    card = card_of({**ROW, "role": "consolidated", "dated": None, "text_upto": "2024-09-01"}, {1: ""})
    assert card.kind == "whole_text_with_changes" and card.dated is None and card.text_date == date(2024, 9, 1) and card.notes == ()
    unknown = card_of({**ROW, "role": "consolidated", "dated": None}, {1: ""})
    assert [note["kind"] for note in unknown.notes] == ["warning"] and "up to which day" in unknown.notes[0]["words"]


def test_an_older_edition_is_put_away_even_when_only_a_change_of_the_new_one_is_here():
    old, new = {**ROW, "id": "old", "law": "Sample Building Rules, 2011"}, {**ROW, "id": "new", "role": "change"}
    assert older_editions([old, new]) == {"old": "Sample Building Rules, 2019"}
    assert card_of(old, {1: ""}, newer="Sample Building Rules, 2019").notes == ({"kind": "maybe_replaced", "words": "Sample Building Rules, 2019"},)


@pytest.mark.parametrize("new", [{"stage": "draft"}, {"sure": False}, {"place": "Kochi"}, {"role": "notice"}, {"law": "Other Building Rules, 2019"}])
def test_a_draft_an_unsure_paper_or_another_place_makes_no_newer_edition(new):
    assert older_editions([{**ROW, "id": "old", "law": "Sample Building Rules, 2011"}, {**ROW, "id": "new", **new}]) == {}


def test_what_the_note_says_about_a_successor_wins_over_the_guess_by_name():
    old = {**ROW, "id": "old", "law": "Sample Building Rules, 2011", "replaced_by": "Sample Code, 2018"}
    assert older_editions([old, ROW]) == {} and card_of(old, {1: ""}).notes[0] == {"kind": "replaced", "words": "Sample Code, 2018"}


def test_the_year_is_no_part_of_the_name():
    assert edition("The Sample Bye-Laws, 2016") == ("the sample bye laws", 2016) and edition("Sample Order")[1] == 0


def test_a_change_names_its_clauses_page_by_page():
    texts = {1: "In exercise of the powers under section 75 of the Act", 2: "In rule 13, in sub-rule (3), for the words. In rule 5.2 (a) and Annexure B", 3: "नियम 26 में"}
    assert [(t["clause"], t["page"]) for t in clauses_in(texts, "Sample Building Rules, 2019")] == [("13", 2), ("5.2(a)", 2), ("B", 2), ("26", 3)]
    assert clauses_in({1: "the rules of the State, and regulations in force, bye-laws to be read"}, "Sample Building Rules, 2019") == ()
    assert [t["clause"] for t in clauses_in({1: "In section 12, after rule 4"}, "Sample Planning Act, 1973")] == ["12"]


def test_a_kind_of_area_is_a_rule_of_the_state_with_a_warning():
    card = card_of({**ROW, "place": "village panchayats"}, {1: ""})
    assert card.place == "" and card.notes == ({"kind": "warning", "words": "This rule is made for: village panchayats."},)
    assert card_of({**ROW, "place": "Kolkata Municipal Corporation area"}, {1: ""}).place == "Kolkata Municipal Corporation area"
    assert card_of({**ROW, "place": "Jaipur"}, {1: ""}).place == "Jaipur"


def test_the_state_is_written_as_the_library_writes_it():
    assert state_name("Jammu & Kashmir") == "Jammu and Kashmir" and state_name("National") == "India"
    with pytest.raises(ValueError, match="Atlantis"):
        state_name("Atlantis")


def test_a_card_with_a_gap_is_refused():
    with pytest.raises(ValueError, match="leaves out"):
        card_of({k: v for k, v in ROW.items() if k != "stage"}, {})


@pytest.mark.parametrize(("said", "place", "told"), [
    ("Development authority areas", "", True), ("improvement trust and town planning areas", "", True), ("Other municipal corporations", "", True), ("village panchayats", "", True),
    ("Northtown", "Northtown", False), ("Northtown region", "Northtown", True), ("Northtown Metropolitan Region", "Northtown", True), ("Northtown planning area", "Northtown", True), ("Northtown old planning area", "Northtown", True),
    ("Northtown Urban Development Authority area", "Northtown", True), ("National Capital Region", "National Capital Region", False), ("", "", False)])
def test_a_kind_of_area_is_no_town_and_the_land_around_a_town_belongs_to_it(said, place, told):
    row = {"id": "a", "law": "Building Rules, 2020", "place": said, "role": "main", "stage": "final", "dated": "2020-01-02", "replaces": [], "replaced_by": "", "sure": True}
    card = card_of(row, {1: "text"})
    assert card.place == place and any(note["words"] == f"This rule is made for: {said}." for note in card.notes) is told


def test_a_notice_that_alters_the_rule_is_kept_as_a_change_with_the_papers_own_day():
    row = {"id": "a" * 10, "state": "Goa", "law": "Sample Town Building Rules, 2016", "place": "", "role": "notice", "stage": "final", "dated": "2024-10-25", "number": "", "replaces": [], "replaced_by": "", "sure": True}
    text = "GAZ. (EXTRA), OCTOBER 25, 2024\nNOTIFICATION\nThe 21st October, 2024\nIn clause 4.8 of the Sample Town Building Rules, 2016, the word \"red\" shall be read as \"green\"."
    card = card_of(row, {1: text})
    told = [note["words"] for note in card.notes if note["kind"] == "warning"]
    assert (card.role, card.dated, card.title) == ("change", date(2024, 10, 21), "Sample Town Building Rules, 2016: change of 2024-10-21")
    assert any("alters the text" in words for words in told) and any("2024-10-25 was the day of the gazette" in words for words in told)


def test_two_main_texts_close_in_time_and_no_day_on_the_page_are_not_ranked():
    rows = [{"id": i, "law": "Sample Rules", "place": "", "role": "main", "stage": "final", "dated": day, "sure": True} for i, day in (("a", "2020-01-01"), ("b", "2020-06-01"), ("c", "2010-01-01"))]
    assert order_in_doubt(rows, ["b", "c"]) == {"b"} and order_in_doubt(rows, []) == set()


def test_a_copy_gets_the_day_that_was_put_right():
    row = {"law": "Sample Act, 1998", "place": "", "role": "main", "stage": "final", "dated": "1999-04-29", "sure": True}
    before = [{**row, "id": "a"}, {**row, "id": "b"}, {**row, "id": "c"}]
    seen = {"a": ({**before[0], "dated": "1999-03-08"}, ["Dated 1999-03-08 as the paper itself says"]), "b": (before[1], [f"{NOT_SHOWN}: 1999-04-29"]), "c": (before[2], [])}
    got = with_copies(before, seen)
    assert got["b"][0]["dated"] == "1999-03-08" and got["c"][0]["dated"] == "1999-04-29" and "copy" in got["b"][1][0]


def test_a_text_that_names_only_the_year_of_its_last_change_says_so():
    card = card_of({**ROW, "role": "consolidated", "text_upto": "2020-01-01", "upto_year_only": True}, {1: ""})
    assert card.text_date == date(2020, 1, 1) and any("is of 2020; the day is not printed" in note["words"] for note in card.notes)


def test_a_change_that_prints_the_whole_rule_behind_it_gets_two_cards():
    row = {**ROW, "id": "a", "role": "change", "dated": "2020-09-24", "parts": [{"pages": [1, 3]}, {"pages": [4, 9], "role": "main", "dated": "2019-11-02", "note": "the whole rule"}]}
    one, two = in_parts(row)
    assert (one["id"], one["role"], two["id"], two["role"], two["dated"]) == ("a", "change", "a#2", "main", "2019-11-02") and "parts" not in one
    card = card_of(two, {n: "x" for n in range(4, 10)})
    assert (card.start, card.end, card.role, card.proof[0]["page"]) == (4, 9, "main", 4)
    with pytest.raises(ValueError):
        in_parts({**row, "parts": [{"pages": [1, 4]}, {"pages": [4, 9]}]})


def test_a_number_that_the_paper_does_not_show_is_told_and_proves_nothing():
    shown, hidden = card_of({**ROW, "number": "No. 77/2019"}, {1: "Order No. 77/2019"}), card_of({**ROW, "number": "No. 77/2019"}, {1: "Order No. 7/2019"})
    assert shown.notes == () and "number of this paper is not proven" in hidden.notes[0]["words"] and hidden.proof[1]["field"] == "number not proven"
