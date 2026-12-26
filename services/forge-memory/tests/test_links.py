"""Links in the library, with real logins: pointers both ways, changes tied to their rule, table or annexure. All papers are made up."""

from __future__ import annotations

from types import SimpleNamespace

import psycopg
import pytest

from forge_memory.db import admin
from forge_memory.read import left_out
from forge_memory.read.links import write
from forge_memory.search.shelf import Shelf
from test_paper_cards import Papers, part


class Linked(Papers):
    def written(self, *pieces: tuple[str, str | None, str, str]) -> tuple[str, list[int]]:
        """pieces: kind, clause key, heading, body; one page each."""
        file_hash = self.paper(1)
        with self.login("worker") as con, con.transaction():
            reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '2', %s) RETURNING id", (file_hash, len(pieces))).fetchone()[0]
            ids = []
            for n, (kind, key, heading, body) in enumerate(pieces, 1):
                con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, 'text')", (reading, n))
                ids.append(con.execute("INSERT INTO piece (reading_id, seq, kind, body, clause_key, heading) VALUES (%s, %s, %s, %s, %s, %s) RETURNING id", (reading, n, kind, body, key, heading)).fetchone()[0])
                con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, %s)", (ids[-1], n))
            con.execute("SELECT use_reading(%s)", (reading,))
        return file_hash, ids

    def seal(self) -> str:
        with self.login("app") as con:
            return con.execute("SELECT make_pass('{user:1,group:everyone}', 5)").fetchone()[0]

    def along(self, *ids: int, most: int = 6) -> list[tuple]:
        with self.login("chat") as con:
            return con.execute("SELECT for_piece, piece_id, way, said, several, other_paper FROM comes_along(%s, %s, %s)", (self.seal(), list(ids), most)).fetchall()

    def changes(self, *ids: int, day: str = "2026-12-23") -> set[tuple[int, int]]:
        with self.login("chat") as con:
            return {(row[0], row[1]) for row in con.execute("SELECT for_piece, piece_id FROM rule_changes(%s, %s, %s)", (self.seal(), list(ids), day))}

    def sure(self, mains: list[int], changes: list[int]) -> set[tuple[int, int]]:
        with self.login("chat") as con:
            return {tuple(row) for row in con.execute("SELECT for_piece, piece_id FROM sure_changes(%s, %s, %s)", (self.seal(), mains, changes))}


@pytest.fixture(scope="module")
def lib(settings, library) -> Linked:
    return Linked(settings, library)


@pytest.fixture(scope="module")
def town(lib, settings):
    """A main rule of 2017 and two later changes; the second one alters what the first one altered."""
    place, family = lib.place("Link city"), "Link City Building Rules"
    main, m = lib.written(("clause", "12", "12. Setbacks", "12. The setback shall be as per Table 7, subject to rule 13 and Annexure IX."), ("table", "12", "12. Setbacks", "Table 7: Setback\n| Plot | m |\n| 100 | 2 |"),
                          ("clause", "13", "13. Height", "13. Height is 15 m."), ("clause", None, "ANNEXURE-II", "Name of the owner"), ("clause", "14", "14. Stairs", "14. Stairs are 1 m wide."))
    one, a = lib.written(("clause", "1", "", "1. In the said rules, in rule 13, for \"15 m\", the figure \"16 m\" shall be substituted."), ("clause", "2", "", "2. Table 7 shall be substituted by the following:"),
                         ("table", None, "", "| Plot | m |\n| 100 | 3 |"), ("clause", "3", "", "3. In Annexure-II, the word \"owner\" shall be omitted. Fees are as per Annexure II."))
    two, b = lib.written(("clause", "1", "", "1. In rule 13, the figure \"18 m\" shall be substituted."),)
    for paper, role, day, pages in ((main, "main", "2017-01-01", 5), (one, "change", "2020-01-01", 4), (two, "change", "2023-01-01", 1)):
        lib.sort(paper, part(place, family, role, day, pages))
    write(settings, lib.database, [main, one, two])
    return {"main": m, "one": a, "two": b, "place": place, "papers": (main, one, two)}


def test_a_clause_brings_its_table_and_the_table_its_clause(lib, town):
    clause, table, rule13, *_ = town["main"]
    got = lib.along(clause)
    assert (clause, table, "names", "table 7", False, False) in got and (clause, rule13, "names", "rule 13", False, False) in got
    assert (clause, None, "names", "annexure ix", False, False) in got, "the pointer is known, its target is missing: that is said"
    assert (table, clause, "named_by", "table 7", False, False) in lib.along(table)


