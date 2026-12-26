"""One town, one name: whoever asks for a town finds its rules, by whichever name they are filed."""

from __future__ import annotations

import pytest

pytest.importorskip("rapidfuzz")

from forge_memory.answer.known import Known
from forge_memory.read import town_names
from forge_memory.read.noted import no_one_place
from forge_memory.read.places import STATES, find_place

BY_ID = {1: ("India", None, 9), 2: ("Haryana", 1, 9), 3: ("Gurgaon-Manesar Urban Complex", 2, 0), 4: ("Gurugram", 2, 5), 5: ("Maharashtra", 1, 9), 6: ("Mumbai", 5, 9),
         7: ("Greater Mumbai", 5, 0), 8: ("Bandra Kurla Complex", 6, 1), 9: ("Andhra Pradesh", 1, 9), 10: ("Nellore (NUDA)", 9, 1), 11: ("Atmakur (NUDA)", 9, 1),
         12: ("Atmakur (KUDA)", 9, 1), 13: ("Uttar Pradesh", 1, 9), 14: ("Hapur-Pilkhua", 13, 1), 15: ("Pune district", 5, 1), 16: ("Bihar", 1, 1), 17: ("West Bengal", 1, 1), 18: ("New Town Kolkata", 17, 3)}


def known() -> Known:
    return Known(BY_ID)


@pytest.mark.parametrize("name, number", [("Gurugram", 4), ("Gurgaon", 4), ("Manesar", 4), ("Bombay", 6), ("Greater Mumbai", 6), ("BKC", 8), ("Nellore", 10), ("Hapur", 14), ("Pune", 15), ("New Town", 18)])
def test_a_town_is_found_by_every_name(name, number):
    assert known().named(name).id == number
    assert known().finder(None)(name).id == number


def test_with_its_state_and_from_another_state():
    find = known().finder(known().named("Haryana"))
    assert find("Gurgaon").id == 4
    assert find("Bombay, Maharashtra").id == 6


def test_two_towns_with_one_name_are_not_guessed():
    assert known().named("Atmakur") is None


def test_a_name_in_two_states_is_not_guessed():
    twice = {**BY_ID, 20: ("Aurangabad", 16, 1), 21: ("Chhatrapati Sambhajinagar", 5, 1)}
    assert Known(twice).named("Aurangabad") is None


def test_other_names_in_a_text_are_seen():
    assert "Bombay" in known().said_in("What is the parking rule in Bombay for offices?")
    assert "Gurgaon" in known().said_in("basement rules in Gurgaon")


def test_cards_of_one_town_go_to_one_place():
    here = {"Karnataka": 1}
    assert find_place("Bangalore", "Karnataka", here) == (None, "Bengaluru")
    assert find_place("Greater Bengaluru area", "Karnataka", here) == (None, "Bengaluru")
    assert find_place("New Town Kolkata", "West Bengal", {"West Bengal": 1}) == (None, "New Town Kolkata")


def test_a_rule_for_several_towns_is_kept_for_the_state():
    assert no_one_place("Nagpur and Pune") and no_one_place("Ajmer, Jodhpur and Kota") and not no_one_place("Daman and Diu")


def test_the_lists_hold_together():
    assert set(town_names.ONE_NAME) <= set(STATES) and set(town_names.LIES_IN) <= set(STATES)
    for state, others in town_names.ALIASES.items():
        assert not {first.lower() for first in others.values()} & set(others), state  # no name leads to another one that leads on
    for state, inner in town_names.INSIDE_OF.items():
        for name, wider in inner.items():
            assert town_names.one_name(name, state) == name and town_names.one_name(wider, state) == wider, (name, wider)
            seen, up = {name}, wider
            while up in inner:
                assert up not in seen
                seen.add(up)
                up = inner[up]
