"""Looking through the library without searching: what we hold, the headings of a paper, its pages, and exact words."""

from __future__ import annotations

import pytest

pytest.importorskip("psycopg")

from test_paper_cards import Papers, part  # noqa: E402


@pytest.fixture(scope="module")
def lib(settings, library) -> Papers:
    return Papers(settings, library)


@pytest.fixture(scope="module")
def shelf(lib):
    class Shelf:
        state = lib.place("Look state")
        other = lib.place("Look other state")

        def __init__(self) -> None:
            with lib.login("loader") as con:
                self.town = con.execute("SELECT add_place('Look town', %s, 'made up')", (self.state,)).fetchone()[0]
            self.old = lib.add(self.state, "look rules", "main", "2014-01-01", 5)
            self.new = lib.add(self.state, "look rules", "main", "2024-01-01", 5)
            self.draft = lib.add(self.state, "look rules", "main", "2026-01-01", 5, stage="draft")
            self.town_rule = lib.add(self.town, "town rules", "main", "2020-01-01", 5)
            self.away = lib.add(self.other, "away rules", "main", "2020-01-01", 5)
            self.chat = lib.login("chat")

        def seal(self, *names: str) -> str:
            with lib.login("app") as con:
                return con.execute("SELECT make_pass(%s, 5)", (list(names or ("user:1", "group:everyone")),)).fetchone()[0]

        def ask(self, words: str, *more, names=()) -> list[tuple]:
            return self.chat.execute(f"SELECT * FROM {words}", (self.seal(*names), *more)).fetchall()

        def part(self, title: str) -> int:
            return next(row[0] for row in self.ask("list_papers(%s, %s)", self.state) if row[1] == title)

    one = Shelf()
    yield one
    one.chat.close()


def test_every_paper_of_a_place_is_listed_with_its_standing(shelf):
    papers = {row[1]: row[5] for row in shelf.ask("list_papers(%s, %s)", shelf.state)}
    assert papers == {"look rules 2024-01-01": "latest", "look rules 2014-01-01": "replaced", "look rules 2026-01-01": "draft", "town rules 2020-01-01": "latest"}


def test_a_town_sees_its_own_papers_first_and_never_those_of_another_state(shelf):
    papers = [row[1] for row in shelf.ask("list_papers(%s, %s)", shelf.town)]
    assert papers[0] == "town rules 2020-01-01" and "away rules 2020-01-01" not in papers and "look rules 2024-01-01" in papers


def test_someone_without_rights_sees_no_paper_no_heading_no_page_and_no_word(shelf):
    part = shelf.part("look rules 2024-01-01")
    for words, more in (("list_papers(%s, %s)", (shelf.state,)), ("paper_contents(%s, %s)", (part,)), ("pieces_on(%s, %s, 1, 5)", (part,)),
                        ("pieces_with(%s, %s, %s)", (shelf.state, ["clause"]))):
        assert shelf.ask(words, *more, names=("user:9",)) == []


def test_pages_are_opened_in_order_and_never_beyond_the_paper(shelf):
    ids = [row[0] for row in shelf.ask("pieces_on(%s, %s, 2, 99)", shelf.part("look rules 2024-01-01"))]
    rows = shelf.ask("open_rules(%s, %s, %s)", ids, shelf.state)
    assert [row[2] for row in sorted(rows, key=lambda row: ids.index(row[0]))] == [2, 3, 4, 5]


def test_exact_words_are_found_only_in_papers_that_count(shelf):
    ids = [row[0] for row in shelf.ask("pieces_with(%s, %s, %s)", shelf.state, ["clause 3", "of"])]
    files = {row[1] for row in shelf.ask("open_rules(%s, %s, %s)", ids, shelf.state)}
    assert files == {shelf.new, shelf.town_rule}


def test_a_percent_sign_or_an_empty_word_is_no_way_to_get_everything(shelf):
    assert shelf.ask("pieces_with(%s, %s, %s)", shelf.state, ["%%"]) == []
    for words in ([], [""], [" ", "clause"], None):
        with pytest.raises(Exception, match="which words"):
            shelf.ask("pieces_with(%s, %s, %s)", shelf.state, words)


def test_the_headings_of_a_paper_come_with_their_pages(shelf, lib):
    place = lib.place("Look heading state")
    paper = lib.paper(4, {1: "Open spaces", 2: "Open spaces", 3: "Parking"})
    lib.sort(paper, part(place, "heading rules", "main", "2021-01-01", 4))
    known = shelf.ask("list_papers(%s, %s)", place)[0][0]
    assert shelf.ask("paper_contents(%s, %s)", known) == [(1, "Open spaces", "1"), (3, "Parking", "3")]


def test_the_passage_that_follows_another_one_is_found_only_with_rights(shelf):
    part = shelf.part("look rules 2024-01-01")
    pages = [row[0] for row in shelf.ask("pieces_on(%s, %s, 1, 5)", part)]
    assert shelf.ask("pieces_after(%s, %s)", pages[:2]) == [(pages[0], pages[1]), (pages[1], pages[2])]
    assert shelf.ask("pieces_after(%s, %s)", pages[-1:]) == []
    assert shelf.ask("pieces_after(%s, %s)", pages[:2], names=("user:stranger",)) == []


