"""A later paper that names no clause, but prints the sentence of the rule again with a new figure. All papers are made up."""

from __future__ import annotations

from datetime import date

import pytest

from forge_memory.phrases import repeats
from forge_memory.read.again import write
from test_links import Linked, lib  # noqa: F401  the fixture
from test_paper_cards import part

COVER = "The ground coverage of commercial plots of every size within the setback lines shown"
OLD = f"4.13 Ground coverage: {COVER} may reach forty percent of the plot."
NEW = f"4.13 Ground coverage: {COVER} has no other limit from today."


def _later(lib: Linked, *ids: int, day: str = "2026-12-23") -> set[tuple[int, int, bool]]:  # noqa: F811
    with lib.login("chat") as con:
        return set(con.execute("SELECT for_piece, piece_id, sure FROM printed_later(%s, %s, %s)", (lib.seal(), list(ids), day)).fetchall())


@pytest.fixture(scope="module")
def town(lib, settings):  # noqa: F811
    place, family = lib.place("Again city"), "Again City Building Rules"
    main, m = lib.written(("clause", "4.13", "", f"Notification No. 7788/2020 dated 01-01-2020\n{OLD}"), ("clause", "4.14", "", "4.14 Staircases: every staircase of assembly buildings needs handrails."),
                          ("clause", None, "", "Principal Secretary Urban Development Department Secretariat Again City copy forwarded"))
    cites, a = lib.written(("clause", "4.13", "", f"Order No. 7788/2020 dated 01-01-2020 is altered.\n{NEW}"), ("clause", "5", "", "5. Copy to the Commissioner for information."))
    silent, b = lib.written(("clause", "2", "", f"The following is ordered: {COVER} is thirty percent."),)
    for paper, role, day, pages in ((main, "main", "2020-01-01", 3), (cites, "change", "2025-09-26", 2), (silent, "change", "2025-11-01", 1)):
        lib.sort(paper, part(place, family, role, day, pages))
    write(settings, lib.database, [cites, silent])
    return {"main": m, "cites": a, "silent": b, "papers": (main, cites, silent)}


def test_the_sentence_leads_to_the_rule_and_is_sure_only_with_number_and_citation(lib, town):  # noqa: F811
    assert _later(lib, *town["main"]) == {(town["main"][0], town["cites"][0], True), (town["main"][0], town["silent"][0], False)}


def test_a_change_counts_only_from_its_day(lib, town):  # noqa: F811
    assert _later(lib, *town["main"], day="2025-10-01") == {(town["main"][0], town["cites"][0], True)}
    assert _later(lib, *town["main"], day="2024-01-01") == set()


def test_writing_again_changes_nothing_and_only_the_door_may_read_it(lib, settings, town):  # noqa: F811
    before = _later(lib, *town["main"])
    write(settings, lib.database, list(town["papers"][1:]))
    assert _later(lib, *town["main"]) == before
    import psycopg

    with lib.login("chat") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("SELECT * FROM printed_again")


def test_a_letterhead_is_no_sentence_of_a_rule(lib, settings):  # noqa: F811
    head = "Principal Secretary Urban Development Department Secretariat Capital copy forwarded for necessary action"
    papers, mains = [], []
    for n in range(5):  # five laws end with the same lines
        place = lib.place(f"Letter city {n}")
        paper, ids = lib.written(("clause", None, "", head))
        lib.sort(paper, part(place, f"Letter Law {n}", "main", "2020-01-01", 1))
        mains.append(ids[0])
    change, _ = lib.written(("clause", None, "", head))
    lib.sort(change, part(place, "Letter Law 4", "change", "2024-01-01", 1))
    papers.append(change)
    write(settings, lib.database, papers)
    assert _later(lib, *mains) == set()


