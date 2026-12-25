"""Search over the library: the place, the day and the standing are set before searching, and the database has the last word."""

from __future__ import annotations

import hashlib
import itertools
import os
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest

pytest.importorskip("qdrant_client")

from qdrant_client import QdrantClient
from test_paper_cards import Papers, part

from forge_memory.db import admin
from forge_memory.index.store import IndexStore
from forge_memory.index.worker import Worker, home_of
from forge_memory.search.find import Ask, Finder, join_lists

COUNT = itertools.count(1)


class WordEmbedder:
    """Meaning by shared words: enough to test the rules around the search without a graphics card."""

    name, dims = "words", 256

    def _one(self, text: str) -> list[float]:
        vector = [0.001] * self.dims
        for word in text.lower().split():
            vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % self.dims] += 1
        return vector

    def passages(self, texts):
        return [self._one(t) for t in texts]

    def question(self, text):
        return self._one(text)


@pytest.fixture(scope="module")
def lib(settings, library) -> Papers:
    return Papers(settings, library)


class World:
    def __init__(self, lib: Papers, client: QdrantClient) -> None:
        self.lib, self.name = lib, f"search{next(COUNT)}"
        self.state, self.other = lib.place("Search state"), lib.place("Search other state")
        with lib.login("loader") as con:
            self.city = con.execute("SELECT add_place('Search city', %s, 'made up')", (self.state,)).fetchone()[0]
            self.town = con.execute("SELECT add_place('Search town', %s, 'made up')", (self.state,)).fetchone()[0]
        self.old = self.rule(self.state, "state rules", "main", "2014-01-01", "front setback is 2 metres")
        self.new = self.rule(self.state, "state rules", "main", "2024-01-01", "front setback is 3 metres")
        self.draft = self.rule(self.state, "state rules", "main", "2026-01-01", "front setback is 9 metres", stage="draft")
        self.change = self.rule(self.state, "state rules", "change", "2025-01-01", "in clause 1 the words 3 metres become 4 metres",
                                touches=[{"clause": "1", "action": "replace", "page": 1}])
        self.city_rule = self.rule(self.city, "city rules", "main", "2020-01-01", "front setback in the old quarter is 1 metre")
        self.elsewhere = self.rule(self.other, "other rules", "main", "2022-01-01", "front setback is 7 metres")
        self.con = lib.login("worker")
        with admin(lib.settings, lib.database) as con:
            self.build = con.execute("INSERT INTO index_build (name, search_model, made_from) VALUES (%s, 'words', %s) RETURNING id", (self.name, self.name)).fetchone()[0]
        self.store = IndexStore(client, f"{lib.database}__{self.name}", home_of(self.con))
        self.store.make(256)
        Worker(self.con, self.store, WordEmbedder(), self.build).run_until_quiet()
        self.chat = lib.login("chat")
        self.finder = Finder(self.chat, self.store, WordEmbedder())
        self.finder._sure = lambda seal, pairs: set(pairs)  # here every change surely belongs to its rule; what happens else: the test of one that is not certain

    def rule(self, place, family, role, dated, words, **more) -> str:
        file_hash = self.lib.paper(1)
        with self.lib.login("worker") as con, con.transaction():
            recipe = self.lib.recipe()
            piece = con.execute("SELECT p.id FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s", (file_hash,)).fetchone()[0]
            con.execute("INSERT INTO view (piece_id, kind, body, body_hash, recipe_id) VALUES (%s, 'text', %s, %s, %s)",
                        (piece, words, hashlib.sha256((file_hash + words).encode()).hexdigest(), recipe))
        self.lib.sort(file_hash, part(place, family, role, dated, 1, **more))
        return file_hash

    def seal(self) -> str:
        with self.lib.login("app") as con:
            return con.execute("SELECT make_pass('{user:1,group:everyone}', 5)").fetchone()[0]

    def files(self, place, *, day=None, question="front setback metres") -> list[str]:
        return [hit.file for hit in self.finder.find(self.seal(), Ask(question, place=place, day=day)).hits]