def test_the_shelf_brings_the_same_for_many_passages(lib, town):
    m = town["main"]
    with lib.login("chat") as con:
        rows = Shelf(SimpleNamespace(con=con)).along(lib.seal(), [*m, *range(10**9, 10**9 + 60)])
    assert {(row.for_piece, row.piece, row.way) for row in rows} == {row[:3] for row in lib.along(*m)}
    lost = [row for row in rows if row.piece is None]
    assert [row.said for row in lost] == ["annexure ix"], "named, but not in the library: it is said, not hidden"


def test_a_change_that_points_at_an_annexure_finds_it_in_the_main_rule(lib, town):
    assert (town["one"][3], town["main"][3], "names", "annexure ii", False, True) in lib.along(town["one"][3])


def test_a_change_is_tied_to_the_rule_the_table_and_the_annexure(lib, town):
    clause, table, height, annexure, stairs = town["main"]
    one, two = town["one"], town["two"]
    assert lib.changes(height) == {(height, one[0]), (height, two[0])}
    assert lib.changes(table) >= {(table, one[1]), (table, one[2])}, "the new table comes with the instruction"
    assert lib.changes(annexure) == {(annexure, one[3])}
    assert lib.changes(stairs) == set()


def test_a_change_that_was_changed_again_brings_the_later_one(lib, town):
    assert lib.changes(town["one"][0]) == {(town["one"][0], town["two"][0])}
    assert lib.changes(town["two"][0]) == set()


def test_only_changes_of_that_day_count(lib, town):
    height = town["main"][2]
    assert lib.changes(height, day="2021-06-01") == {(height, town["one"][0])}


def test_writing_again_changes_nothing_and_a_new_reading_gets_its_links_again(lib, settings, town):
    before = lib.along(*town["main"], most=20)
    write(settings, lib.database, town["papers"])
    assert lib.along(*town["main"], most=20) == before


def test_the_same_number_twice_keeps_both_marked(lib, settings):
    paper, ids = lib.written(("clause", "1", "", "The width is as per Table 3."), ("table", None, "", "Table 3: old\n| 1 |"), ("clause", "2", "", "2. Text"), ("table", None, "", "Table 3: new\n| 2 |"))
    lib.sort(paper, part(lib.place("Twice city"), "Twice Rules", "main", "2020-01-01", 4))
    write(settings, lib.database, [paper])
    assert {row[1:5] for row in lib.along(ids[0])} == {(ids[1], "names", "table 3", True), (ids[3], "names", "table 3", True)}


def test_walls(lib, town):
    with lib.login("chat") as con:
        with pytest.raises(psycopg.Error, match="pass not valid"):
            con.execute("SELECT * FROM comes_along('user:1|1|x', '{1}')")
        with pytest.raises(psycopg.Error, match="too many"):
            con.execute("SELECT * FROM comes_along(%s, %s)", (lib.seal(), list(range(1, 60))))
        for forbidden in ("SELECT * FROM refers_to", "SELECT save_links('x', '[]', '[]')"):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                con.execute(forbidden)
    with lib.login("worker") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("DELETE FROM change_tie WHERE false")
    with lib.login("worker") as con, pytest.raises(psycopg.Error, match="another paper"):
        con.execute("SELECT save_links(%s, %s::jsonb, '[]')", (town["papers"][0], f'[{{"piece": {town["one"][0]}, "said": "x", "label": "x", "to": []}}]'))


def test_a_paper_that_may_not_be_seen_brings_nothing(lib, town):
    with admin(lib.settings, lib.database) as con:
        con.execute("UPDATE item SET deleted_at = now() WHERE id = (SELECT item_id FROM item_version WHERE hash = %s)", (town["papers"][1],))
    try:
        assert all(row[1] not in town["one"] for row in lib.along(*town["main"], most=20))
    finally:
        with admin(lib.settings, lib.database) as con:
            con.execute("UPDATE item SET deleted_at = NULL WHERE id = (SELECT item_id FROM item_version WHERE hash = %s)", (town["papers"][1],))


