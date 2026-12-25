"""What is not settled is said under the answer. All papers and places are made up, apart from the name of the state."""

from __future__ import annotations

from types import SimpleNamespace

import psycopg
import pytest

from forge_memory.db import admin
from forge_memory.read.open_points import checked, load
from forge_memory.search.shelf import Shelf
from test_links import Linked
from test_paper_cards import part


@pytest.fixture(scope="module")
def lib(settings, library) -> Linked:
    return Linked(settings, library)


@pytest.fixture(scope="module")
def town(lib, settings):
    with admin(settings, lib.database) as con:
        found = con.execute("SELECT id FROM thing WHERE kind = 'place' AND name = 'Sikkim' ORDER BY id LIMIT 1").fetchone()
        state = found[0] if found else con.execute("SELECT add_place('Sikkim', NULL, 'made up for a test')").fetchone()[0]
    main, _ = lib.written(("clause", "1", "", "1. Setbacks."),)
    change, _ = lib.written(("clause", "1", "", "1. In rule 1 a word is replaced."),)
    lib.sort(main, part(state, "Open Rules", "main", "2020-01-01", 1))
    lib.sort(change, part(state, "Open Rules", "change", "2021-01-01", 1))
    return {"state": state, "main": main, "change": change}


def row(means, ids=(), weight="high", kind="which_counts"):
    return {"state": "Sikkim", "ids": list(ids), "kind": kind, "weight": weight, "means": means, "settle": "read the repeal clause"}


def test_points_are_said_for_every_paper_of_the_law_and_go_when_settled(lib, settings, town):
    rows = [row("It is not settled which text counts.", [town["change"][:10]]), row("The fees may be older.", [town["main"][:8]], "low"), row("The fire rules of this state are missing.", kind="missing"),
            row("Nothing to say here at all.", kind="none")]
    assert load(settings, lib.database, rows, "a test") == (3, [])
    with lib.login("chat") as con:
        shelf, seal = Shelf(SimpleNamespace(con=con)), lib.seal()
        assert [o.means for o in shelf.open_points(seal, [town["main"]], town["state"])] == ["It is not settled which text counts.", "The fees may be older."]
        assert [o.means for o in shelf.open_points(seal, [], town["state"])] == ["The fire rules of this state are missing."]
    assert load(settings, lib.database, rows[1:], "a test")[0] == 2
    with lib.login("chat") as con:
        assert [o.weight for o in Shelf(SimpleNamespace(con=con)).open_points(lib.seal(), [town["change"]], town["state"])] == ["low"]


def test_a_list_with_a_mistake_is_refused():
    for wrong in (row("short"), row("It is long enough to say.", ["abc"]), row("It is long enough to say.", kind="maybe"), row("It is long enough to say.", weight="huge")):
        with pytest.raises(ValueError):
            checked(wrong)


def test_the_chat_can_not_write_points(lib, town):
    with lib.login("chat") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("SELECT save_open_points(%s, '[]', 1)", (town["state"],))
    with lib.login("chat") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("SELECT * FROM open_point")
