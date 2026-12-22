"""The bylaw library after the attack round: each test is one way it could have gone wrong. All laws are made up."""

from __future__ import annotations

import itertools

import psycopg
import pytest

from forge_memory.db import admin, login

COUNT = itertools.count(1)


class Library:
    def __init__(self, settings, database) -> None:
        self.settings, self.database = settings, database
        with admin(settings, database) as con:
            con.execute("UPDATE special_group SET open = true WHERE who = 'group:checkers'")
            con.execute("INSERT INTO pack VALUES ('law', 1) ON CONFLICT DO NOTHING")
            con.execute("INSERT INTO item_type VALUES ('law.rule', 'law', 'Rule', 'law', NULL) ON CONFLICT DO NOTHING")

    def login(self, group: str):
        return login(self.settings, self.database, group, autocommit=True)

    def person(self, name: str) -> str:
        with self.login("app") as con:
            return con.execute("SELECT make_pass(%s, 5)", ([f"user:{name}", "group:checkers"],)).fetchone()[0]

    def place(self, name: str) -> int:
        with self.login("loader") as con:
            return con.execute("SELECT add_place(%s, NULL, 'made up')", (f"{name} {next(COUNT)}",)).fetchone()[0]

    def law(self, place: int, *events: tuple[str, str], layer: str = "state") -> int:
        """A held law whose events are already agreed by two people. Set up by the administrator to keep tests short."""
        number = next(COUNT)
        with admin(self.settings, self.database) as con:
            con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", (f"paper{number}",))
            item = con.execute("INSERT INTO item (type_id, title) VALUES ('law.rule', %s) RETURNING id", (f"Rule {number}",)).fetchone()[0]
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, f"paper{number}"))
            law = con.execute(
                "INSERT INTO law (place_id, name, number, made_on, layer, by_itself, known_from, item_id, state) "
                "VALUES (%s, %s, %s, '2020-01-01', %s, 'yes', 'test', %s, 'held') RETURNING id",
                (place, f"Rule {number}", f"R{number}", layer, item)).fetchone()[0]
            for kind, day in events:
                event = con.execute(
                    "INSERT INTO law_event (law_id, kind, on_date, how, proof_hash, proof_page, printed) "
                    "VALUES (%s, %s, %s, 'stated', %s, 1, %s) RETURNING id", (law, kind, day, f"paper{number}", day)).fetchone()[0]
                con.execute("UPDATE law_event SET ok_by = '{a,b}' WHERE id = %s", (event,))
        return law

    def on(self, law: int, day: str, place: int | None = None):
        with self.login("chat") as con:
            return con.execute("SELECT answer, why, warn FROM law_on(%s, %s, %s)", (law, day, place)).fetchone()


@pytest.fixture(scope="module")
def lib(settings, library) -> Library:
    return Library(settings, library)


def test_a_program_can_say_which_state_a_city_lies_in_but_not_change_it(lib):
    state, city, other = lib.place("State"), lib.place("City"), lib.place("Other state")
    with lib.login("loader") as con:
        assert con.execute("SELECT add_place_link(%s, %s, 'census list')", (city, state)).fetchone()[0] is True
        assert con.execute("SELECT add_place_link(%s, %s, 'census list')", (city, state)).fetchone()[0] is False
        with pytest.raises(psycopg.Error, match="already lies in"):
            con.execute("SELECT add_place_link(%s, %s, 'census list')", (city, other))
        with pytest.raises(psycopg.Error, match="circle"):
            con.execute("SELECT add_place_link(%s, %s, 'census list')", (state, city))
    law = lib.law(state, ("notified", "2020-01-01"), ("starts", "2020-01-01"))
    assert lib.on(law, "2024-01-01", city)[0] == "yes"


def test_the_same_city_is_added_once_and_two_states_may_have_one_name(lib):
    one, two = lib.place("State"), lib.place("State")
    with lib.login("loader") as con:
        add = "SELECT add_place(%s, %s, 'census list')"
        first = con.execute(add, ("Rampur", one)).fetchone()[0]
        assert con.execute(add, ("  rampur ", one)).fetchone()[0] == first
        assert con.execute(add, ("Rampur", two)).fetchone()[0] != first
        with pytest.raises(psycopg.Error):
            con.execute(add, ("", one))


def test_old_rules_are_not_a_flat_no_when_the_new_rules_were_struck_down(lib):
    place = lib.place("Struck")
    old = lib.law(place, ("notified", "2020-01-01"), ("starts", "2020-01-01"), ("replaced", "2025-01-01"))
    assert lib.on(old, "2026-12-01")[0] == "no"
    lib.law(place, ("notified", "2025-01-01"), ("starts", "2025-01-01"), ("struck_down", "2026-02-01"))
    assert lib.on(old, "2025-06-01")[0] == "no"
    answer, why, _ = lib.on(old, "2026-12-01")
    assert answer == "not certain"
    assert "may count again" in why


def test_a_checker_can_read_which_rule_stands_above_another(lib):
    with lib.login("checker") as con:
        assert con.execute("SELECT count(*) FROM law_over").fetchone()[0] == 0