def test_a_rule_that_an_earlier_change_put_in_is_found_there(lib, settings):
    place, family = lib.place("Insert city"), "Insert City Building Rules"
    main, m = lib.written(("clause", "12", "", "12. Setback."), ("clause", "13", "", "13. Height."))
    one, a = lib.written(("clause", None, "", "After rule 12, the following shall be inserted, namely:-"), ("clause", None, "", "12A. Lifts.- One lift."))
    two, b = lib.written(("clause", None, "", "In rule 12A, \"two lifts\" shall be substituted."), ("clause", None, "", "In section 3A of the Sample Stamp Duty Act, the word \"x\" shall be omitted."))
    for paper, role, day, pages in ((main, "main", "2017-01-01", 2), (one, "change", "2020-01-01", 2), (two, "change", "2023-01-01", 2)):
        lib.sort(paper, part(place, family, role, day, pages))
    write(settings, lib.database, [main, one, two])
    assert (a[1], b[0]) in lib.changes(a[1])
    with lib.login("worker") as con:
        assert con.execute("SELECT count(*) FROM change_tie WHERE piece_id = %s", (b[1],)).fetchone()[0] <= 1


def test_a_place_the_rulebook_leaves_out(lib, settings):
    state = lib.place("Outer state")
    with admin(settings, lib.database) as con:
        inner = con.execute("SELECT add_place('Innertown', %s, 'made up for a test')", (state,)).fetchone()[0]
    paper, _ = lib.written(("clause", "1", "", "1. These rules shall apply to all municipalities of the State except Innertown."),)
    lib.sort(paper, part(state, "Outer Rules", "main", "2020-01-01", 1))
    assert left_out.write(settings, lib.database) == 1 and left_out.write(settings, lib.database) == 0
    with admin(settings, lib.database) as con:
        assert con.execute("SELECT n.place_id FROM part_not_in n JOIN paper_part p ON p.id = n.part_id WHERE p.hash = %s", (paper,)).fetchall() == [(inner,)]


def test_the_old_words_show_the_right_rule(lib, settings):
    """The main text has "2." twice and lost the number of rule 9; the quoted words decide."""
    place, family = lib.place("Proof city"), "Proof City Building Rules"
    main, m = lib.written(("clause", "2", "2. Definitions", "2. Basement means a storey wholly under the ground level."), ("clause", "2", "Shops > 2. Shops", "2. Shops open at nine."),
                          ("clause", None, "", "The width of a private garage door is at least three metres in all."))
    change, c = lib.written(("clause", "1", "", "1. In rule 2, for the words \"a storey wholly under\", the words \"a storey partly under\" shall be substituted."),
                            ("clause", "2", "", "2. In rule 9, for the words \"garage door is at least three metres\", the words \"garage door is at least four metres\" shall be substituted."))
    lib.sort(main, part(place, family, "main", "2017-01-01", 3))
    lib.sort(change, part(place, family, "change", "2020-01-01", 2))
    write(settings, lib.database, [main, change])
    with admin(settings, lib.database) as con:
        rows = con.execute("SELECT t.piece_id, x.to_piece FROM change_tie t JOIN change_tie_to x ON x.tie_id = t.id WHERE t.piece_id = ANY (%s)", (c,)).fetchall()
    assert (c[0], m[0]) in rows and [to for of, to in rows if of == c[1]] == [m[2]]


def test_a_row_with_a_serial_number_is_not_the_rule_of_that_number(lib, settings):
    place, family = lib.place("Row city"), "Row City Building Rules"
    main, m = lib.written(("clause", "4", "4. Permit", "4. The permit is valid for three years after the approval."), ("clause", "5", "5. Fees", "5. Fees are paid in advance."))
    change, c = lib.written(("table", None, "", "| Rule | Existing provision | Proposed provision |\n|---|---|---|\n| 4 | permit valid three years after approval | permit valid five years after approval |\n| 5 | Largetown Hilltown Rivertown | Other towns altogether |"),)
    lib.sort(main, part(place, family, "main", "2017-01-01", 2))
    lib.sort(change, part(place, family, "change", "2020-01-01", 1))
    write(settings, lib.database, [main, change])
    with admin(settings, lib.database) as con:
        rows = con.execute("SELECT t.number, x.to_piece FROM change_tie t LEFT JOIN change_tie_to x ON x.tie_id = t.id WHERE t.piece_id = %s", (c[0],)).fetchall()
    assert set(rows) == {("4", m[0]), ("5", None)}


def _changed(lib, settings, name: str, *, main: list, early: list = (), late: list) -> tuple[list[int], list[int], set[tuple[int, int]]]:
    """A main text, perhaps an earlier change, and the change looked at. Returns the ids of the first two and the ties of the last one."""
    place, town = lib.place(f"{name} city"), []
    for role, day, pieces in (("main", "2017-01-01", main), ("change", "2019-01-01", early), ("change", "2021-01-01", late)):
        if pieces:
            paper, ids = lib.written(*pieces)
            lib.sort(paper, part(place, name, role, day, len(pieces)))
            town.append((paper, ids))
    write(settings, lib.database, [paper for paper, _ in town])
    with admin(settings, lib.database) as con:
        ties = con.execute("SELECT t.piece_id, x.to_piece FROM change_tie t JOIN change_tie_to x ON x.tie_id = t.id WHERE t.piece_id = ANY(%s)", (town[-1][1],)).fetchall()
    return town[0][1], town[1][1] if early else [], set(ties)


