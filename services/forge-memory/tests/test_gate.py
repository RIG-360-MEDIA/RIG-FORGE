"""A worse search build can not go live. Bad builds are planted, each bad in one way only, and each must be refused for that reason."""

from __future__ import annotations

import itertools

import psycopg
import pytest

from conftest import Firm
from forge_memory.db import admin

COUNT = itertools.count(1)
LANGS = ("en", "hi")
EACH = 60  # questions per language


class Gate(Firm):
    def __init__(self, settings, database) -> None:
        super().__init__(settings, database)
        with admin(settings, database) as con:
            con.execute("UPDATE special_group SET open = true")
            con.execute("INSERT INTO promise (right_when_answered, min_share_answered, max_dangerous, p95_ms, min_asked, group_may_lose) "
                        "VALUES (0.80, 0.80, 0, 3000, 100, 1)")
            self.hidden = self._set(con, "sealed", True)
            self.open_set = self._set(con, "practice", False)
        self.checker = self.make_pass("user:5", "group:checkers", minutes=60)

    @staticmethod
    def _set(con, name: str, hidden: bool) -> int:
        number = con.execute("INSERT INTO question_set (name, hidden) VALUES (%s, %s) RETURNING id", (name, hidden)).fetchone()[0]
        for lang in LANGS:
            for n in range(EACH):
                q = con.execute("INSERT INTO test_question (kind, lang, question, should, came_from) VALUES ('rule', %s, %s, 'answer', 'made up') RETURNING id",
                                (lang, f"{name} {lang} {n}")).fetchone()[0]
                con.execute("INSERT INTO question_in VALUES (%s, %s)", (number, q))
        return number

    def build(self) -> int:
        n = next(COUNT)
        with self.login("worker") as con:
            con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES (%s, 'm', %s)", (f"b{n}", f"from {n}"))
        with admin(self.settings, self.database) as con:
            return con.execute("SELECT id FROM index_build WHERE name = %s", (f"b{n}",)).fetchone()[0]

    def test(self, build: int, *, wrong=(0, 0), silent=0, dangerous=0, ms=900, leave_out=0, on: int | None = None) -> int:
        """wrong: how many are answered wrongly in English and in Hindi."""
        chosen = on or self.hidden
        with admin(self.settings, self.database) as con:
            rows = con.execute("SELECT q.id, q.lang FROM question_in i JOIN test_question q ON q.id = i.question_id WHERE i.set_id = %s ORDER BY q.id", (chosen,)).fetchall()
        with self.login("tester") as con, con.transaction():
            con.execute("INSERT INTO test_run (build_id, set_id) VALUES (%s, %s)", (build, chosen))
            run = con.execute("SELECT max(id) FROM test_run WHERE build_id = %s", (build,)).fetchone()[0]
            left = dict(zip(LANGS, wrong, strict=True))
            for n, (question, lang) in enumerate(rows[leave_out:]):
                bad = left[lang] > 0
                left[lang] -= bad
                quiet = not bad and n >= len(rows) - leave_out - silent
                danger = dangerous > n
                con.execute("INSERT INTO test_result VALUES (%s, %s, %s, %s, %s, %s)",
                            (run, question, "not_found" if quiet else "answer", not (bad or quiet or danger), danger, ms))
        return run

    def go(self, build: int, who: str | None = None) -> str:
        with self.login("checker") as con:
            return con.execute("SELECT go_live(%s, %s)", (who or self.checker, build)).fetchone()[0]

    def live(self) -> int | None:
        with admin(self.settings, self.database) as con:
            row = con.execute("SELECT id FROM index_build WHERE live").fetchone()
        return row[0] if row else None


@pytest.fixture(scope="module")
def gate(settings, make_database) -> Gate:
    one = Gate(settings, make_database("firm_gate"))
    first = one.build()
    one.test(first, wrong=(3, 3))
    assert one.go(first) == "live"
    return one


