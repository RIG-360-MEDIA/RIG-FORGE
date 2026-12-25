"""The day of a paper and the notices that alter text. All papers here are made up."""

from datetime import date

import pytest

from forge_memory.read.alters import alters
from forge_memory.read.days import settle

TODAY, LAW = date(2026, 12, 25), "Sample Town Building Rules"


def settled(day: str, *pages: str, law: str = LAW):
    return settle(date.fromisoformat(day), dict(enumerate(pages, 1)), TODAY, law)


@pytest.mark.parametrize(("ours", "text", "right"), [
    ("2024-10-25", "THE SAMPLE GAZ. (EXTRA), NOVEMBER 26, 2024\nNOTIFICATION\nThe 27th October, 2024\nNo. 12. The Sample Town Building Act received the assent of the Governor on the 25th day of October, 2024.", "2024-10-27"),
    ("2019-03-06", "Sampleton Wednesday 6th March, 2019 No. 60\nHOUSING DEPARTMENT\nNo. T(14)/87 Dated: 02.02.2019\nThe Sample Town Building Rules are altered.", "2019-02-02"),
    ("2015-11-08", "No. 36/2014 Dated, Sampleton, the 18th November, 2015\nCORRIGENDUM\nto the Sample Town Building Rules", "2015-11-18"),
    ("2020-11-07", "नगरीय विकास एवं आवास विभाग\nभोपाल, दिनांक 6 नवम्बर 2020", "2020-11-06"),
])
def test_the_papers_own_day_wins(ours, text, right):
    day, words = settled(ours, text)
    assert day == date.fromisoformat(right) and ours in words


@pytest.mark.parametrize(("ours", "text"), [
    ("2023-03-01", "नगर नियोजन की सूचना\nउच्च न्यायालय, जबलपुर\nJabalpur, the 24th February 2023"),  # the neighbour in the gazette
    ("2025-08-22", "NOTIFICATION\nDated, the 21st August, 2025\nPrices of food grains in the district"),
    ("2003-12-31", "आवास अनुभाग\nदेहरादून: दिनांक :3 | दिसम्बर, 2003"),  # the scan lost a figure
    ("2024-03-14", "आवास अनुभाग\nदेहरादून, दिनांक: 4 मार्च, 2024"),
    ("2018-05-22", "आवास विभाग\nनया रायपुर, दिनांक 22 मई 2048"),
    ("2023-03-02", "राजस्थान सरकार\nनगरीय विकास विभाग\nआदेश\nजयपुर दिनांक: 7 (unclear) MAR 2023"),
    ("2023-01-19", "नगर विकास विभाग\nसंदर्भ :- शासन निर्णय क्र.१८१८/प्र.क्र.२३६/१८(भाग-४)/ कलम ३७(१कक)(ग) व कलम २०(४)/नवि-१३, दिनांक 28/12/2022"),
    ("2024-01-09", "Orders on the Sample Town Building Rules\nSigned by A. Sample Date: 05-01-2024 10:12"),
])
def test_a_doubtful_day_is_told_and_not_taken(ours, text):
    day, words = settled(ours, text)
    assert day == date.fromisoformat(ours) and "not clearly readable" in words and "not proven" in words


def test_a_day_the_paper_gives_itself_needs_no_words():
    assert settled("2017-07-17", "Memo No. 12/2017 Dated: 17-07-2017\nSubject: rules") == (date(2017, 7, 17), "")
    for text in ("Memo No. 34/3429\nDated:-17.07.2017\nSubject: rules", "G.O.Rt.No.804 Dated.17.07.2017 Read the following", "Dated: 17t\nth July, 2017\nPlace: Sampleton"):
        assert settled("2017-07-17", text)[1] == ""
    assert settled("2017-05-11", "NEW DELHI, THURSDAY, MAY 11, 2017/VAISAKHA 21, 1939\nCORRIGENDUM\nNew Delhi, the 11th May, 2017")[1] == ""


@pytest.mark.parametrize("text", [
    "CORRIGENDUM to the Sample Town Building Rules: the word \"Annexure 3.1\" in clause 3.2.1 of Chapter 3 shall be read as \"Appendix 3.1\".",
    "Subject: Sample Town Building Rules. The provision in clause 10(9) for sending each case to the Government stands deleted.",
    "उपविधि के पैरा-3 (3) की प्रविष्टि 2 में 120 से अधिक के स्थान पर 120 या उससे अधिक रख दिया जाए।",
    "नियम 4.10.2 के बिन्दु (ii) को निम्नानुसार प्रतिस्थापित किया जाता है",
])
def test_a_notice_that_alters_a_clause_is_a_change(text):
    assert alters({1: text}, LAW)


@pytest.mark.parametrize("text", [
    "The strip in item 5 may be deleted as this would conflict with the Sample Town Building Rules, please clarify.",
    "As per clause S of the amendment to the Sample Town Building Rules the following has been provided: the existing clause 4.8 is substituted as follows",
    "In section 10 of the Ferries Act, sub-section (2) shall be omitted.",
    "Under rule 12 of the Sample Town Building Rules the hall is closed on Monday.",
])
def test_a_notice_that_alters_nothing_stays_one(text):
    assert not alters({1: text}, LAW)
