"""Two readers who agree and a quote on the page settle what a paper is; less does not."""

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.read.settle_readers import decide, same_law  # noqa: E402

PAGE = "THE SAMPLE MUNICIPAL ACT 2023\nDated:11.08.2023\nThe Assembly of Goa made this Act on fire safety for Lakeside town."
ROW = {"id": "a", "law": "Sample Municipal Act, 2023", "place": "Goa", "state": "Goa", "role": "main", "stage": "final", "dated": None, "replaces": [], "replaced_by": [], "sure": False}
ASKED = {"pages": [1], "names": [], "orders": {"one": [], "two": []}}
SAID = {"role": "main", "role_words": "THE SAMPLE MUNICIPAL ACT 2023", "law": "new: Sample Municipal Act, 2023", "law_words": "THE SAMPLE MUNICIPAL ACT 2023",
        "day": "2023-08-11", "day_words": "Dated:11.08.2023", "upto": "", "upto_words": "", "number": "", "draft": "no", "why": ""}


def settle(*more, row=ROW, page=PAGE):
    return decide(row, ASKED, dict(zip(("one", "two", "three"), ({**SAID, **one} for one in more), strict=False)), {1: page}, "2026-12-26")


def test_two_readers_with_the_same_answer_settle_a_paper():
    card, missing = settle({}, {})
    assert not missing and (card["law"], card["role"], card["dated"], card["sure"]) == ("Sample Municipal Act, 2023", "main", "2023-08-11", True)


def test_one_reader_alone_settles_nothing():
    assert settle({})[1] == ["no answer"]
    assert settle({}, {"role": "notice"})[1] == ["role"]
    assert settle({}, {"role": "notice"}, {})[0]["role"] == "main", "the third one decides"


@pytest.mark.parametrize("field, said, left", [
    ("role_words", "words that nobody printed", "role"), ("law_words", "words that nobody printed", "law"),
    ("day_words", "words that nobody printed", "day"), ("day_words", "THE SAMPLE MUNICIPAL ACT 2023", "day")])
def test_without_a_quote_on_the_page_it_stays_open(field, said, left):
    assert settle({field: said}, {field: said})[1] == [left]


def test_a_paper_without_a_day_stays_undated():
    none = {"day": "", "day_words": ""}
    assert settle(none, none)[0]["dated"] is None
    assert settle(none, {}, {"day": "2023-08-12"})[1] == ["day"], "three readers, three answers"


def test_a_day_that_code_can_not_read_needs_all_three():
    page, odd = PAGE + "\nNew Delhi, the Ist July, 2022", {"day": "2022-07-01", "day_words": "New Delhi, the Ist July, 2022"}
    assert settle(odd, odd, page=page)[1] == ["day"]
    assert settle(odd, odd, odd, page=page)[0]["dated"] == "2022-07-01"


def test_readers_who_quote_the_same_printed_name_mean_the_same_law():
    hindi, english = {"law": "new: नगर पालिका अधिनियम"}, {"law": "new: Municipal Law of the Hill Towns"}
    assert settle(hindi, english)[1] == ["law"]
    assert settle(hindi, english, english | {"law": "new: Goa Town Act"})[0]["law"] == "Goa Town Act"


def test_a_paper_that_is_no_rule_needs_no_law():
    other = {"role": "other", "law": "", "law_words": ""}
    card, missing = settle(other, other)
    assert not missing and card["role"] == "other" and card["law"] == ROW["law"]


def test_a_change_goes_under_the_law_it_alters_not_under_its_own_name():
    own = {"role": "change", "law": "new: Fire Fee (Second Amendment) Order, 2023"}
    assert settle(own, own)[1] == ["law"]


def test_a_main_paper_whose_words_alter_a_rule_needs_all_three():
    page = PAGE + "\nIn the Sample Municipal Act, 2023, in section 5, for the words \"three metres\" the words \"four metres\" shall be substituted."
    assert settle({}, {}, page=page)[1] == ["role"]


def test_a_place_that_is_not_on_the_page_must_be_seen_by_a_reader():
    row = {**ROW, "place": "Hillcrest"}
    assert settle({}, {}, row=row)[1] == ["place"]
    assert settle({}, {}, {"place_right": "yes"}, row=row)[0]
    assert settle({}, {}, {"place_right": "no"})[1] == ["place"], "and one who sees another place is heard"


def test_another_year_is_another_law():
    assert same_law("The Sample Building Bye-laws, 2018", "Sample Building Bye laws 2018")
    assert not same_law("Sample Building Bye-laws, 2018", "Sample Building Bye-laws, 2011")
