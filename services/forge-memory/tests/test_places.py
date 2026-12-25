import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.read.cards import same_rule
from forge_memory.read.places import find_place, short_name
from forge_memory.read.sorter import family_names, label

KNOWN = {"Sample State": 1, "Oldtown": 2}


@pytest.mark.parametrize("name", ["", "Sample State", "whole state", "State of Sample State", "Within the State of Sample State"])
def test_the_whole_state(name):
    assert find_place(name, "Sample State", KNOWN)[0] == 1


@pytest.mark.parametrize("name", ["Oldtown", "Oldtown Municipal Corporation", "City of Oldtown", "Oldtown municipal area"])
def test_the_same_town_is_one_place(name):
    assert find_place(name, "Sample State", KNOWN)[0] == 2


def test_towns_that_only_look_alike_stay_apart():
    assert find_place("Raipur", "Sample State", {"Sample State": 1, "Rampur": 2}) == (None, "Raipur")


def test_an_unknown_town_or_authority_is_new():
    assert find_place("Newtown Municipal Council", "Sample State", KNOWN) == (None, "Newtown")
    assert find_place("Oldtown Development Authority", "Sample State", KNOWN)[0] is None
    assert short_name("Oldtown Development Authority") == "Oldtown Development Authority"


def test_a_change_gets_the_name_of_the_rule_it_changes():
    names = family_names(["Sample Building Bye-Laws, 2014", "Sample Building Byelaws 2022"], ["The Sample Building Bye Laws", "Sample Fire Rules"])
    assert names["The Sample Building Bye Laws"] == names["Sample Building Bye-Laws, 2014"] == names["Sample Building Byelaws 2022"]
    assert names["Sample Fire Rules"] == "Sample Fire Rules"


def test_a_short_change_name_is_matched_only_when_one_rule_fits():
    mains = ["Sample Building Rules", "Sample Fire Safety Rules"]
    assert family_names(mains, ["Building Rules"])["Building Rules"] == "Sample Building Rules"
    two = ["Oldtown Building Rules", "Newtown Building Rules"]
    assert family_names(two, ["Building Rules"])["Building Rules"] == "Building Rules"


def test_the_label_names_place_law_and_kind():
    assert label("Oldtown", "Oldtown Building Rules", "change", "2022-06-02") == "Oldtown | Oldtown Building Rules | change of 2022-06-02"


def test_a_rule_whose_name_holds_another_name_never_replaces_it():
    mains = ["Sample Building Rules, 2017", "Sample Energy Conservation Building Code Rules, 2020", "Sample Building Rules, 2004"]
    names = family_names(mains, ["Sample Building Rules, 2017 (Amendment)", "Sample Building Rules"])
    assert names[mains[0]] == names[mains[2]] != names[mains[1]]
    assert names["Sample Building Rules"] == names["Sample Building Rules, 2017 (Amendment)"] == names[mains[0]]


@pytest.mark.parametrize(("one", "two"), [
    ("Oldpur Development Authority Act, 2009", "Odlhpur Development Authority Act, 1982"), ("Sample Urban Areas Rules, 1976", "Sample Urban Areas Act, 1975"),
    ("Bengaluru City Corporation Building Bye-Laws, 2003", "Mangaluru City Corporation Building Bye-Laws, 2025"), ("Sample Layout Rules, 2017", "Sample Layout in Hill Areas Rules, 2020"),
    ("Sample Fire Safety Rules, 2014", "Sample Fire Safety Regulations, 2023")])
def test_names_that_only_look_alike_are_two_laws(one, two):
    names = family_names([one, two], [])
    assert names[one] != names[two]
    assert same_rule(one, two) is False and same_rule(one, one.replace("Building Bye-Laws", "Building Byelaws")) is True
