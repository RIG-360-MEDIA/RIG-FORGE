"""Where a rulebook says it does not count. All places and rules are made up, apart from one well-known authority."""

import pytest

from forge_memory.read.left_out import left_out

KNOWN = {"Sampleton": 1, "Testville": 2, "Hyderabad": 3}


@pytest.mark.parametrize(("text", "places"), [
    ("(2) They shall apply to all urban areas of the State excluding Sampleton Municipal Area.", {1}),
    ("It extends to the whole of the State except the areas of Sampleton and Testville.", {1, 2}),
    ("Applicable to all Planning Authorities except Municipal Corporation of Greater Sampleton, and others.", {1}),
    ("These Rules shall apply to all Municipalities in the State except for GHMC area", {3}),
    ("It extends to the whole State excluding cantonment areas.", set()),
    ("The fee of Sampleton shall apply except in Testville.", set()),
    ("These rules shall apply to buildings in Sampleton except as provided in the plan of Testville.", set()),
    ("They shall apply to the whole of Sampleton.", set()),
    ("These rules shall come into force on 1 May; Testville is excluded from table 3.", set())])
def test_places_a_rulebook_leaves_out(text, places):
    assert {row.place for row in left_out([(1, text)], KNOWN)} == places