def test_a_clause_printed_again_without_any_change_is_no_change(lib, settings):  # noqa: F811
    place, family = lib.place("Same city"), "Same City Building Rules"
    main, m = lib.written(("clause", "4.13", "", OLD),)
    copy, _ = lib.written(("clause", "4.13", "", OLD.replace("forty", "forty ")),)
    lib.sort(main, part(place, family, "main", "2020-01-01", 1))
    lib.sort(copy, part(place, family, "change", "2024-01-01", 1))
    write(settings, lib.database, [copy])
    assert _later(lib, *m) == set()


def test_one_passage_of_a_change_may_print_two_clauses_again(lib, settings):  # noqa: F811
    place, family = lib.place("Two city"), "Two City Building Rules"
    main, m = lib.written(("clause", "6", "", "6. Validity: the permit once issued shall remain valid for three years without extension."), ("clause", "74", "", f"74. {COVER} may reach forty percent of the plot."),
                          ("clause", "7", "", "7. Completion: the applicant hands over the completion report in white paper."))
    change, a = lib.written(("clause", "74", "", f"74. {COVER} may reach sixty percent of the plot. (6) Validity: the permit once issued exclusively for wells shall remain valid for five years without extension."),)
    lib.sort(main, part(place, family, "main", "2020-01-01", 3))
    lib.sort(change, part(place, family, "change", "2024-01-01", 1))
    write(settings, lib.database, [change])
    assert {(row[0], row[1]) for row in _later(lib, *m)} == {(m[0], a[0]), (m[1], a[0])}


def test_a_model_rule_that_many_towns_copied_is_still_a_rule(lib, settings):  # noqa: F811
    mains = []
    for n in range(6):
        place = lib.place(f"Copy city {n}")
        paper, ids = lib.written(("clause", "4.13", "", OLD),)
        lib.sort(paper, part(place, f"Copy Law {n}", "main", "2020-01-01", 1))
        mains.append(ids[0])
    change, _ = lib.written(("clause", "4.13", "", NEW),)
    lib.sort(change, part(place, "Copy Law 5", "change", "2024-01-01", 1))
    write(settings, lib.database, [change])
    assert {row[0] for row in _later(lib, *mains)} == {mains[-1]}


def test_the_table_of_a_clause_brings_the_change_of_its_text_too(lib, settings):  # noqa: F811
    place, family = lib.place("Half city"), "Half City Building Rules"
    main, m = lib.written(("clause", "4.13", "4.13 Ground coverage", OLD), ("table", "4.13", "4.13 Ground coverage", "| 1 | Open to the sky | platform |"), ("clause", "4.14", "4.14 Stairs", "4.14 Stairs need handrails."))
    change, a = lib.written(("clause", "4.13", "", NEW),)
    lib.sort(main, part(place, family, "main", "2020-01-01", 3))
    lib.sort(change, part(place, family, "change", "2024-01-01", 1))
    write(settings, lib.database, [change])
    assert {(row[0], row[1]) for row in _later(lib, *m)} == {(m[0], a[0]), (m[1], a[0])}


def test_the_search_takes_a_sure_one_as_the_change_and_an_unsure_one_as_maybe(monkeypatch):
    pytest.importorskip("qdrant_client")
    from forge_memory.search.find import Ask, Finder
    from test_answer import hit

    class Con:
        def execute(self, sql, values):
            return [(1, 2, True), (1, 3, False)] if "printed_later" in sql and 1 in values[1] else []

    known = {1: hit(1, OLD), 2: hit(2, NEW, file="f2", code="change"), 3: hit(3, f"{COVER} is thirty percent.", file="f3", code="change")}
    finder = Finder(Con(), None, None)
    monkeypatch.setattr(finder, "open", lambda seal, ids, ask, day: {i: known[i] for i in ids})
    got = finder.with_changes("seal", [known[1]], Ask("ground coverage", 1), date.today(), rank={1: 0})
    assert got[0].changes == (2,) and got[0].maybe_changes == (3,) and {one.piece for one in got} == {1, 2, 3}


def test_another_figure_or_a_word_put_in_does_not_hide_the_sentence():
    assert repeats(OLD, NEW) and not repeats(OLD, "Every staircase of assembly buildings needs handrails.")