def test_words_put_into_a_later_rule_19a_are_not_tied_to_rule_19(lib, settings):
    main, early, ties = _changed(lib, settings, "Inferred Town Building Rules", main=[("clause", "19", "19. Deviation", "19. The owner shall tell the officer of any deviation.")],
                                 early=[("clause", "1", "", "1. After rule 19, the following rule shall be inserted, namely:- \"19A. Low risk buildings and small sheds need no permit.\"")],
                                 late=[("clause", "1", "", "1. In rule 19A, after the words \"Low risk buildings\", the words \"and medium ones\" shall be inserted.")])
    assert main[0] not in {to for _, to in ties} and early[0] in {to for _, to in ties}


def test_a_new_rule_still_goes_behind_the_one_before(lib, settings):
    main, _, ties = _changed(lib, settings, "New Rule Town Building Rules", main=[("clause", "19", "19. Deviation", "19. The owner shall tell the officer.")],
                             late=[("clause", "1", "", "1. Insertion of new rule 19A. After rule 19, the following rule 19A shall be inserted, namely:- \"19A. Sheds need no permit.\"")])
    assert main[0] in {to for _, to in ties}


def test_an_order_that_changes_rule_8_does_not_change_section_8_of_the_act(lib, settings):
    main, _, ties = _changed(lib, settings, "Kind Town Planning Act, 1971", main=[("clause", "8", "8. Authorities", "8. Every authority shall be a body.")],
                             late=[("clause", "1", "", "1. In rule 8, for the words \"in four instalments\", the words \"at once\" shall be substituted.")])
    assert not ties


def test_a_rule_is_not_item_20_of_a_form(lib, settings):
    paper, ids = lib.written(*[("clause", str(n), f"{n}. Rule", f"{n}. Rule text.") for n in range(1, 9)], ("clause", None, "APPENDIX-A3", "APPENDIX-A3 [See rule 20] Completion certificate"),
                             ("clause", "20", "APPENDIX-A4 > 20. Certificate", "20. Certified that the plan is right."))
    write(settings, lib.database, [paper])
    assert ids[-1] not in {row[1] for row in lib.along(ids[-2])}


def test_the_changes_of_another_law_in_the_same_gazette_are_not_ours(lib, settings):
    main, _, ties = _changed(lib, settings, "Gazette Town Planning Act, 1966", main=[("clause", "17", "17. Plans", "17. Every plan shall be drawn to scale."), ("clause", "9", "9. Fees", "9. Fees are paid at once.")],
                             late=[("clause", "1", "", "1. This Act may be called the Gazette Goods and Services Tax (Amendment) Act, 2021."), ("clause", "2", "", "2. In section 17, the word \"drawn\" shall be omitted."),
                                   ("clause", "1", "", "1. This Act may be called the Gazette Town Planning (Amendment) Act, 2021."), ("clause", "2", "", "2. In section 9, the words \"at once\" shall be omitted.")])
    assert {to for _, to in ties} == {main[1]}


def test_only_a_change_that_cites_its_rule_is_sure(lib, settings):
    place, family = lib.place("Citing city"), "Citing City Building Rules"
    main, m = lib.written(("clause", "13", "13. Height", "Notification No. 4521/2017 dated 01-01-2017\n13. Height is 15 m."), ("clause", "14", "14. Stairs", "14. Stairs are 1 m wide."))
    cites, a = lib.written(("clause", "1", "", "In the rules issued with No. 4521/2017 dated 01-01-2017, in rule 13, for \"15 m\", the figure \"16 m\" shall be substituted."),)
    silent, b = lib.written(("clause", "1", "", "1. In the said rules, in rule 13, for \"15 m\", the figure \"18 m\" shall be substituted."),)
    for paper, role, day, pages in ((main, "main", "2017-01-01", 2), (cites, "change", "2020-01-01", 1), (silent, "change", "2023-01-01", 1)):
        lib.sort(paper, part(place, family, role, day, pages))
    write(settings, lib.database, [main, cites, silent])
    assert lib.changes(m[0]) == {(m[0], a[0]), (m[0], b[0])}, "both are shown"
    assert lib.sure(m, [*a, *b]) == {(m[0], a[0])}, "the other one only may belong to it"


