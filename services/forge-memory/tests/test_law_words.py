"""A law is named only with its own year, in Hindi as in English. All names are made up."""

from forge_memory.read.law_words import names_law

FAMILY = "rajasthan sample building regulations"


def test_a_law_is_named_with_its_year_in_both_languages():
    assert names_law("to amend the Rajasthan Sample Building Regulations, 2017, namely", FAMILY, "2017", {"2010"})
    assert names_law("राजस्थान भवन विनियम, २०१७ में संशोधन", "rajasthan building regulations", "2017", set())


def test_another_edition_or_a_doubtful_year_proves_nothing():
    assert not names_law("the Rajasthan Sample Building Regulations, 2010", FAMILY, "2017", {"2010"})
    assert not names_law("the Rajasthan Sample Building Regulations, 2017 and the Rajasthan Sample Building Regulations, 2010", FAMILY, "2017", {"2010"})
    assert not names_law("the Rajasthan Sample Building Regulations, 2017 (unclear)", FAMILY, "2017", set())
    assert not names_law("the Fire Rules, 2017", FAMILY, "2017", set())