@pytest.fixture(scope="module")
def world(lib):
    url = os.environ.get("FORGE_QDRANT_URL")
    if not url:
        pytest.skip("no test search engine is set")
    one = World(lib, QdrantClient(url=url, api_key=Path(os.environ["FORGE_QDRANT_KEY_FILE"]).read_text().strip(), check_compatibility=False, timeout=60))
    yield one
    one.store.drop()
    one.con.close()
    one.chat.close()


def test_only_current_papers_of_the_asked_place_are_found(world):
    assert set(world.files(world.state)) == {world.new, world.change, world.city_rule}
    assert set(world.files(world.town)) == {world.new, world.change}
    assert set(world.files(world.city)) == {world.new, world.change, world.city_rule}
    assert world.files(world.other) == [world.elsewhere]


def test_a_rule_of_a_city_inside_the_asked_state_says_which_city(world):
    found = world.finder.find(world.seal(), Ask("front setback metres", place=world.state))
    marked = {hit.file: hit.only_in for hit in found.hits}
    assert marked[world.city_rule].startswith("Search city")
    assert marked[world.new] is None


def test_a_question_about_an_earlier_day_gets_the_rule_of_that_day(world):
    assert set(world.files(world.town, day="2020-06-01")) == {world.old}


def test_without_a_place_nothing_is_searched(world):
    with pytest.raises(ValueError, match="which place"):
        world.finder.find(world.seal(), Ask("front setback", place=None))


def test_a_known_draft_is_named_but_its_words_are_not_used(world):
    found = world.finder.find(world.seal(), Ask("front setback metres", place=world.town))
    assert [d.file for d in found.drafts] == [world.draft]
    assert "9 metres" not in str(found.hits)


def test_the_change_of_a_clause_comes_with_the_clause(world):
    found = world.finder.find(world.seal(), Ask("front setback metres", place=world.town, how_many=1))
    assert found.hits[0].file == world.new
    assert world.change in [hit.file for hit in found.hits], "the later change must come along even when only one hit is asked for"


def test_a_stale_index_can_not_bring_a_draft_back(world):
    """Someone marks the rule as a draft; the index has not heard of it yet."""
    asha = world.lib.person("asha")
    with world.lib.login("checker") as con:
        con.execute("SELECT person_says(%s, part_at(%s, 1), 'draft', 'the cover says draft')", (asha, world.elsewhere))
    assert world.files(world.other) == []


def test_a_person_without_rights_gets_nothing(world):
    with world.lib.login("app") as con:
        stranger = con.execute("SELECT make_pass('{user:77}', 5)").fetchone()[0]
    assert world.finder.find(stranger, Ask("front setback", place=world.town)).hits == []


def test_the_second_reader_may_move_passages_and_the_search_works_without_it(world):
    class Last:
        def __init__(self, away):
            self.away = away

        def order(self, question, texts):
            self.asked = question
            return None if self.away else list(range(len(texts)))

    plain = {hit.file for hit in world.finder.find(world.seal(), Ask("front setback metres", place=world.town)).hits}
    for away in (False, True):
        finder = Finder(world.chat, world.store, WordEmbedder(), Last(away))
        finder._sure = world.finder._sure
        got = finder.find(world.seal(), Ask("aage kitni jagah", place=world.town, also=("front setback metres",)))
        assert {hit.file for hit in got.hits} >= plain and finder.sorter.asked == "front setback metres", "it reads the English question"


def test_joining_adds_and_never_pushes_out():
    first, second = [1, 2, 3, 4], [9, 2, 8]
    joined = join_lists(first, second, keep_first=4, at_most=6)
    assert set(first) <= set(joined) and len(joined) == 6
    assert joined.index(2) == 0, "found by both comes first"


@pytest.fixture(scope="module")
def crowd(lib, world):
    """A state with one general rule that leaves one city out, and a town with many small papers of its own."""
    state = lib.place("Crowd state")
    with lib.login("loader") as con:
        city, town = (con.execute("SELECT add_place(%s, %s, 'made up')", (name, state)).fetchone()[0] for name in ("Crowd city", "Crowd town"))
    left_out = [{"place": city, "page": 1, "words": "excluding Crowd city"}]
    made = {
        "state": state, "city": city, "town": town,
        "rule": world.rule(state, "crowd rules", "main", "2024-01-01", "a car parking bay is 2.5 metres wide in every building", not_in=left_out),
        "change": world.rule(state, "crowd rules", "change", "2025-01-01", "the width of a car parking bay becomes 2.7 metres",
                             touches=[{"clause": "1", "action": "replace", "page": 1}]),
        "town rules": {world.rule(town, f"town parking {n}", "main", "2023-01-01", f"car parking bay parking car order {n}") for n in range(8)},
        "city rule": world.rule(city, "city parking", "main", "2023-01-01", "car parking bay in the city is 2.4 metres"),
    }
    Worker(world.con, world.store, WordEmbedder(), world.build).run_until_quiet()
    return made