def test_a_change_of_the_rules_of_2019_is_not_tied_to_those_of_2011(lib, settings):
    place, ids = lib.place("Edition city"), {}
    for name, role, day, text in (("Edition City Building Rules, 2011", "main", "2011-02-14", "13. Height is 15 m."), ("Edition City Building Rules, 2019", "main", "2019-11-02", "13. Height is 18 m."),
                                  ("Edition City Building Rules, 2019", "change", "2020-09-24", "1. In rule 13, for \"18 m\", the figure \"21 m\" shall be substituted.")):
        paper, some = lib.written(("clause", text[:text.index(".")], "", text))
        card = part(place, name, role, day, 1)
        lib.sort(paper, {**card, "title": name if role == "main" else f"{name}: change of {day}"})
        ids[name[-4:], role] = (paper, some[0])
    write(settings, lib.database, [paper for paper, _ in ids.values()])
    change = ids["2019", "change"][1]
    assert lib.changes(ids["2019", "main"][1]) == {(ids["2019", "main"][1], change)} and not lib.changes(ids["2011", "main"][1])


def test_a_whole_rule_printed_behind_its_change_is_a_rule_of_its_own(lib, settings):
    place, name = lib.place("Two in one city"), "Two In One City Building Rules, 2019"
    paper, ids = lib.written(("clause", "8", "", "8. In rule 13, for \"18 m\", the figure \"21 m\" shall be substituted."), ("clause", "8", "8. Fees", "8. Fees are paid at once."), ("clause", "13", "13. Height", "13. Height is 18 m."))
    lib.sort(paper, {**part(place, name, "change", "2020-09-24", 1), "title": f"{name}: change of 2020-09-24"}, {**part(place, name, "main", "2019-11-02", 3), "from": 2, "title": name})
    write(settings, lib.database, [paper])
    assert lib.changes(ids[2]) == {(ids[2], ids[0])} and not lib.changes(ids[1])


def unplaced(lib, *ids: int, day: str = "2026-12-23") -> list[tuple[int, int, int]]:
    with lib.login("chat") as con:
        return con.execute("SELECT for_piece, piece_id, places FROM unplaced_changes(%s, %s, %s)", (lib.seal(), list(ids), day)).fetchall()


@pytest.fixture(scope="module")
def lost(lib, settings):
    """A main rule and four later papers: one is tied, one names a clause and a table that the main text does not have, one is of another year's rules, one names nothing."""
    place = lib.place("Lost city")
    main, m = lib.written(("clause", "12", "12. Setbacks", "12. The setback is 2 m."), ("clause", "13", "13. Height", "13. Height is 15 m."))
    good, _ = lib.written(("clause", "1", "", "1. In the said rules, in rule 13, for \"15 m\", the figure \"16 m\" shall be substituted."),)
    bad, b = lib.written(("clause", "1", "", "1. In rule 77, the figure \"18 m\" shall be substituted."), ("clause", "2", "", "2. Table 9 shall be substituted by the following:"))
    mute, q = lib.written(("clause", None, "", "The setbacks of plots near the lake are doubled."),)
    for paper, role, day, pages in ((main, "main", "2017-01-01", 2), (good, "change", "2020-01-01", 1), (bad, "change", "2021-01-01", 2), (mute, "change", "2023-01-01", 1)):
        lib.sort(paper, part(place, "Lost City Building Rules", role, day, pages))
    write(settings, lib.database, [main, good, bad, mute])
    return {"main": m, "bad": b, "mute": q}


def test_a_change_without_a_place_is_told_with_every_clause_of_the_rule(lib, lost):
    for piece in lost["main"]:
        assert unplaced(lib, piece) == [(piece, lost["mute"][0], 1), (piece, lost["bad"][0], 2)], "the newest first, one row for each paper; the tied paper is not in it"


def test_a_change_of_a_later_day_is_not_told_for_an_earlier_one(lib, lost):
    assert [row[1] for row in unplaced(lib, lost["main"][0], day="2021-06-01")] == [lost["bad"][0]]


def test_where_every_change_has_its_place_nothing_is_told(lib, town):
    assert unplaced(lib, *town["main"]) == []


def test_unplaced_changes_need_a_pass(lib, lost):
    with lib.login("chat") as con, pytest.raises(psycopg.Error, match="pass not valid"):
        con.execute("SELECT * FROM unplaced_changes('user:1|1|x', '{1}')")
    with lib.login("worker") as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("SELECT * FROM unplaced_changes('x', '{1}')")
