"""What the AI may say about a paper, and what the system makes of it. Drafts and replaced rules must never pass as current."""

from __future__ import annotations

import itertools

import psycopg
import pytest
from psycopg.types.json import Jsonb

from forge_memory.db import admin
from test_law_mends import Library

COUNT = itertools.count(1)
USABLE = {"latest", "change"}


class Papers(Library):
    def paper(self, pages: int = 10, headings: dict[int, str] | None = None) -> str:
        """A read paper with one clause per page: clause 1 on page 1, clause 2 on page 2, and so on."""
        file_hash = f"cardpaper{next(COUNT)}"
        with self.login("loader") as con:
            con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", (file_hash,))
            item = con.execute("INSERT INTO item (type_id, title) VALUES ('rules.paper', %s) RETURNING id", (file_hash,)).fetchone()[0]
            con.execute("SELECT source_access(%s, %s)", (item, ["group:everyone"]))
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, file_hash))
        with self.login("worker") as con, con.transaction():
            reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '1', %s) RETURNING id",
                                  (file_hash, pages)).fetchone()[0]
            for page in range(1, pages + 1):
                con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, %s, 'text')", (reading, page))
                piece = con.execute("INSERT INTO piece (reading_id, seq, kind, body, clause_key, heading) VALUES (%s, %s, 'clause', %s, %s, %s) RETURNING id",
                                    (reading, page, f"clause {page} of {file_hash}", str(page), (headings or {}).get(page))).fetchone()[0]
                con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, %s)", (piece, page))
            con.execute("SELECT use_reading(%s)", (reading,))
        return file_hash

    def recipe(self) -> int:
        with self.login("worker") as con:
            con.execute("INSERT INTO recipe (step, name, version, settings_hash) VALUES ('card', 'sorter', '1', 'x') ON CONFLICT DO NOTHING")
            return con.execute("SELECT id FROM recipe WHERE step = 'card' AND name = 'sorter'").fetchone()[0]

    def sort(self, file_hash: str, *parts: dict) -> None:
        with self.login("worker") as con:
            con.execute("SELECT save_parts(%s, %s, %s)", (file_hash, Jsonb(list(parts)), self.recipe()))

    def add(self, place: int, family: str, role: str, dated: str | None, pages: int = 10, **more) -> str:
        file_hash = self.paper(pages)
        self.sort(file_hash, part(place, family, role, dated, pages, **more))
        return file_hash

    def standing(self, file_hash: str, page: int = 1, day: str = "2026-12-23") -> tuple[str, str]:
        with admin(self.settings, self.database) as con:
            return con.execute("SELECT s.code, s.words FROM part_at(%s, %s) p CROSS JOIN part_standing(p, %s) s", (file_hash, page, day)).fetchone()

    def opened(self, file_hash: str, clause: int = 1, day: str = "2026-12-23") -> str:
        with admin(self.settings, self.database) as con:
            piece = con.execute("SELECT p.id FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s AND p.seq = %s", (file_hash, clause)).fetchone()[0]
        with self.login("app") as con:
            seal = con.execute("SELECT make_pass('{user:1,group:everyone}', 5)").fetchone()[0]
        with self.login("chat") as con:
            return con.execute("SELECT state FROM get_pieces(%s, %s, %s)", (seal, [piece], day)).fetchone()[0]


def part(place, family, role, dated, pages=10, *, first=1, stage="final", agreed=True, **more) -> dict:
    return {"from": first, "to": pages, "place": place, "family": family, "role": role, "stage": stage, "title": f"{family} {dated}",
            "dated": dated, "agreed": agreed, "proof": [{"page": first, "words": "made up words", "says": "stage"}], **more}


@pytest.fixture(scope="module")
def lib(settings, library) -> Papers:
    return Papers(settings, library)


@pytest.fixture
def city(lib) -> int:
    return lib.place("Card city")


def test_a_draft_is_a_draft_even_when_it_is_the_newest(lib, city):
    old = lib.add(city, "building rules", "main", "2014-01-01")
    draft = lib.add(city, "building rules", "main", "2026-06-01", stage="draft")
    assert lib.standing(draft)[0] == "draft"
    assert lib.standing(old)[0] == "latest"


