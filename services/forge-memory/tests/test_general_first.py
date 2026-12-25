"""The rules for everybody come before those of a scheme nobody asked about, and nothing is lost on the way."""

import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from forge_memory.search.find import general_first  # noqa: E402
from forge_memory.search.found import Hit  # noqa: E402


def hit(piece: int, paper: str) -> Hit:
    return Hit(piece, paper, 1, [], paper, date(2025, 1, 1), "", None, "clause", "text", None, "latest", "", None, False)


SCHEME, RULES = "Transit Oriented Development Policy, 2025", "Northland Building Regulations, 2010"


def order(pool: list[Hit], asked: str, how_many: int = 4) -> list[int]:
    return [one.piece for one in general_first(pool, asked, how_many)]


def test_a_scheme_stands_behind_the_general_rules_but_stays_in_sight():
    pool = [*(hit(n, SCHEME) for n in (1, 2, 3)), *(hit(n, RULES) for n in (4, 5, 6))]
    assert order(pool, "front setback for a 200 sq m plot") == [4, 5, 1, 2, 6, 3]


def test_it_stays_where_it_is_when_the_question_is_about_it_or_nothing_else_is_there():
    pool = [hit(1, SCHEME), hit(2, RULES)]
    assert order(pool, "front setback near a metro station") == [1, 2]
    assert order(pool[:1], "front setback") == [1] and order([], "front setback") == []


def test_high_buildings_are_known_by_their_height():
    pool = [hit(1, "Order on High-rise Buildings, 2020"), hit(2, RULES)]
    assert order(pool, "side setback for a building of 24 m") == [1, 2] and order(pool, "side setback for a 200 sq m plot") == [2, 1]


def test_of_two_copies_the_one_with_its_columns_apart_stays():
    from forge_memory.search.find import once

    good = "| Plot area | Front | Rear |\n|---|---|---|\n| 100 to 200 | 2.5 | 1.5 |\n| 200 to 300 | 3.0 | 2.0 |"
    squeezed = "| Plot area Front Rear |\n|---|\n| 100 to 200 2.5 1.5 |\n| 200 to 300 3.0 2.0 |"
    one, two = (Hit(n, f"f{n}", 1, [], "Rules", date(2020, 1, 1), "", None, "table", body, None, "latest", "", None, False) for n, body in ((1, squeezed), (2, good)))
    assert [hit.piece for hit in once([one, two])] == [2] and [hit.piece for hit in once([two, one])] == [2]
