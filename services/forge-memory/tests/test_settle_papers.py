"""What a paper is counts only when words on its pages say so, twice. All papers are made up."""

import pytest

from forge_memory.read.settle_papers import _law_proven, decide, names_near, question

ROW = {"id": "ab12cd34ef", "state": "Goa", "law": "Sample Town Building Rules, 2011", "place": "Sample Town", "role": "main", "stage": "final", "dated": None, "number": "", "replaces": [], "replaced_by": "", "sure": False, "note": "", "why": "no day"}
OTHERS = [{**ROW, "id": "1", "sure": True}, {**ROW, "id": "2", "law": "Sample Town Fire Rules, 2015", "sure": True}, {**ROW, "id": "3", "law": "Other Coast Rules, 2001", "state": "Kerala", "sure": True}]
PAGES = {1: "NOTIFICATION No. 45/2016\nSample Town, dated the 5th March, 2016\nIn exercise of its powers the Government hereby makes the following rules to amend the Sample Town Building Rules, 2011, issued on 4th January, 2011.",
         2: "In rule 7, for the words \"one metre\", the words \"two metres\" shall be substituted."}
SAID = {"role": "change", "role_words": "rules to amend the Sample Town Building Rules, 2011", "law_words": "to amend the Sample Town Building Rules, 2011", "day": "2016-03-05", "day_words": "Sample Town, dated the 5th March, 2016",
        "upto": "", "upto_words": "", "number": "No. 45/2016", "draft": "no", "why": ""}


def settled(more=None, second=None, row=ROW, pages=PAGES):
    asked = question(row, pages, OTHERS, [], "ab12cd34ef" + "0" * 54)
    place = asked["names"].index("Sample Town Building Rules, 2011")
    said = {cond: {**SAID, "law": f"L{order.index(place) + 1}", **(more or {})} for cond, order in asked["orders"].items()}
    said["two"] |= second or {}
    return decide(row, asked, said, pages)


def test_a_paper_is_settled_by_its_own_words():
    card, missing = settled()
    assert missing == [] and (card["role"], card["law"], card["dated"], card["number"], card["sure"]) == ("change", "Sample Town Building Rules, 2011", "2016-03-05", "No. 45/2016", True)


@pytest.mark.parametrize(("more", "missing"), [
    ({"day": "2011-01-04", "day_words": "Building Rules, 2011, issued on 4th January, 2011"}, ["day"]),  # the day of a paper that is only cited
    ({"day": "2016-03-06"}, ["day"]), ({"day_words": "dated the 5th March 2017"}, ["day"]), ({"day": "", "day_words": ""}, ["day"]),
    ({"role": "main", "role_words": "the Government hereby makes the following rules to amend"}, ["role"]),
    ({"law": "new: Sample Town Building Rules, 2016"}, ["law"]), ({"law_words": "the Sample Town Fire Rules, 2015"}, ["law"]),
])
def test_what_the_words_do_not_prove_stays_open_and_is_named(more, missing):
    assert settled(more) == (None, missing)


def test_a_hindi_paper_names_a_law_we_know_in_english():
    quote = "मॉडल राजस्थान नगरीय क्षेत्र भवन विनियम-2025 में संशोधन"
    assert _law_proven("Model Rajasthan Building Regulations, 2025", quote, {1: quote}) and not _law_proven("Model Rajasthan Building Regulations, 2020", quote, {1: quote})
    assert not _law_proven("Uttar Pradesh Building Regulations, 2025", "राजस्थान भवन विनियम-2025", {1: "राजस्थान भवन विनियम-2025"})


def test_a_day_with_a_gap_in_it_is_still_read_and_one_good_quote_is_enough():
    pages = {**PAGES, 1: PAGES[1].replace("5th March, 2016", "5 th March of 2016")}
    assert settled({"day_words": "Sample Town, dated the 5 th March of 2016"}, second={"day_words": "dated the 5th"}, pages=pages)[0]["dated"] == "2016-03-05"


def test_the_same_law_in_capitals_is_the_law_we_know():
    assert settled(second={"law": "new: THE SAMPLE TOWN BUILDING RULES, 2011"})[0]["law"] == "Sample Town Building Rules, 2011"


def test_a_change_needs_the_name_of_the_law_it_alters():
    pages = {**PAGES, 1: PAGES[1] + " These rules may be called the Sample Town Amendment Rules, 2016."}
    assert settled({"law": "new: Sample Town Amendment Rules, 2016", "law_words": "may be called the Sample Town Amendment Rules, 2016"}, pages=pages) == (None, ["law"])


def test_a_name_that_only_leaves_out_the_town_does_not_replace_the_one_we_know():
    pages = {**PAGES, 1: PAGES[1].replace("the Sample Town Building Rules, 2011", "the Building Permission Rules, 2011")}
    card, _ = settled({"law": "new: Building Permission Rules, 2011", "law_words": "to amend the Building Permission Rules, 2011", "role_words": "rules to amend the Building Permission Rules, 2011"},
                      row={**ROW, "law": "Sample Town Building Permission Rules, 2011"}, pages=pages)
    assert card["law"] == "Sample Town Building Permission Rules, 2011"


def test_two_rounds_that_differ_settle_nothing():
    assert settled(second={"role": "notice"}) == (None, ["role"])


def test_a_doubtful_figure_proves_no_day():
    pages = {**PAGES, 1: PAGES[1].replace("5th March, 2016", "5 (unclear)th March, 2016")}
    assert settled({"day_words": "dated the 5 (unclear)th March, 2016"}, pages=pages) == (None, ["day"])


def test_a_place_that_the_paper_does_not_name_stays_open():
    assert settled(row={**ROW, "place": "Farville"}) == (None, ["place"])


def test_only_laws_of_the_state_are_offered():
    assert names_near(ROW, OTHERS, "") == ["Sample Town Building Rules, 2011", "Sample Town Fire Rules, 2015"]