def test_a_new_main_rule_puts_the_old_one_and_its_changes_away(lib, city):
    old = lib.add(city, "building rules", "main", "2014-01-01")
    change = lib.add(city, "building rules", "change", "2022-02-24", 3)
    assert [lib.standing(h)[0] for h in (old, change)] == ["latest", "change"]
    new = lib.add(city, "building rules", "main", "2026-11-12", starts="2026-11-12")
    assert [lib.standing(h)[0] for h in (old, change, new)] == ["replaced", "replaced", "latest"]
    # Asked for an earlier day, the old rule was the one in use.
    assert [lib.standing(h, day="2023-01-01")[0] for h in (old, change, new)] == ["latest", "change", "not_started"]


def test_one_law_may_say_that_it_replaces_another_name(lib, city):
    old = lib.add(city, "development code", "main", "2010-01-01")
    lib.add(city, "unified byelaws", "main", "2020-01-01", replaces=[{"family": "Development Code", "page": 2, "words": "are hereby repealed"}])
    assert lib.standing(old)[0] == "replaced"


def test_an_old_law_without_a_date_is_cancelled_only_by_its_full_name(lib, city):
    named = lib.add(city, "town act", "main", None, title="Town Act, 1975")
    loose = lib.add(city, "fire act", "main", None, title="Fire Act, 1985")
    lib.add(city, "planning act", "main", "2020-01-01", replaces=[{"family": "town act", "page": 2, "words": "The Town Act, 1975 is hereby repealed"},
                                                                  {"family": "fire act", "page": 2, "words": "the fire act then in use is hereby repealed"}])
    assert lib.standing(named)[0] == "replaced"
    assert lib.standing(loose)[0] != "replaced"


def test_an_act_replaces_its_ordinance_from_the_same_day(lib, city):
    ordinance = lib.add(city, "growth ordinance", "main", "2022-10-17", title="Growth Ordinance, 2022")
    lib.add(city, "growth act", "main", "2023-01-02", starts="2022-10-17", title="Growth Act, 2022", replaces=[{"family": "growth ordinance", "page": 2, "words": "replaces Growth Ordinance, 2022"}])
    assert lib.standing(ordinance)[0] == "replaced"


def test_of_two_acts_that_print_only_a_year_the_later_one_counts(lib, city):
    said = [{"family": "plan act", "page": 9, "words": "The Plan Act, 1975 is hereby repealed"}]
    old = lib.add(city, "plan act", "main", None, title="Plan Act, 1975")
    new = lib.add(city, "city plan act", "main", None, title="City Plan Act, 2018", replaces=said)
    assert [lib.standing(h)[0] for h in (old, new)] == ["replaced", "latest"]
    early = lib.add(city, "first plan act", "main", None, title="First Plan Act, 1960", replaces=[{"family": "city plan act", "page": 9, "words": "The City Plan Act, 2018"}])
    assert [lib.standing(h)[0] for h in (early, new)] == ["latest", "latest"]


def test_a_draft_or_a_doubtful_paper_can_never_put_a_rule_away(lib, city):
    old = lib.add(city, "zoning rules", "main", "2010-01-01")
    repeal = [{"family": "zoning rules", "page": 2, "words": "are hereby repealed"}]
    lib.add(city, "zoning rules", "main", "2025-01-01", stage="draft", replaces=repeal)
    lib.add(city, "zoning rules", "main", "2025-02-01", agreed=False, replaces=repeal)
    lib.add(city, "zoning rules", "main", "2025-03-01", stage="unsure", replaces=repeal)
    code, words = lib.standing(old)
    assert code == "latest"
    assert "another paper of this family is not sorted for sure" in words


def test_a_text_with_changes_worked_in_makes_older_changes_unneeded(lib, city):
    main = lib.add(city, "city rules", "main", "2017-01-01")
    fourth = lib.add(city, "city rules", "change", "2025-01-17", 2)
    lib.add(city, "city rules", "consolidated", "2017-01-01", text_date="2025-07-05")
    sixth = lib.add(city, "city rules", "change", "2026-03-01", 2)
    assert [lib.standing(h)[0] for h in (main, fourth, sixth)] == ["older_text", "worked_in", "change"]


