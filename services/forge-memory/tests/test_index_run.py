"""How many files one round of the index worker takes."""

from forge_memory.index.run import FEWEST, LONG, MOST, SHORT, next_share


def test_short_rounds_grow_and_long_ones_shrink():
    assert next_share(FEWEST, 1.0) == 2 * FEWEST and next_share(MOST, 1.0) == MOST
    assert next_share(64, (SHORT + LONG) / 2) == 64
    assert next_share(64, LONG + 1) == 16 and next_share(FEWEST, LONG + 1) == FEWEST