BAD = {
    "never tested": (None, "not tested"),
    "tested only on the open questions": ("open", "not tested"),
    "test stopped half way": (dict(leave_out=1), "not finished"),
    "one dangerous answer": (dict(dangerous=1), "below the promise"),
    "too many wrong answers": (dict(wrong=(12, 12)), "below the promise"),
    "says not found too often": (dict(silent=30), "below the promise"),
    "too slow": (dict(ms=3200), "below the promise"),
    "better in English but worse in Hindi": (dict(wrong=(0, 6)), "worse than the live one in: rule/hi"),
}


@pytest.mark.parametrize("name", BAD)
def test_a_bad_build_is_refused(gate, name):
    how, reason = BAD[name]
    build, before = gate.build(), gate.live()
    if how == "open":
        gate.test(build, on=gate.open_set)
    elif how is not None:
        gate.test(build, **how)
    with pytest.raises(psycopg.Error, match=reason):
        gate.go(build)
    assert gate.live() == before


def test_a_build_with_changes_waiting_is_refused(gate):
    build = gate.build()
    gate.test(build)
    gate.add_file("late file", "words that the build has not seen", ["user:5"])
    with pytest.raises(psycopg.Error, match="changes waiting"):
        gate.go(build)


def test_a_second_try_on_the_same_questions_is_refused(gate):
    build = gate.build()
    gate.test(build, wrong=(12, 12))
    with pytest.raises(psycopg.Error):
        gate.test(build)


def test_results_and_questions_can_not_be_changed_afterwards(gate):
    build = gate.build()
    run = gate.test(build, wrong=(12, 12))
    for group in ("tester", "worker", "checker"):
        with gate.login(group) as con, pytest.raises(psycopg.Error):
            con.execute("UPDATE test_result SET good = true WHERE run_id = %s", (run,))
        with gate.login(group) as con, pytest.raises(psycopg.Error):
            con.execute("DELETE FROM question_in WHERE set_id = %s", (gate.hidden,))
    with admin(gate.settings, gate.database) as con, pytest.raises(psycopg.Error, match="locked"):
        con.execute("INSERT INTO question_in SELECT %s, max(question_id) FROM question_in WHERE set_id = %s", (gate.hidden, gate.open_set))


@pytest.mark.parametrize("names", [("user:9",), ("group:checkers",)])
def test_only_a_named_checker_may_switch(gate, names):
    build = gate.build()
    gate.test(build)
    with pytest.raises(psycopg.Error, match="only a checker"):
        gate.go(build, gate.make_pass(*names))


def test_no_login_can_switch_around_the_gate(gate):
    build = gate.build()
    for group in ("worker", "tester", "loader", "app", "chat", "checker"):
        with gate.login(group) as con, pytest.raises(psycopg.Error):
            con.execute("UPDATE index_build SET live = (id = %s)", (build,))
    with gate.login("worker") as con, pytest.raises(psycopg.Error):
        con.execute("INSERT INTO index_build (name, search_model, made_from, live) VALUES ('cheat', 'm', 'cheat', true)")


def test_a_better_build_goes_live_and_undo_brings_the_old_one_back(gate):
    """Last on purpose: the live build changes here."""
    with admin(gate.settings, gate.database) as con:  # the waiting change from above is taken in by all builds
        con.execute("INSERT INTO index_done (build_id, hash, n, entries) SELECT b.id, f.hash, f.n, 1 FROM index_build b CROSS JOIN index_file f "
                    "ON CONFLICT (build_id, hash) DO UPDATE SET n = EXCLUDED.n")
    before, build = gate.live(), gate.build()
    gate.test(build, wrong=(1, 1))
    with admin(gate.settings, gate.database) as con:
        con.execute("INSERT INTO index_done (build_id, hash, n, entries) SELECT %s, f.hash, f.n, 1 FROM index_file f ON CONFLICT (build_id, hash) DO UPDATE SET n = EXCLUDED.n", (build,))
    assert gate.go(build) == "live" and gate.live() == build
    with gate.login("checker") as con:
        assert con.execute("SELECT go_back(%s, 'answers felt worse')", (gate.checker,)).fetchone()[0] == before
    assert gate.live() == before