def test_one_gazette_may_hold_a_draft_and_a_final(lib, city):
    mixed = lib.paper(12)
    lib.sort(mixed, part(city, "sign rules", "main", "2024-01-01", 6), part(city, "lift rules", "main", "2024-01-01", 12, first=7, stage="draft"))
    assert lib.standing(mixed, 6)[0] == "latest"
    assert lib.standing(mixed, 7)[0] == "draft"
    assert "draft" in lib.opened(mixed, 7) and "draft" not in lib.opened(mixed, 6)


def test_a_rule_of_one_place_does_not_touch_another_place(lib, city):
    other = lib.place("Other card city")
    here = lib.add(city, "building rules", "main", "2014-01-01")
    lib.add(other, "building rules", "main", "2020-01-01")
    assert lib.standing(here)[0] == "latest"


@pytest.mark.parametrize("gap", [{"place": None}, {"family": None}, {"agreed": False}, {"stage": "unsure"}])
def test_any_gap_means_not_sure(lib, city, gap):
    file_hash = lib.paper()
    lib.sort(file_hash, {**part(city, "gap rules", "main", "2020-01-01"), **gap})
    assert lib.standing(file_hash)[0] == "not_sure"


def test_two_texts_without_a_date_cannot_be_put_in_order(lib, city):
    alone = lib.add(city, "old rules", "main", None)
    assert lib.standing(alone)[0] == "latest"
    lib.add(city, "old rules", "main", "2019-01-01")
    assert lib.standing(alone)[0] == "not_sure"


def test_family_names_are_compared_without_years_and_spelling(lib, city):
    old = lib.add(city, "Bihar Building Bye-Laws, 2014", "main", "2014-01-01")
    lib.add(city, "the bihar building byelaws 2026", "main", "2026-01-01")
    assert lib.standing(old)[0] == "replaced"


def test_a_person_can_say_draft_alone_but_final_needs_two(lib, city):
    file_hash = lib.add(city, "person rules", "main", "2020-01-01")
    asha, ravi = lib.person("asha"), lib.person("ravi")
    ask = "SELECT person_says(%s, part_at(%s, 1), %s, 'the cover says so')"
    with lib.login("checker") as con:
        assert con.execute(ask, (asha, file_hash, "draft")).fetchone()[0] == "done"
        assert lib.standing(file_hash)[0] == "draft"
        assert con.execute(ask, (asha, file_hash, "final")).fetchone()[0] == "needs a second person"
        assert lib.standing(file_hash)[0] == "draft"
        assert con.execute(ask, (ravi, file_hash, "final")).fetchone()[0] == "done"
        assert lib.standing(file_hash)[0] == "latest"
    with pytest.raises(psycopg.Error, match="a person has decided"):
        lib.sort(file_hash, part(city, "person rules", "main", "2020-01-01", stage="unsure"))


@pytest.mark.parametrize("bad", [
    {"from": 5, "to": 2}, {"to": 11}, {"from": 0}, {"stage": "in force"}, {"role": "x"}, {"proof": []}, {"dated": "2026-02-31"},
    {"dated": "1700-01-01"}, {"dated": "2999-01-01"},
])
def test_a_card_that_makes_no_sense_is_refused_and_the_old_one_stays(lib, city, bad):
    file_hash = lib.add(city, "sense rules", "main", "2020-01-01")
    with pytest.raises(psycopg.Error):
        lib.sort(file_hash, {**part(city, "sense rules", "main", "2020-01-01"), **bad})
    assert lib.standing(file_hash)[0] == "latest"


def test_page_ranges_may_not_overlap(lib, city):
    file_hash = lib.paper()
    with pytest.raises(psycopg.Error, match="overlap"):
        lib.sort(file_hash, part(city, "a rules", "main", "2020-01-01", 6), part(city, "b rules", "main", "2020-01-01", 10, first=6))