def test_a_person_can_take_back_only_the_own_unused_signature(lib):
    place = lib.place("Sign")
    low, high = lib.law(place), lib.law(place)
    first, second = lib.person("asha"), lib.person("ravi")
    ask = "SELECT set_over(%s, %s, %s, 'replaces', %s, %s)"
    with admin(lib.settings, lib.database) as con:
        paper = con.execute("SELECT v.hash FROM law l JOIN item_version v ON v.item_id = l.item_id WHERE l.id = %s", (high,)).fetchone()[0]
    with lib.login("checker") as con:
        assert con.execute(ask, (first, high, low, place, paper)).fetchone()[0] == "needs a second person"
        assert con.execute("SELECT take_back(%s, 'law_over', %s)", (second, low)).fetchone()[0] == 0
        assert con.execute("SELECT take_back(%s, 'law_over', %s)", (first, low)).fetchone()[0] == 1
        assert con.execute(ask, (second, high, low, place, paper)).fetchone()[0] == "needs a second person"
        assert con.execute(ask, (first, high, low, place, paper)).fetchone()[0] == "approved"
        assert con.execute("SELECT take_back(%s, 'law_over', %s)", (second, low)).fetchone()[0] == 0


@pytest.mark.parametrize(("one", "two"), [
    ("Rule 1", "Rule 1 NEW"), ("Rule 1", "Rule 1 (new!)"), ("Building Rules", "Building Rules (PDF 1.2 MB)"),
    ("Building  Rules", "building rules"), ("भवन नियम", "भवन नियम नया"),
])
def test_a_badge_is_not_a_new_title(lib, one, two):
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT tidy_title(%s) = tidy_title(%s)", (one, two)).fetchone()[0]


@pytest.mark.parametrize(("one", "two"), [
    ("Rule 1", "Rule 2"), ("Building Rules 2017", "Building Rules 2027"), ("Building Rules", "Draft Building Rules"),
    ("New Town Rules", "Town Rules"), ("Rules", "Rules Amendment"),
])
def test_a_real_change_of_title_is_still_seen(lib, one, two):
    with admin(lib.settings, lib.database) as con:
        assert not con.execute("SELECT tidy_title(%s) = tidy_title(%s)", (one, two)).fetchone()[0]


def test_one_notice_in_two_spellings_is_one(lib):
    place = lib.place("Spelling")
    ask = "SELECT cited(%s, NULL, %s, %s, %s, 1, NULL)"
    with lib.login("worker") as con:
        first = con.execute(ask, (place, "77/2024", "2024-05-01", "Rules 2024")).fetchone()[0]
        assert con.execute(ask, (place, "77\u20442024", "2024-05-01", "the rules")).fetchone()[0] == first
        assert con.execute(ask, (place, "77-24", None, "the 2024 rules")).fetchone()[0] == first
        undated = con.execute(ask, (place, "500/2021", None, "some rules")).fetchone()[0]
        assert con.execute(ask, (place, "500/2021", "2021-03-01", "Rules 2021")).fetchone()[0] == undated
        # A bare number starts again every year, so it is never enough to say "the same".
        bare = con.execute(ask, (place, "12", "2019-01-01", "Order one")).fetchone()[0]
        assert con.execute(ask, (place, "12", None, "Order two")).fetchone()[0] != bare


def test_a_file_that_changes_back_is_announced_again(lib):
    with admin(lib.settings, lib.database) as con:
        source = con.execute("INSERT INTO source (kind, name) VALUES ('site', %s) RETURNING id", (f"site {next(COUNT)}",)).fetchone()[0]
        place = lib.place("Site")
        con.execute("INSERT INTO law_site (source_id, place_id, url, role, way, rights, rights_proof) VALUES "
                    "(%s, %s, 'https://rules.example/list', 'department', 'list', 'ok', 'made up')", (source, place))
        found = con.execute("INSERT INTO found (source_id, key, title, title_from, sort) VALUES (%s, 'k', 'Rule', 'link', 'law') RETURNING id", (source,)).fetchone()[0]
        con.execute("INSERT INTO original (hash, place, media) VALUES ('back_a', 'x', 'pdf'), ('back_b', 'x', 'pdf')")

    def alarm() -> bool:
        with lib.login("checker") as con:
            return con.execute("SELECT count(*) FROM law_alarm WHERE what = 'file changed' AND id = %s", (found,)).fetchone()[0] == 1

    def fetch(file_hash: str) -> None:
        with lib.login("loader") as con:
            con.execute("SELECT add_file(%s, %s, 'rules.example')", (found, file_hash))

    fetch("back_a")
    fetch("back_a")
    assert not alarm()
    fetch("back_b")
    assert alarm()
    with lib.login("checker") as con:
        con.execute("SELECT seen_changed_file(%s, %s, 'seen')", (lib.person("asha"), found))
    assert not alarm()
    fetch("back_b")  # the same file again is no news
    assert not alarm()
    fetch("back_a")
    assert alarm()