def test_many_papers_of_a_town_do_not_push_out_the_rule_of_its_state(world, crowd):
    hits = world.finder.find(world.seal(), Ask("car parking bay parking car order", place=crowd["town"], how_many=5)).hits
    files = {hit.file for hit in hits}
    assert crowd["rule"] in files, "the state's rule must keep a seat"
    assert len(files & crowd["town rules"]) >= 4
    assert next(hit for hit in hits if hit.file == crowd["rule"]).of_place.startswith("Crowd state")


def test_a_town_that_a_rule_leaves_out_never_gets_it_nor_its_changes(world, crowd):
    assert set(world.files(crowd["city"], question="car parking bay")) == {crowd["city rule"]}
    with admin(world.lib.settings, world.lib.database) as con:
        pieces = [row[0] for row in con.execute("SELECT p.id FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = ANY(%s)",
                                                ([crowd["rule"], crowd["change"]],))]
    asked = "SELECT count(*) FROM open_rules(%s, %s, %s)"
    assert world.chat.execute(asked, (world.seal(), pieces, crowd["city"])).fetchone()[0] == 0, "the database refuses it too"
    assert world.chat.execute(asked, (world.seal(), pieces, crowd["town"])).fetchone()[0] == 2


def test_a_question_about_the_state_hears_which_town_is_left_out(world, crowd):
    hits = world.finder.find(world.seal(), Ask("car parking bay wide in every building", place=crowd["state"])).hits
    assert next(hit for hit in hits if hit.file == crowd["rule"]).not_in.startswith("Crowd city")


def test_for_an_unknown_town_the_rules_of_other_towns_stay_out(world, crowd):
    ask = Ask("car parking bay", place=crowd["state"], strict=True)
    assert {hit.file for hit in world.finder.find(world.seal(), ask).hits} == {crowd["rule"], crowd["change"]}


def test_a_person_who_decides_keeps_the_town_left_out(world, crowd):
    asha = world.lib.person("asha")
    with world.lib.login("checker") as con:
        con.execute("SELECT person_says(%s, part_at(%s, 1), 'unsure', 'one page is missing')", (asha, crowd["rule"]))
        kept = con.execute("SELECT count(*) FROM part_not_in WHERE part_id = part_at(%s, 1)", (crowd["rule"],)).fetchone()[0]
    assert kept == 1


def test_a_change_the_reader_may_not_open_is_never_dropped_in_silence(world):
    state = world.lib.place("Closed change state")
    rule = world.rule(state, "closed rules", "main", "2024-01-01", "a basement is 3 metres deep")
    change = world.rule(state, "closed rules", "change", "2025-01-01", "the depth becomes 4 metres", touches=[{"clause": "1", "action": "replace", "page": 1}])
    with world.lib.login("loader") as con:
        con.execute("SELECT source_access(i.id, %s) FROM item i WHERE i.title = %s", (["group:in-house"], change))
    Worker(world.con, world.store, WordEmbedder(), world.build).run_until_quiet()
    with world.lib.login("app") as con:
        office = con.execute("SELECT make_pass('{user:1,group:everyone,group:in-house}', 5)").fetchone()[0]
    ask = Ask("basement depth metres", place=state)
    outside, inside = ({hit.file: hit for hit in world.finder.find(seal, ask).hits} for seal in (world.seal(), office))
    assert set(outside) == {rule} and outside[rule].unseen_change, "the reader must hear that a change exists"
    assert set(inside) == {rule, change} and inside[rule].changes and not inside[rule].unseen_change