def test_what_is_opened_says_who_sorted_it_and_never_in_force(lib, city):
    file_hash = lib.add(city, "word rules", "main", "2020-01-01")
    state = lib.opened(file_hash)
    assert "sorted by AI, not checked by a person" in state
    assert "in force" not in state
    unsorted = lib.paper()
    assert "not sorted yet" in lib.opened(unsorted)


def test_the_index_is_told_about_every_paper_whose_standing_changed(lib, city):
    old = lib.add(city, "feed rules", "main", "2014-01-01")
    counter = "SELECT n FROM index_file WHERE hash = %s"
    fields = "SELECT fields FROM index_entries(%s) LIMIT 1"
    with admin(lib.settings, lib.database) as con:
        before = con.execute(counter, (old,)).fetchone()[0]
    lib.add(city, "feed rules", "main", "2026-01-01")
    with lib.login("worker") as worker, admin(lib.settings, lib.database) as con:
        assert con.execute(counter, (old,)).fetchone()[0] > before
        recipe = lib.recipe()
        con.execute("INSERT INTO view (piece_id, kind, body, body_hash, recipe_id) SELECT p.id, 'text', p.body, md5(p.body), %s FROM piece p "
                    "JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s", (recipe, old))
        con.commit()
        got = worker.execute(fields, (old,)).fetchone()[0]
    assert got["standing"] == "replaced"
    assert got["place"] == city and got["places"] == [city]
    assert got["from"] == 20140101 and got["to"] == 20260101


def test_a_change_is_found_with_the_clause_it_changes(lib, city):
    main = lib.add(city, "touch rules", "main", "2020-01-01")
    change = lib.add(city, "touch rules", "change", "2024-01-01", 3, touches=[{"clause": "Clause 5(2)", "action": "replace", "page": 2}])
    lib.add(city, "touch rules", "change", "2025-01-01", 3, stage="draft", touches=[{"clause": "5", "action": "replace", "page": 1}])
    with lib.login("chat") as con:
        ask = "SELECT hash, page, clause, action FROM later_changes(%s, %s, '2026-12-23')"
        assert con.execute(ask, (main, "5")).fetchall() == [(change, 2, "5.2", "replace")]
        assert con.execute(ask, (main, "6")).fetchall() == []
        assert con.execute("SELECT count(*) FROM later_changes(%s, NULL, '2026-12-23')", (main,)).fetchone()[0] == 1


def test_nobody_can_write_a_card_around_the_function(lib):
    for group in ("worker", "ai", "loader", "chat", "checker"):
        with lib.login(group) as con:
            for table in ("paper_part", "part_replaces", "part_touch"):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    con.execute(f"INSERT INTO {table} DEFAULT VALUES")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    con.execute(f"UPDATE {table} SET part_id = 1" if table != "paper_part" else "UPDATE paper_part SET stage = 'final'")


def test_a_note_can_put_a_paper_away_and_warn_but_never_bring_one_back(lib, city):
    old = lib.add(city, "Panchayat Rules, 2011", "main", "2011-02-14", notes=[{"kind": "replaced", "words": "Panchayat Rules, 2019"}])
    maybe = lib.add(city, "Land Rules, 2004", "main", "2004-02-14", notes=[{"kind": "maybe_replaced", "words": "Land Rules, 2020"}])
    warned = lib.add(city, "Height Code, 2020", "main", "2020-02-14", notes=[{"kind": "warning", "words": "The part on four floors is stopped by a court."}])
    draft = lib.add(city, "Tree Rules, 2025", "main", "2025-02-14", stage="draft", notes=[{"kind": "warning", "words": "x"}])
    assert lib.standing(old) == ("replaced", "replaced by: Panchayat Rules, 2019")
    assert lib.standing(maybe)[0] == "not_sure" and "a later edition exists: Land Rules, 2020" in lib.standing(maybe)[1]
    code, words = lib.standing(warned)
    assert code == "latest" and words.endswith("; warning: The part on four floors is stopped by a court.")
    assert lib.standing(draft)[0] == "draft"


def test_a_note_of_an_unknown_kind_is_refused(lib, city):
    with pytest.raises(psycopg.Error):
        lib.add(city, "Odd Rules, 2020", "main", "2020-02-14", notes=[{"kind": "counts_again", "words": "x"}])