def test_a_town_that_a_state_paper_leaves_out_sees_it_as_not_counting_there(lib, shelf):
    with lib.login("loader") as con:
        out, inside = (con.execute("SELECT add_place(%s, %s, 'made up')", (name, shelf.state)).fetchone()[0] for name in ("Look left out", "Look inside"))
    lib.add(shelf.state, "leaves out rules", "main", "2024-01-01", 5, not_in=[{"place": out, "page": 1, "words": "made up words"}])
    standing = lambda place: next(row[5] for row in shelf.ask("list_papers(%s, %s)", place) if row[1].startswith("leaves out"))  # noqa: E731
    assert standing(out) == "not_here" and standing(inside) == standing(shelf.state) == "latest"


def test_the_names_in_the_papers_are_counted_and_only_real_names_come_out(lib, shelf):
    with lib.login("worker") as con:
        con.execute("SELECT count_names()")
    names = shelf.chat.execute("SELECT word, place, times FROM names_in_papers()").fetchall()
    assert all(word[0].isupper() and times > 0 for word, _, times in names)
    with pytest.raises(Exception, match="permission denied"), lib.login("chat") as con:
        con.execute("SELECT count_names()")


def test_a_table_brings_the_sentence_above_it_but_not_from_a_paper_that_is_shut(lib, shelf):
    def paper(who: str, *pieces: tuple[str, str]) -> list[int]:
        name = f"leadpaper {who} {len(pieces)}"
        with lib.login("loader") as con:
            con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", (name,))
            item = con.execute("INSERT INTO item (type_id, title) VALUES ('rules.paper', %s) RETURNING id", (name,)).fetchone()[0]
            con.execute("SELECT source_access(%s, %s)", (item, [who]))
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, name))
        with lib.login("worker") as con, con.transaction():
            reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '1', 1) RETURNING id", (name,)).fetchone()[0]
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text')", (reading,))
            ids = []
            for n, (kind, body) in enumerate(pieces, 1):
                ids.append(con.execute("INSERT INTO piece (reading_id, seq, kind, body) VALUES (%s, %s, %s, %s) RETURNING id", (reading, n, kind, body)).fetchone()[0])
                con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, 1)", (ids[-1],))
            con.execute("SELECT use_reading(%s)", (reading,))
        return ids

    pieces = (("clause", "With bought rights two more floors may be built, with the setbacks given below:"), ("table", "| a | b |"), ("table", "| c | d |"),
              ("clause", "Every shop needs a door."), ("table", "| e | f |"))
    open_ids, shut = paper("group:everyone", *pieces), paper("group:nobody-here", *pieces)
    got = {row[0]: row[1] for row in shelf.chat.execute("SELECT * FROM lead_ins(%s, %s)", (shelf.seal(), [*open_ids, *shut])).fetchall()}
    assert set(got) == {open_ids[1], open_ids[2]} and got[open_ids[2]].startswith("With bought rights"), "also for the second part of the table; a plain sentence above is no title"
    again = paper("group:everyone", ("clause", "Table-7 the following shall be substituted, namely,-"), ("table", "Table-7 Size of plots\n| a | b |"), ("clause", "Table-7  size of plots"), ("table", "| c | d |"),
                  ("clause", "Table-8 Heights"), ("table", "| e | f |"))
    got = {row[0]: row[1] for row in shelf.chat.execute("SELECT * FROM lead_ins(%s, %s)", (shelf.seal(), again)).fetchall()}
    assert "substituted" in got[again[3]] and got[again[5]] == "Table-8 Heights", "a title printed again on the next page is not the sentence above; the title of a new table is"
    run = {(row[0], row[1]) for row in shelf.chat.execute("SELECT * FROM table_run(%s, %s)", (shelf.seal(), [*open_ids, *shut, *again])).fetchall() if row[0] != row[1]}
    assert run == {(open_ids[1], open_ids[2]), (open_ids[2], open_ids[1]), (again[1], again[3]), (again[3], again[1])}, "words between two tables part them; a title printed again does not; nothing of a shut paper"
    topped = paper("group:everyone", ("clause", "GOVT GAZETTE, 1 MAY 2020"), ("table", "| a | b |"), ("clause", "GOVT GAZETTE, 2 MAY 2020"), ("table", "| c | d |"), ("clause", "GOVT GAZETTE, 3 MAY 2020"), ("clause", "A door."), ("table", "| e | f |"))
    run = {(row[0], row[1]) for row in shelf.chat.execute("SELECT * FROM table_run(%s, %s)", (shelf.seal(), topped)).fetchall() if row[0] != row[1]}
    assert run == {(topped[1], topped[3]), (topped[3], topped[1])}, "the line on top of every page parts nothing"


def test_the_database_and_the_reader_name_a_table_by_the_same_line(lib):
    from test_torn import NORMS, PASSAGE

    from forge_memory.db import admin
    from forge_memory.read.leads import words_above
    places = ([55.9, 597.2, 546.4, 693.7], [55.8, 169.9, 546.2, 358.2], [55.8, 770.0, 546.2, 800.0], [55.8, 400.0, 546.2, 450.0], None)
    with admin(lib.settings, lib.database) as con:
        for box in places:
            for words in (NORMS, "Every shop needs a door.", "Heights are as follows:"):
                there = con.execute("SELECT words_above(%s, %s::float8[]::numeric[], %s::float8[]::numeric[])", (words, PASSAGE, box)).fetchone()[0]
                assert there == words_above(words, PASSAGE, box), (words[:20], box)
