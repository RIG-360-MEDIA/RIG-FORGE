"""Digit normaliser and scorer (plan ST3.02.04 / ST3.03.03): the error that
hurts users is a wrong digit (wrong FAR, wrong setback)."""
from forge_ingest import digits


def test_devanagari_digits_equal_ascii():
    assert digits.normalise("१५००") == "1500"
    assert digits.numbers("भूखंड का क्षेत्रफल १५० वर्ग मीटर") == ["150"]


def test_thousands_separators_and_decimals():
    assert digits.normalise("1,500") == "1500"
    assert digits.normalise("1,50,000") == "150000"  # Indian grouping
    assert digits.normalise("1.50") == digits.normalise("1.5") == "1.5"
    assert digits.numbers("FAR 1.75 and plot 1,500 sqm") == ["1.75", "1500"]


def test_lookalike_token_is_not_a_number_and_counts_wrong():
    assert digits.numbers("plot t500 sqm") == []
    assert digits.suspects("plot t500 sqm and S00 and 20i7") == ["t500", "S00", "20i7"]
    correct, total = digits.score_numbers(["1500"], "plot t500 sqm")
    assert (correct, total) == (0, 1)
    assert digits.score_numbers(["1500"], "plot 1,500 sqm") == (1, 1)


def test_words_with_digits_are_not_suspects():
    assert digits.suspects("Form 16, G+2, B1 basement, 3rd floor, 12m road, A-101") == []


def test_ranges_need_both_ends():
    assert digits.ranges("plots of 501-1000 sqm, 1001 to 2000 and ५०१–१००० ") == [("501", "1000"), ("1001", "2000"), ("501", "1000")]
    assert digits.score_ranges([("501", "1000")], "501 - 1000") == (1, 1)
    assert digits.score_ranges([("501", "1000")], "501 - 100") == (0, 1)


def test_score_is_a_multiset_match():
    # the same figure twice in the key needs it twice in the reading
    assert digits.score_numbers(["3", "3", "4.5"], "3 m and 4.5 m") == (2, 3)


def test_compare_flags_disagreement_and_suspects():
    d = digits.compare("Front setback 3.0 m, rear 1.5 m, plot 1500", "Front setback 3 m, rear 1.5 m, plot t500")
    assert d.only_a == ("1500",)
    assert d.only_b == ()
    assert d.suspects_b == ("t500",)
    assert d.conflicts == 2  # a missing figure and a look-alike token
    same = digits.compare("FAR 1.8 on 450", "FAR 1.80 on ४५०")
    assert same.conflicts == 0