def test_a_passage_without_its_own_number_and_a_table_without_its_name_keep_their_link(world):
    lib, state = world.lib, world.lib.place("Lost number state")
    rule = "paperwithlostnumbers"
    with lib.login("loader") as con:
        con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", (rule,))
        item = con.execute("INSERT INTO item (type_id, title) VALUES ('rules.paper', %s) RETURNING id", (rule,)).fetchone()[0]
        con.execute("SELECT source_access(%s, %s)", (item, ["group:everyone"]))
        con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, rule))
    with lib.login("worker") as con, con.transaction():
        reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '1', 1) RETURNING id", (rule,)).fetchone()[0]
        con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text')", (reading,))
        table = 0
        for seq, kind, body, key in ((1, "clause", "1. A cinema hall needs a big plot.", "1"), (2, "clause", "TABLE – 13\nMinimum Size of Plots", None),
                                     (3, "table", "| Use | Size |\n| Cinema hall | 2000 |", None)):
            table = con.execute("INSERT INTO piece (reading_id, seq, kind, body, clause_key) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                                (reading, seq, kind, body, key)).fetchone()[0]
            con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, 1)", (table,))
        con.execute("SELECT use_reading(%s)", (reading,))
    lib.sort(rule, part(state, "lost rules", "main", "2024-01-01", 1))
    change = world.rule(state, "lost rules", "change", "2025-01-01", "In rule 1 table 13 shall be omitted", touches=[{"clause": "1", "action": "delete", "page": 1}])
    with admin(lib.settings, lib.database) as con:
        added = con.execute("SELECT p.id FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s", (change,)).fetchone()[0]
    ask = Ask("cinema hall size", place=state)
    opened = world.finder.open(world.seal(), [table], ask, date.today())
    assert opened[table].clause is None and "TABLE – 13" in opened[table].heading
    linked = world.finder.with_changes(world.seal(), list(opened.values()), ask, date.today())
    assert linked[0].changes == (added,)


# ---- looking through a paper keeps the same rules as a search

def shelf_of(world):
    from forge_memory.search.shelf import Shelf

    return Shelf(world.finder)


def test_an_opened_page_never_comes_without_the_paper_that_changes_it(world):
    shelf, seal = shelf_of(world), world.seal()
    paper = next(p for p in shelf.papers(seal, world.state) if p.dated and p.dated.year == 2024)
    for hits in (shelf.pages(seal, paper.number, 1, 1, world.state), shelf.words(seal, world.state, ["clause 1"])):
        rule = next(hit for hit in hits if hit.file == world.new)
        change = next(hit for hit in hits if hit.file == world.change)
        assert rule.changes == (change.piece,) and change.code == "change"


def test_a_draft_and_a_replaced_paper_are_listed_but_open_nothing(world):
    shelf, seal = shelf_of(world), world.seal()
    others = [p for p in shelf.papers(seal, world.state) if not p.counts]
    assert {p.code for p in others} == {"draft", "replaced"}
    assert all(shelf.pages(seal, p.number, p.first, p.last, world.state) == [] for p in others)


def test_copies_of_one_text_take_one_place_and_the_best_read_copy_stays():
    from datetime import date

    from test_answer import hit

    from forge_memory.search.find import once

    row = "The front open space shall not be less than 3.0 m for plots of 200 to 300 sq m and 2.5 m for smaller plots."
    scan = hit(1, row.replace("3.0", "3.0 or 30 (unclear)"), file="scan", dated=date(2017, 11, 10))
    typed, older = hit(2, row, file="typed", dated=date(2017, 11, 10)), hit(3, row, file="old", dated=date(2004, 1, 1))
    other = hit(4, row.replace("3.0", "4.0"), file="other", dated=date(2017, 11, 10))
    assert [h.file for h in once([scan, older, typed])] == ["typed", "old"]
    assert len(once([typed, other])) == 2  # another figure is another text


def test_an_unclear_row_is_never_the_copy_of_another_row():
    from datetime import date

    from test_answer import hit

    from forge_memory.search.find import once

    row = "Front open space for residential buildings on plots of 200 to 300 sq m along a road of 9 m: not less than 3.0 m"
    other = row.replace("200 to 300", "300 to 500").replace("3.0 m", "4.0 m")
    scan = hit(1, row.replace("3.0", "3.0 or 30 (unclear)"), file="scan", dated=date(2017, 11, 10))
    assert len(once([scan, hit(2, other, file="typed", dated=date(2017, 11, 10))])) == 2
    assert len(once([scan, hit(3, row, file="typed", dated=date(2017, 11, 10))])) == 1


