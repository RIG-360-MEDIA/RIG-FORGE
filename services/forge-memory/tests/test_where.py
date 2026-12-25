"""Which place a name means, and that nothing is guessed."""

import pytest

from forge_memory.read.where import AUTHORITIES, understand
from forge_memory.read.places import STATES


@pytest.mark.parametrize(("said", "kind", "states"), [
    ("Vizag", "town", ("Andhra Pradesh",)), ("Visakhapatnam city", "town", ("Andhra Pradesh",)), ("Yanam", "town", ("Puducherry",)), ("Mahe", "town", ("Puducherry",)), ("Karaikal district", "town", ("Puducherry",)),
    ("Punjab", "state", ("Punjab",)), ("UP", "state", ("Uttar Pradesh",)), ("AP", "state", ("Andhra Pradesh", "Arunachal Pradesh")), ("Orissa", "state", ("Odisha",)), ("state of Bihar", "state", ("Bihar",)),
    ("GMADA", "authority", ("Punjab",)), ("Lucknow Development Authority", "authority", ("Uttar Pradesh",)), ("VMRDA", "authority", ("Andhra Pradesh",)), ("HUDA", "authority", ("Haryana", "Telangana")),
    ("HUDA Haryana", "authority", ("Haryana",)), ("Patna Municipal Corporation", "authority", ("Bihar",)),
    ("development authority", "kind of area", ()), ("our gram panchayat", "kind of area", ()), ("the municipal corporation", "kind of area", ()), ("a planning area", "kind of area", ()),
    ("Aurangabad", "town", ("Bihar", "Maharashtra")), ("Xyzpur", "unknown", ()), ("", "unknown", ()), ("India", "country", ()), ("village Rampura", "village", ()), ("village Patna", "village", ()),
    ("Rampura village, Haryana", "village", ("Haryana",)), ("Kothrud, Pune", "town", ("Maharashtra",)), ("Newtown, Bihar", "town", ("Bihar",))])
def test_what_a_name_means(said, kind, states):
    got = understand(said)
    if said == "Aurangabad":  # known in two states: asked back, never taken for one
        assert not got.understood
        return
    assert (got.kind, got.states) == (kind, states)


def test_a_part_of_a_union_territory_says_whose_rules_do_not_count():
    assert understand("Yanam").around == "Andhra Pradesh" and understand("Mahe").around == "Kerala" and understand("Kakinada").around == ""


@pytest.mark.parametrize("said", ["development authority", "AP", "Xyzpur", "", "village Rampura", "HUDA", "my town", "Udaipur", "Pratapgarh", "Bilaspur"])
def test_what_is_not_understood_is_never_a_state(said):
    assert not understand(said).understood


def test_a_slip_of_the_finger_is_said_back():
    got = understand("Vishakapatnam")
    assert got.slip and got.states == ("Andhra Pradesh",)
    assert not understand("Vizag").slip


def test_a_town_and_a_state_that_do_not_fit():
    assert not understand("Vizag, Punjab").understood and understand("Vizag, Andhra Pradesh").understood


def test_towns_of_the_library_count_too():
    assert understand("Sampleton").kind == "unknown" and understand("Sampleton", {"Sampleton": "Assam"}).states == ("Assam",)


def test_every_authority_lies_in_a_real_state():
    assert all(state in STATES for _, states in AUTHORITIES.values() for state in filter(None, states.split("|")))


def test_a_town_with_two_names_is_found_under_either():
    got = understand("Vizag")
    assert got.name == "Visakhapatnam" and "Vizag" in got.also
    assert understand("Bengaluru", {"Bangalore": "Karnataka"}).name == "Bangalore" and understand("Mohali").states == ("Punjab",) and understand("SAS Nagar").states == ("Punjab",)
