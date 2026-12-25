"""Typed text of a broken font: found in what is stored, marked beside it, and no figure of it goes out. Made-up words."""

from __future__ import annotations

import itertools

import psycopg
import pytest

from forge_memory.db import admin, login
from forge_memory.read import broken

COUNT = itertools.count(1)
GOOD_KANNADA = "ಕಟ್ಟಡದ ಮುಂಭಾಗದಲ್ಲಿ ಖಾಲಿ ಜಾಗ 3 ಮೀಟರ್ ಇರಬೇಕು ಮತ್ತು ಹಿಂಭಾಗದಲ್ಲಿ 2 ಮೀಟರ್ ಇರಬೇಕು " * 3
MIXED = "ಕಟ౬ಡ ಮುඛಭಾಗ ದ౬౨ ಖාಲಿ ಜౙಗ ವ౳ಳ 3 ಅඌಧ " * 4  # letters of other scripts and their digit signs inside words
DOUBLED = "ಷರತತತಗಳಳ ಸದಸಸರ ಮತತತ ಭತತಯಗಳಳ ಹತತ ಪದವಿ ವೇತನ " * 4
TABLE = "| Plot size in sq m | Front setback |\n|---|---|\n" + "| 200 to 300 | 3.0 |\n" * 20


@pytest.mark.parametrize("text", [GOOD_KANNADA, TABLE, "सामने की खाली जगह १५वें नियम के अनुसार 3 मीटर " * 9, "The U-factor ܷ ௡ of a window is 3.3",
                                  "The front setback shall not be less than 3 m."])
def test_good_text_is_left_alone(text):
    assert broken.judge(text) == broken.NONE


def test_the_two_signs_of_a_broken_font():
    assert broken.judge(MIXED) == broken.FALSE_FIGURES
    assert broken.judge(DOUBLED) == broken.BROKEN_WORDS


def test_a_page_with_both_signs_is_listed_once_with_the_graver_one():
    found = [(1, broken.BROKEN_WORDS, "a", (1, 2)), (2, broken.FALSE_FIGURES, "a", (2,))]
    assert broken.picture_list(found) == [("a", 1, broken.BROKEN_WORDS), ("a", 2, broken.FALSE_FIGURES)]


class Shelf:
    def __init__(self, settings, database) -> None:
        self.settings, self.database, self.hash = settings, database, f"broken{next(COUNT)}"
        with admin(settings, database) as con:
            con.execute("UPDATE special_group SET open = true WHERE who = 'group:checkers'")
            con.execute("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", (self.hash,))
            item = con.execute("INSERT INTO item (type_id, title) VALUES ('rules.paper', 'Rule') RETURNING id").fetchone()[0]
            con.execute("INSERT INTO item_version (item_id, hash) VALUES (%s, %s)", (item, self.hash))
            con.execute("SELECT source_access(%s, %s)", (item, ["group:checkers"]))
            reading = con.execute("INSERT INTO reading (hash, reader, reader_version, pages_in_file) VALUES (%s, 'r', '1', 2) RETURNING id", (self.hash,)).fetchone()[0]
            con.execute("INSERT INTO page (reading_id, n, how) VALUES (%s, 1, 'text'), (%s, 2, 'scan_read')", (reading, reading))
            self.pieces = [con.execute("INSERT INTO piece (reading_id, seq, kind, body) VALUES (%s, %s, 'clause', %s) RETURNING id", (reading, n, body)).fetchone()[0]
                           for n, body in enumerate((MIXED, GOOD_KANNADA, MIXED), 1)]
            for piece, page in zip(self.pieces, (1, 1, 2), strict=True):
                con.execute("INSERT INTO piece_place (piece_id, page) VALUES (%s, %s)", (piece, page))
            con.execute("SELECT use_reading(%s)", (reading,))

    def login(self, group):
        return login(self.settings, self.database, group, autocommit=True)

    def marks(self):
        with admin(self.settings, self.database) as con:
            return dict(con.execute("SELECT piece_id, kind FROM broken_text WHERE piece_id = ANY (%s)", (self.pieces,)).fetchall())

    def seen(self, group="group:checkers"):
        with self.login("app") as con:
            seal = con.execute("SELECT make_pass(%s, 5)", (["user:anna", group],)).fetchone()[0]
        with self.login("chat") as con:
            return dict(con.execute("SELECT piece_id, kind FROM broken_texts(%s, %s)", (seal, self.pieces)).fetchall())


@pytest.fixture
def shelf(settings, library):
    return Shelf(settings, library)


def test_only_the_broken_typed_passage_is_marked_and_the_step_can_be_run_again(shelf):
    bad, good, scanned = shelf.pieces
    with shelf.login("worker") as con:
        for _ in range(2):
            broken.mark(con)
    assert shelf.marks() == {bad: broken.FALSE_FIGURES}
    assert shelf.seen() == {bad: broken.FALSE_FIGURES} and shelf.seen("group:others") == {}
    with admin(shelf.settings, shelf.database) as con:
        assert con.execute("SELECT body FROM piece WHERE id = %s", (bad,)).fetchone()[0] == MIXED


def test_a_mark_that_no_longer_holds_is_taken_back_without_removing_it(shelf):
    good = shelf.pieces[1]
    with shelf.login("worker") as con:
        con.execute("INSERT INTO broken_text (piece_id, kind, way) VALUES (%s, 'broken words', 'old')", (good,))
        broken.mark(con)
    assert shelf.marks()[good] == broken.NONE and good not in shelf.seen()


@pytest.mark.parametrize("group", ["chat", "worker", "app", "loader"])
def test_no_program_can_delete_a_mark(shelf, group):
    with shelf.login(group) as con, pytest.raises(psycopg.errors.InsufficientPrivilege):
        con.execute("DELETE FROM broken_text WHERE false")


def test_no_figure_of_a_broken_passage_goes_out_and_the_page_is_named():
    pytest.importorskip("rapidfuzz")
    from forge_memory.answer.engine import Answerer
    from forge_memory.search.looked import HIDDEN, without_broken
    from test_answer import HERE, StandFinder, StandModel, hit, says

    body = "Front setback ౬౦ for plots up to 200 sq m is 45 m."
    [source] = without_broken([hit(1, body, page=7)], {1})
    assert "45" not in source.body and "200" not in source.body and "౬" not in source.body and source.how == "scan_read"
    for words in (body, f"Front setback {HIDDEN}"):
        got = Answerer(StandFinder([source]), StandModel(says("45 m in front.", words)), {}.get).answer("seal", "Front setback?", HERE)
        assert "45" not in got.text
    got = Answerer(StandFinder([source]), StandModel(says("It stands there.", f"Front setback {HIDDEN}")), {}.get).answer("seal", "Front setback?", HERE)
    assert "stored words of that page are broken" in got.text and "page 7" in got.text