def test_a_passage_that_ends_with_as_under_brings_the_table_below_it(world):
    from forge_memory.search.find import leads_on

    assert leads_on("(1) Buildings shall be regulated as under:") and leads_on("| 7 | Supervisor | competent as given below: |") and leads_on("shall follow, namely: -")
    assert not leads_on("Buildings shall be regulated.") and not leads_on("as under: 3 m in front and 2 m at the rear, whichever is more")
    file = world.lib.paper(2)
    with world.lib.login("worker") as con, con.transaction():
        first, second = (r[0] for r in con.execute("SELECT p.id FROM piece p JOIN reading r ON r.id = p.reading_id WHERE r.hash = %s ORDER BY p.seq", (file,)).fetchall())
        con.execute("INSERT INTO view (piece_id, kind, body, body_hash, recipe_id) VALUES (%s, 'text', 'zebra crossings are regulated as under', %s, %s)",
                    (first, hashlib.sha256(file.encode()).hexdigest(), world.lib.recipe()))
    world.lib.sort(file, part(world.state, "zebra rules", "main", "2021-01-01", 2))
    Worker(world.con, world.store, WordEmbedder(), world.build).run_until_quiet()
    seal, finder = world.seal(), Finder(world.chat, world.store, WordEmbedder())
    alone = [hit.piece for hit in finder.find(seal, Ask("zebra crossings", place=world.state)).hits]
    assert first in alone and second not in alone
    opened = finder.open
    finder.open = lambda *more: {n: replace(hit, body=hit.body + " as under:") if n == first else hit for n, hit in opened(*more).items()}
    both = [hit.piece for hit in finder.find(seal, Ask("zebra crossings", place=world.state)).hits]
    assert both[both.index(first) + 1] == second


def test_a_long_change_brings_its_best_passages_and_one_of_every_page():
    from forge_memory.search.find import _best_changes
    from test_answer import hit

    opened = {n: hit(n, page=1 if n < 7 else 2, file="change") for n in range(1, 9)}
    assert _best_changes((1, 2, 3), opened, {}, set()) == (1, 2, 3), "a short change stays whole"
    assert _best_changes(tuple(range(1, 9)), opened, {5: 0, 2: 1, 4: 2}, set()) == (2, 4, 5, 7), "page 2 is never left out"
    assert 6 in _best_changes(tuple(range(1, 9)), opened, {5: 0, 2: 1, 4: 2}, {6}), "what was found by itself stays"


def test_a_change_that_is_not_certain_comes_along_and_is_named_at_the_rule(world):
    finder = Finder(world.chat, world.store, WordEmbedder())  # asks the database, and there nobody wrote down that this tie is certain
    hits = {hit.file: hit for hit in finder.find(world.seal(), Ask("front setback metres", place=world.state)).hits}
    assert world.change in hits and not hits[world.new].changes and [one.file for one in hits[world.new].maybe_changed_by] == [world.change]


def test_a_change_that_was_changed_again_brings_the_later_one(world, monkeypatch):
    """Which paper changes a change is told by the library; here only that the search follows it once more, and no further."""
    ask = Ask("front setback metres", place=world.state)
    known = {hit.file: hit for hit in world.finder.find(world.seal(), ask).hits}
    rule, first, second = (replace(known[world.new], piece=n, code=code, changes=()) for n, code in ((-1, "latest"), (-2, "change"), (-3, "change")))
    follows = {-1: [-2], -2: [-3], -3: [-4]}
    opened = {-2: first, -3: second}
    monkeypatch.setattr(world.finder, "_changes_of", lambda seal, pieces, ask, day: ({p: follows[p] for p in pieces if p in follows}, opened, {}) if pieces else ({}, {}, {}))
    got = {hit.piece: hit for hit in world.finder.with_changes(world.seal(), [rule], ask, date.today())}
    assert set(got) == {-1, -2, -3} and got[-1].changes == (-2,) and got[-2].changes == (-3,) and got[-3].changes == ()
