"""A town hangs in its district, and is not made a second time when a program names it again. All places here are real names in a made-up library."""

from __future__ import annotations

from forge_memory.db import admin, login
from forge_memory.read.lies_in import hang, moves


def test_a_town_goes_into_its_district_and_stays_one_place(settings, library):
    with login(settings, library, "loader", autocommit=True) as con:
        def add(name, inside=None):
            return con.execute("SELECT add_place(%s, %s, 'a list')", (name, inside)).fetchone()[0]

        country = add("India")
        state = add("Maharashtra", country)
        town, district = add("Pune", state), add("Pune district", state)
        other = add("Goa", country)
    with admin(settings, library, autocommit=True) as con:
        assert ("Pune lies in Pune district (Maharashtra)") in [words for _, _, words in moves(con)]
        hang(con)
        assert moves(con) == [] and hang(con) == []
        assert set(con.execute("SELECT place_up(%s)", (town,)).fetchone()[0]) == {town, district, state, country}
    with login(settings, library, "loader", autocommit=True) as con:
        assert con.execute("SELECT add_place('pune', %s, 'a list')", (state,)).fetchone()[0] == town
        assert con.execute("SELECT add_place('Pune', %s, 'a list')", (other,)).fetchone()[0] != town
        assert con.execute("SELECT add_place('Pune', %s, 'a list')", (country,)).fetchone()[0] != town
